#!/usr/bin/env bash
# Split the large Studio crate into smaller units under the Deck's memory limit.
set -eu
compiler=$1
shift
if [[ " $* " == *" --crate-name app_lib "* ]]; then
  exec "$compiler" "$@" -Ccodegen-units=32
fi
exec "$compiler" "$@"
