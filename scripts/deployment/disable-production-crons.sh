#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "$EUID" -ne 0 ]]; then
  echo "Run this script as an administrator, for example: sudo bash $0 [metrics-retention|tcg-sealed-sync ...]." >&2
  exit 77
fi

script_root=/opt/lunidex-production
cd "$script_root"
source "$script_root/scripts/deployment/production-cron-lib.sh"

if [[ "$#" -eq 0 ]]; then
  selected_jobs=(metrics-retention tcg-sealed-sync)
else
  production_cron_parse_jobs "$@" || exit $?
  selected_jobs=("${PRODUCTION_CRON_SELECTED_JOBS[@]}")
fi

# The legacy global marker no longer has a trusted role and is removed fail-closed.
rm -f "$script_root/ENABLE_PRODUCTION_CRONS"
if ! production_cron_disable_jobs "$script_root" "${selected_jobs[@]}"; then
  echo "Some selected production timers could not be fully disabled." >&2
  exit 1
fi

printf 'Selected production timers are stopped and disabled: %s.\n' \
  "$(IFS=', '; echo "${selected_jobs[*]}")"
