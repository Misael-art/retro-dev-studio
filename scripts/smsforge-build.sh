#!/usr/bin/env bash
# Host admission for the two external SMSForge tools. Paths arrive as individual arguments.
set -euo pipefail
run_on_host() {
  local destination=$1 unit=$2 ram=$3 disk=$4 cpu=$5
  shift 5
  local folego=${FOLEGO_BIN:-"$HOME/Projects/Folego/.dev/venv-headless/bin/folego"}
  if [[ ! -x "$folego" && -z ${FOLEGO_BIN:-} ]]; then folego=$(command -v folego || true); fi
  if [[ -x "$folego" ]]; then
    local capacity=(--ram-mib "$ram" --disk-mib "$disk" --destination "$destination")
    "$folego" session capacity "${capacity[@]}"
    exec "$folego" session run --project RetroDevStudio --label "Master System $unit" "${capacity[@]}" -- \
      systemd-run --user --scope --quiet --unit="$unit" -p CPUQuota="$cpu" -p CPUQuotaPeriodSec=10ms \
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
    bash -c 'touch "$1/admitido"; shift; exec "$@"' retrodev "$session" "$@"
fi

forge=$1 project=$2 manifest=$3 session=$4
id=${session##*/}
mkdir -m 700 "$session"/{changes,work,tmp}
export PYTHONDONTWRITEBYTECODE=1 MAKEFLAGS=-j1 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
export SMS_DEVKITSMS="$forge/sdk/devkitSMS"
export PATH="$forge/.runtime/bin:$forge/sdk/sdcc-portable/bin:$PATH"
run_on_host "$session" "$id" 700 1300 40% \
  bwrap --die-with-parent --unshare-net --ro-bind / / --dev /dev --proc /proc \
    --bind "$session" "$session" --overlay-src "$project" --overlay "$session/changes" "$session/work" "$project" \
    --setenv TMPDIR "$session/tmp" --chdir "$project" -- python3 -E -s -B "$forge/tools/sms_wrapper/build_inner.py" \
    --project "$project" --manifest "$project/$manifest" --build-dir "$project/out/candidates/$id"
