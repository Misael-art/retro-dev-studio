#!/usr/bin/env bash
# Host admission for the Master System build plan and the optional external emulator.
# Paths arrive as individual arguments.
set -euo pipefail
run_on_host() {
  local destination=$1 unit=$2 ram=$3 disk=$4 cpu=$5
  shift 5
  local folego=${FOLEGO_BIN:-"$HOME/Projects/Folego/.dev/venv-headless/bin/folego"}
  if [[ ! -x "$folego" && -z ${FOLEGO_BIN:-} ]]; then folego=$(command -v folego || true); fi
  if [[ -x "$folego" ]]; then
    local capacity=(--ram-mib "$ram" --disk-mib "$disk" --destination "$destination")
    # Newer systemd-run expands dollar expressions even in --scope. Only
    # Bash may expand the arrays in the plan runner passed to bash -c.
    local literal=()
    if [[ $(systemd-run --help) == *--expand-environment* ]]; then
      literal=(--expand-environment=no)
    fi
    "$folego" session capacity "${capacity[@]}"
    exec "$folego" session run --project RetroDevStudio --label "Master System $unit" "${capacity[@]}" -- \
      systemd-run --user --scope "${literal[@]}" --quiet --unit="$unit" -p CPUQuota="$cpu" -p CPUQuotaPeriodSec=10ms \
      -p MemoryMax="${ram}M" -p MemorySwapMax=0 "$@"
  elif [[ -n ${FOLEGO_BIN:-} || $(cat /sys/class/dmi/id/product_name 2>/dev/null) == Jupiter ]]; then
    echo 'Fôlego indisponível. Confira a instalação participante antes de continuar.' >&2
    exit 1
  fi
  exec "$@"
}

if [[ $1 == --play ]]; then
  session=$2
  shift 2
  run_on_host "$session" "rds-sms-${session##*/}" 900 120 100% \
    bash "$session/observe.sh" "$@"
fi

# Build Master System: the Studio passes a plan of argv lists (fields separated by NUL,
# commands terminated by an empty field) and a working copy of the project.
run_plan() {
  local workdir=$1 plan=$2 field status start
  local -a cmd=()
  cd "$workdir" || exit 1
  while IFS= read -r -d '' field; do
    if [[ -n $field ]]; then
      cmd+=("$field")
      continue
    fi
    printf '$'
    printf ' %q' "${cmd[@]}"
    printf '\n'
    start=$SECONDS
    "${cmd[@]}"
    status=$?
    printf '[host] %s %ss exit=%s\n' "${cmd[0]##*/}" "$((SECONDS - start))" "$status"
    ((status == 0)) || exit "$status"
    cmd=()
  done < "$plan"
}

session=$1 workdir=$2 plan=$3
id=${session##*/}
mkdir -p -m 700 "$session/tmp"
export MAKEFLAGS=-j1 TMPDIR="$session/tmp"
run_on_host "$session" "$id" 700 1300 40% \
  bash -c "$(declare -f run_plan); run_plan \"\$@\"" run-plan "$workdir" "$plan"
