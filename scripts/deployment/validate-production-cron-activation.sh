#!/usr/bin/env bash
set -Eeuo pipefail

event_name="${GITHUB_EVENT_NAME:-}"
ref="${GITHUB_REF:-}"
activation_requested="${ACTIVATE_TCG_SEALED_SYNC:-false}"
confirmation="${CRON_CONFIRMATION:-}"

[[ "$event_name" == 'workflow_dispatch' ]] || {
  echo 'Production cron activation is permitted only by an explicit workflow dispatch.' >&2
  exit 78
}
[[ "$ref" == 'refs/heads/master' ]] || {
  echo 'Production cron activation is permitted only from master.' >&2
  exit 78
}
[[ "$activation_requested" == 'true' ]] || {
  echo 'The explicit sealed TCG activation selection is required.' >&2
  exit 78
}
[[ "$confirmation" == 'ENABLE_TCG_SEALED_SYNC' ]] || {
  echo 'Type ENABLE_TCG_SEALED_SYNC to authorize only the sealed TCG cron.' >&2
  exit 78
}
[[ "$#" -eq 1 && "$1" == 'tcg-sealed-sync' ]] || {
  echo 'The production activation path accepts exactly tcg-sealed-sync.' >&2
  exit 64
}

echo 'Confirmed production cron selection: tcg-sealed-sync.'

