#!/usr/bin/env bash
# Open the current checkout. Release the build reservation before starting the editor.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
work=${RDS_WORK_ROOT:-"$HOME/RetroDevStudio-work"}
state="$work/desktop-launcher"
exe="$PWD/src-tauri/target-test/debug/retro-dev-studio"
record="$PWD/src-tauri/target-test/validation/debug-build.identity"
mode=${1:-}
case $mode in
  ""|--prepare|--last-built) ;;
  *) printf 'Uso: %s [--prepare|--last-built]\n' "$0" >&2; exit 2 ;;
esac
mkdir -p "$state" "$work/tmp"
# KDE launches desktop files without the development shell's managed Bison path.
bison_root="${RDS_HOST_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/retrodevstudio}/bootstrap/bison-3.8.2-8/usr"
export PATH="$HOME/.cargo/bin:$PATH"
if [[ -x "$bison_root/bin/bison" ]]; then
  export PATH="$bison_root/bin:$PATH" BISON_PKGDATADIR="$bison_root/share/bison"
fi
export TMPDIR="$work/tmp" RDS_BUILD_JOBS=1 CARGO_BUILD_JOBS=1
export CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_DEV_CODEGEN_UNITS=1
export RUSTC_WORKSPACE_WRAPPER="$PWD/scripts/deck-rustc.sh" MALLOC_ARENA_MAX=2
notify() { if command -v notify-send >/dev/null; then notify-send 'RetroDev Studio' "$1" || :; fi; }
splash_pid=
splash_state=
set_phase() {
  if [[ -n $splash_state ]]; then
    printf '%s\n' "$1" > "$splash_state/next" && mv -f -- "$splash_state/next" "$splash_state/phase" || :
  fi
}
stop_splash() {
  if [[ -n $splash_pid ]]; then
    kill "$splash_pid" 2>/dev/null || :
    wait "$splash_pid" 2>/dev/null || :
    splash_pid=
  fi
  if [[ -n $splash_state ]]; then
    rm -f -- "$splash_state/phase" "$splash_state/next" "$splash_state/editor-paint"
    rmdir -- "$splash_state" || :
    splash_state=
  fi
}
saved_splash_theme() {
  local db="${XDG_DATA_HOME:-$HOME/.local/share}/com.retrodevstudio.desktop/localstorage/tauri_localhost_0.localstorage"
  local bytes
  [[ -r $db ]] && command -v sqlite3 >/dev/null || return 0
  bytes=$(timeout 0.25s sqlite3 -init /dev/null -batch -readonly -noheader "$db" \
    "SELECT hex(value) FROM ItemTable WHERE key = 'retrodev-studio-theme' AND length(CAST(value AS BLOB)) <= 64;" 2>/dev/null) || return 0
  # WebKit may store the identifier as UTF-16. Every supported identifier is ASCII.
  if [[ $bytes =~ ^([[:xdigit:]]{2}){1,64}$ ]]; then
    printf '%b' "$(sed 's/../\\x&/g' <<< "$bytes")" | tr -d '\000'
  fi
}
start_splash() {
  [[ $mode != --prepare && ( -n ${DISPLAY:-} || -n ${WAYLAND_DISPLAY:-} ) ]] || return 0
  local qml theme
  qml=$(command -v qml6 || command -v qml) || return 0
  command -v kdotool >/dev/null || command -v xdotool >/dev/null || return 0
  splash_state=$(mktemp -d "$state/splash.XXXXXX") || return 0
  theme=$(saved_splash_theme)
  set_phase check
  QML_XHR_ALLOW_FILE_READ=1 QT_QUICK_BACKEND=software "$qml" "$PWD/scripts/retrodev-bootsplash.qml" \
    -- "$theme" "$splash_state/phase" 9>&- > "$state/splash.log" 2>&1 &
  splash_pid=$!
  trap stop_splash EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
}
editor_visible() {
  local child
  while read -r child; do
    [[ $(readlink -- "/proc/$child/exe" 2>/dev/null) == "$exe" ]] || continue
    if command -v kdotool >/dev/null; then
      timeout 1s kdotool search --pid "$child" --title --all '^RetroDev Studio$' 2>/dev/null | grep -q . && return 0
    fi
    if [[ -n ${DISPLAY:-} ]] && command -v xdotool >/dev/null; then
      timeout 1s xdotool search --onlyvisible --all --pid "$child" --name '^RetroDev Studio$' >/dev/null 2>&1 && return 0
    fi
  done < <(ps -o pid= --ppid "$1")
  return 1
}
release_lock() {
  flock -u 9
  exec 9>&-
}
has_current_record() {
  [[ -x $exe && -n $exe_identity && ${stamp%% *} =~ ^[[:xdigit:]]{64}$ && ${stamp#* } == "$exe_identity" ]]
}
has_recorded_build() {
  [[ -f $exe && -x $exe && -O $exe && $(realpath -e -- "$exe") == "$exe" ]] || return 1
  exe_identity=$(stat -c '%i:%s:%y' -- "$exe" 2>/dev/null || :)
  if has_current_record; then return 0; fi
  [[ -f $record && -O $record && $(realpath -e -- "$record") == "$record" ]] || return 1
  local maximum=512 expected identity
  [[ $(stat -c %s -- "$record") -le $maximum ]] || return 1
  IFS= read -r expected < "$record" || return 1
  identity=$(TZ=UTC LC_ALL=C stat -c '%d:%i:%s:%y:%z' -- "$exe") || return 1
  [[ $expected == "rds-debug-v1 $identity" ]]
}
show_problem() {
  local message=$1 allow_previous=${2:-yes}
  stop_splash
  printf '%s\n' "$message" >&2
  if [[ $mode == --prepare || ( -z ${DISPLAY:-} && -z ${WAYLAND_DISPLAY:-} ) ]] || ! command -v kdialog >/dev/null; then
    if [[ $mode != --prepare ]]; then notify "$message"; fi
    exit 1
  fi
  if [[ $allow_previous == yes && $mode != --last-built ]] && has_recorded_build; then
    if kdialog --title 'RetroDev Studio · atualização pendente' \
      --yes-label 'Abrir versão anterior' --no-label 'Fechar' \
      --warningyesno "$message"$'\n\nA versão anterior ainda não contém as mudanças deste checkout.'; then
      exec "$PWD/scripts/open-development.sh" --last-built
    fi
  else
    kdialog --title 'RetroDev Studio' --sorry "$message" || :
  fi
  exit 1
}
open_editor() {
  local session deadline paint_file= visible_since=-1
  if ! has_recorded_build; then
    release_lock
    show_problem 'O executável mudou durante a abertura. A versão registrada foi preservada para revisão.' no
  fi
  if [[ $mode == --last-built ]]; then set_phase previous; else set_phase editor; fi
  release_lock
  if [[ -n $splash_state ]] && kill -0 "$splash_pid" 2>/dev/null; then
    paint_file="$splash_state/editor-paint"
  fi
  RDS_STARTUP_PAINT_FILE="$paint_file" bash scripts/new-host.sh --run "$exe" > "$state/open.log" 2>&1 &
  session=$!
  deadline=$((SECONDS + 35))
  while [[ -n $splash_pid && $SECONDS -lt $deadline ]] && kill -0 "$splash_pid" "$session" 2>/dev/null; do
    if [[ -f $paint_file ]]; then
      if [[ $(cat -- "$paint_file" 2>/dev/null) == ready ]] && editor_visible "$session"; then break; fi
    elif editor_visible "$session"; then
      # Already-verified executables built before the paint handshake.
      if ((visible_since < 0)); then visible_since=$SECONDS; fi
      if ((SECONDS - visible_since >= 3)); then break; fi
    else
      visible_since=-1
    fi
    sleep 0.25
  done
  if [[ -n $splash_pid && $SECONDS -ge $deadline ]] && kill -0 "$splash_pid" "$session" 2>/dev/null; then
    notify "A interface demorou mais que o esperado. Consulte $state/open.log."
  fi
  stop_splash
  if ! wait "$session"; then
    show_problem "Não foi possível abrir o editor. Consulte $state/open.log." no
  fi
}
defer_update() {
  local message=$1
  if [[ $mode != --prepare ]] && has_recorded_build; then
    printf '%s\n' "$message" >&2
    notify "$message Abrindo o último build verificado."
    mode=--last-built
    open_editor
    exit 0
  fi
  release_lock
  show_problem "$message"
}
fingerprint() {
  git ls-files --cached --others --exclude-standard -z -- src src-tauri/src src-tauri/icons src-tauri/capabilities \
    src-tauri/.cargo src-tauri/{Cargo.toml,Cargo.lock,build.rs,tauri.conf.json} crates data \
    package.json package-lock.json index.html tsconfig.json tsconfig.node.json vite.config.ts rust-toolchain.toml \
    scripts/{build.mjs,smsforge-build.sh,smsforge-observe.sh,SmsSessionObserver.java,deck-rustc.sh} |
    while IFS= read -r -d '' file; do if [[ -f "$file" ]]; then printf '%s\0' "$file"; fi; done |
    xargs -0 -r sha256sum --zero -- | sha256sum | cut -d' ' -f1
}
exec 9>"$state/build.lock"
if ! flock -n 9; then
  notify 'O atalho já está preparando o RetroDev Studio.'
  exit 1
fi
start_splash
stamp=$(cat "$state/current" 2>/dev/null || :)
exe_identity=$(stat -c '%i:%s:%y' "$exe" 2>/dev/null || :)
if [[ $mode == --last-built ]]; then
  if has_recorded_build; then
    notify 'Abrindo a última versão registrada. As mudanças atuais ainda aguardam compilação.'
    open_editor
    exit 0
  fi
  release_lock
  show_problem 'A última versão registrada não está disponível neste checkout.'
fi
revision=$(fingerprint)
if ! has_current_record || [[ ${stamp%% *} != "$revision" ]]; then
  folego=${FOLEGO_BIN:-"$HOME/Projects/Folego/.dev/venv-headless/bin/folego"}
  if [[ ! -x $folego ]]; then
    defer_update 'Fôlego indisponível para atualizar a versão.'
  fi
  # An existing native build can reuse the managed Cargo artifacts. The one-job
  # rebuild peaked at 2160 MiB on the Deck. Keep the larger cold-build allowance
  # when the dependency libraries are absent: a leftover executable is not a warm cache.
  ram_mib=3900
  if [[ -x $exe ]] && find "$PWD/src-tauri/target-test" -name '*.rlib' -print -quit 2>/dev/null | grep -q .; then
    ram_mib=2800
  fi
  limits=(--ram-mib "$ram_mib" --disk-mib 6000 --destination "$work")
  set_phase capacity
  if ! "$folego" session capacity "${limits[@]}" > "$state/capacity.log" 2>&1; then
    defer_update "Atualização adiada pelo Fôlego. $(cat "$state/capacity.log")"
  fi
  set_phase build
  if [[ -z $splash_pid ]] || ! kill -0 "$splash_pid" 2>/dev/null; then
    notify 'Atualizando a versão de desenvolvimento com um job.'
  fi
  unit="rds-dev-build-$$"
  printf '%s.scope\n' "$unit" > "$state/build-scope"
  if ! "$folego" session run --project RetroDevStudio --label 'RetroDev Studio · desenvolvimento' "${limits[@]}" -- \
    systemd-run --user --scope --quiet --unit="$unit" -p CPUQuota=40% -p CPUQuotaPeriodSec=10ms -p MemoryMax="${ram_mib}M" -p MemorySwapMax=0 \
    bash scripts/new-host.sh --run npm run build:debug > "$state/build.log" 2>&1; then
    exe_identity=$(stat -c '%i:%s:%y' "$exe" 2>/dev/null || :)
    release_lock
    show_problem "Falha na atualização. Consulte $state/build.log."
  fi
  [[ -x $exe && "$(fingerprint)" == "$revision" ]] || { notify 'As fontes mudaram durante o build. Abra novamente.'; exit 1; }
  printf '%s %s\n' "$revision" "$(stat -c '%i:%s:%y' "$exe")" > "$state/current.tmp"
  mv -- "$state/current.tmp" "$state/current"
  stamp=$(cat "$state/current")
fi
if [[ $mode == --prepare ]]; then exit 0; fi
open_editor
