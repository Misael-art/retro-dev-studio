#!/usr/bin/env bash
# Open the current checkout. Release the build reservation before starting the editor.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
work=${RDS_WORK_ROOT:-"$HOME/RetroDevStudio-work"}
state="$work/desktop-launcher"
exe="$PWD/src-tauri/target-test/debug/retro-dev-studio"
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
fingerprint() {
  git ls-files --cached --others --exclude-standard -z -- src src-tauri/src src-tauri/icons src-tauri/capabilities \
    src-tauri/.cargo src-tauri/{Cargo.toml,Cargo.lock,build.rs,tauri.conf.json} crates data \
    package.json package-lock.json index.html tsconfig.json tsconfig.node.json vite.config.ts rust-toolchain.toml \
    scripts/{build.mjs,smsforge-build.sh,smsforge-observe.sh,SmsSessionObserver.java,open-development.sh,deck-rustc.sh} |
    while IFS= read -r -d '' file; do if [[ -f "$file" ]]; then printf '%s\0' "$file"; fi; done |
    xargs -0 -r sha256sum --zero -- | sha256sum | cut -d' ' -f1
}
exec 9>"$state/build.lock"
flock 9
revision=$(fingerprint)
if [[ ! -x $exe || ! -r $state/current || "$(cat "$state/current")" != "$revision $(stat -c '%i:%s:%y' "$exe" 2>/dev/null)" ]]; then
  folego=${FOLEGO_BIN:-"$HOME/Projects/Folego/.dev/venv-headless/bin/folego"}
  if [[ ! -x $folego ]]; then notify 'Fôlego indisponível para atualizar a versão.'; exit 1; fi
  # An existing native build can reuse the managed Cargo artifacts. The one-job
  # rebuild peaked at 2160 MiB on the Deck. Keep the larger cold-build allowance.
  ram_mib=3900
  if [[ -x $exe ]]; then ram_mib=2800; fi
  limits=(--ram-mib "$ram_mib" --disk-mib 6000 --destination "$work")
  if ! "$folego" session capacity "${limits[@]}" > "$state/capacity.log"; then
    notify "Atualização adiada pelo Fôlego. $(cat "$state/capacity.log")"; exit 1
  fi
  notify 'Atualizando a versão de desenvolvimento com um job.'
  unit="rds-dev-build-$$"
  printf '%s.scope\n' "$unit" > "$state/build-scope"
  if ! "$folego" session run --project RetroDevStudio --label 'RetroDev Studio · desenvolvimento' "${limits[@]}" -- \
    systemd-run --user --scope --quiet --unit="$unit" -p CPUQuota=40% -p CPUQuotaPeriodSec=10ms -p MemoryMax="${ram_mib}M" -p MemorySwapMax=0 \
    bash scripts/new-host.sh --run npm run build:debug > "$state/build.log" 2>&1; then
    notify "Falha na atualização. Consulte $state/build.log."; exit 1
  fi
  [[ -x $exe && "$(fingerprint)" == "$revision" ]] || { notify 'As fontes mudaram durante o build. Abra novamente.'; exit 1; }
  printf '%s %s\n' "$revision" "$(stat -c '%i:%s:%y' "$exe")" > "$state/current.tmp"
  mv -- "$state/current.tmp" "$state/current"
fi
flock -u 9
exec 9>&-
if [[ ${1:-} == --prepare ]]; then exit 0; fi
exec bash scripts/new-host.sh --run "$exe"
