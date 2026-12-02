#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "$EUID" -ne 0 ]]; then
  echo "Run this script as an administrator, for example: sudo bash $0 ENABLE_PRODUCTION_CRONS tcg-sealed-sync." >&2
  exit 77
fi

confirmation="${1:-}"
if [[ "$confirmation" != "ENABLE_PRODUCTION_CRONS" ]]; then
  echo "Pass ENABLE_PRODUCTION_CRONS followed by an explicit list of production jobs only after legacy schedules have been disabled and the production cutover is verified." >&2
  exit 64
fi
shift

script_root=/opt/lunidex-production
cd "$script_root"
source "$script_root/scripts/deployment/production-cron-lib.sh"
production_cron_parse_jobs "$@" || exit $?
selected_jobs=("${PRODUCTION_CRON_SELECTED_JOBS[@]}")

production_cron_check_host_preconditions "$script_root" || exit $?
production_cron_check_unselected_jobs_disabled "$script_root" "${selected_jobs[@]}" || exit $?

bash "$script_root/scripts/deployment/healthcheck-production.sh"
install -o root -g root -m 0755 "$script_root/scripts/deployment/run-production-cron.sh" \
  /usr/local/bin/lunidex-production-cron
install -o root -g root -m 0644 deploy/systemd-production/lunidex-production-cron@.service \
  /etc/systemd/system/lunidex-production-cron@.service
install -o root -g root -m 0644 deploy/systemd-production/lunidex-production-cron@metrics-retention.timer \
  /etc/systemd/system/lunidex-production-cron@metrics-retention.timer
install -o root -g root -m 0644 deploy/systemd-production/lunidex-production-cron@tcg-sealed-sync.timer \
  /etc/systemd/system/lunidex-production-cron@tcg-sealed-sync.timer
systemctl daemon-reload

# The old global marker authorizes every job in the old runner. Keep rollback fail-closed.
rm -f "$script_root/ENABLE_PRODUCTION_CRONS"
if ! production_cron_enable_jobs "$script_root" "${selected_jobs[@]}"; then
  echo "Production cron activation failed; selected timer and marker state was rolled back." >&2
  exit 1
fi

printf 'Authorized and enabled production timers: %s. Persistent=false prevents missed-run catch-up.\n' \
  "$(IFS=', '; echo "${selected_jobs[*]}")"
