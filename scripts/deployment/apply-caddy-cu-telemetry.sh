#!/usr/bin/env bash
set -Eeuo pipefail

action="${1:-}"
started_at="${2:-}"
expires_at="${3:-}"
expected_active_sha="${4:-}"
candidate_path="${5:-}"
backup_id="${6:-}"
expected_candidate_sha="${7:-}"
expected_backup_sha="${8:-}"
privacy_validator="${9:-}"

readonly caddy_container='lunidex-caddy'
readonly caddy_image='caddy:2.11.9-alpine'
readonly caddyfile='/opt/lunidex/Caddyfile'
readonly caddy_root='/opt/lunidex'
readonly production_root='/opt/lunidex-production'

fail() { echo "$1" >&2; exit "${2:-78}"; }
sha256_file() { sha256sum "$1" | awk '{print $1}'; }

if [[ "$action" != enable && "$action" != rollback ]]; then fail 'Unsupported Caddy telemetry action.' 64; fi
[[ -f "$caddyfile" && ! -L "$caddyfile" ]] || fail 'The active Caddyfile is missing or is not a regular file.'
[[ -d "$caddy_root" && -r "$caddyfile" && -w "$caddyfile" && -w "$production_root" ]] || fail 'The deploy user must be able to write the existing Caddyfile and backup directory; no privileged helper is used.'
exec 8>"$production_root/.deploy.lock"
flock -n 8 || fail 'A production deployment or rollback currently holds the shared deployment lock.' 75
cd "$caddy_root"
docker compose -f compose.yaml config --quiet

container_snapshot() {
  local name="$1"
  if ! docker inspect "$name" >/dev/null 2>&1; then printf '%s\n' absent; return; fi
  docker inspect --format '{{.Id}}|{{.Config.Image}}|{{.State.Status}}|{{.RestartCount}}|{{.State.StartedAt}}' "$name"
}
readonly caddy_before="$(container_snapshot "$caddy_container")"
readonly production_before="$(container_snapshot lunidex-production-app)"
readonly preproduction_before="$(container_snapshot lunidex-app)"
[[ "$caddy_before" != absent ]] || fail 'The existing Caddy container is required.'
[[ "$(docker inspect --format '{{.State.Running}}' "$caddy_container")" == true ]] || fail 'The existing Caddy container is not running.'
[[ "$(docker inspect --format '{{.Config.Image}}' "$caddy_container")" == "$caddy_image" ]] || fail 'The Caddy container image does not match the reviewed version.'
mount_identity="$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/etc/caddy/Caddyfile"}}{{.Source}}|{{.RW}}{{end}}{{end}}' "$caddy_container")"
[[ "$mount_identity" == "$caddyfile|false" ]] || fail 'The running Caddyfile mount does not match the reviewed read-only bind mount.'

verify_container_snapshots() {
  [[ "$(container_snapshot "$caddy_container")" == "$caddy_before" ]] || fail 'The Caddy container identity or lifecycle changed unexpectedly.'
  [[ "$(container_snapshot lunidex-production-app)" == "$production_before" ]] || fail 'The production app container changed during the Caddy-only operation.'
  [[ "$(container_snapshot lunidex-app)" == "$preproduction_before" ]] || fail 'The preproduction app container changed during the Caddy-only operation.'
}

verify_disk_and_log() {
  local free_kib mode
  free_kib="$(docker exec "$caddy_container" df -Pk /data | awk 'NR == 2 {print $4}')"
  [[ "$free_kib" =~ ^[0-9]+$ ]] && ((free_kib >= 614400)) || fail 'Caddy /data needs at least 600 MiB free before telemetry.' 75
  mode="$(docker exec "$caddy_container" stat -c '%a' /data/lunidex-cu-access.json 2>/dev/null || true)"
  if [[ -n "$mode" && "$mode" != 600 ]]; then fail 'The existing telemetry log does not have owner-only permissions.'; fi
}

verify_https_health() {
  local status
  status="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' \
    --connect-timeout 5 --max-time 15 --resolve lunidex.app:443:127.0.0.1 \
    https://lunidex.app/api/healthz)" || fail 'The local HTTPS health probe failed; Caddy rollback will be attempted.'
  [[ "$status" == 200 ]] || fail 'The local HTTPS health probe did not return 200; Caddy rollback will be attempted.'
  printf 'Caddy local HTTPS health=%s.\n' "$status"
}

verify_log_privacy() {
  docker exec "$caddy_container" test -s /data/lunidex-cu-access.json || fail 'Caddy did not create its telemetry log.'
  [[ "$(docker exec "$caddy_container" stat -c '%a' /data/lunidex-cu-access.json)" == 600 ]] || fail 'The Caddy telemetry log is not mode 0600.'
  [[ -f "$privacy_validator" && ! -L "$privacy_validator" ]] || fail 'The telemetry privacy validator is missing.'
  docker exec "$caddy_container" tail -n 10 /data/lunidex-cu-access.json \
    | python3 "$privacy_validator" || fail 'The active Caddy log failed the privacy and allowlisted-label check.'
  printf '%s\n' 'Caddy telemetry log privacy=ok mode=0600; recent records were validated without display.'
}

restore_backup() {
  local path="$1"
  cat -- "$path" > "$caddyfile"
  docker exec "$caddy_container" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
}

container_candidate_path=''

if [[ "$action" == enable ]]; then
  [[ "$started_at" =~ ^[0-9]{10}$ && "$expires_at" =~ ^[0-9]{10}$ ]] || fail 'The telemetry timestamps must be ten-digit UTC Unix seconds.' 64
  now="$(date -u +%s)"
  ((expires_at - started_at == 172800 && started_at <= now && expires_at > now)) || fail 'The supplied application telemetry window must be live and exactly 48 hours.' 78
  [[ "$expected_active_sha" =~ ^[0-9a-f]{64}$ ]] || fail 'The active Caddyfile baseline digest is invalid.' 64
  [[ "$candidate_path" =~ ^/tmp/lunidex-caddy-candidate\.[A-Za-z0-9]{6}$ ]] || fail 'The candidate path is invalid.' 64
  [[ "$backup_id" =~ ^[0-9]+$ ]] || fail 'The backup identifier is invalid.' 64
  backup_path="$production_root/Caddyfile.cu-telemetry-backup.$backup_id"
  [[ ! -e "$backup_path" ]] || fail 'A backup for this run ID already exists.' 75
  [[ -f "$candidate_path" && ! -L "$candidate_path" ]] || fail 'The rendered candidate Caddyfile is missing.'
  [[ "$(sha256_file "$caddyfile")" == "$expected_active_sha" ]] || fail 'The active Caddyfile changed after candidate rendering.' 75
  [[ "$expected_candidate_sha" =~ ^[0-9a-f]{64}$ && "$(sha256_file "$candidate_path")" == "$expected_candidate_sha" ]] || fail 'The rendered candidate Caddyfile changed after validation.'
  grep -Fqx 'LUNIDEX_CU_TELEMETRY_ENABLED=true' < <(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' lunidex-production-app) \
    || fail 'The running production app is not configured for the requested telemetry window.'
  grep -Fqx "LUNIDEX_CU_TELEMETRY_STARTED_AT=$started_at" < <(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' lunidex-production-app) \
    || fail 'Caddy timestamps do not match the running app telemetry window.'
  grep -Fqx "LUNIDEX_CU_TELEMETRY_EXPIRES_AT=$expires_at" < <(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' lunidex-production-app) \
    || fail 'Caddy expiry does not match the running app telemetry window.'
  verify_disk_and_log
  container_candidate_path="/tmp/lunidex-caddy-candidate.$backup_id"
  docker cp "$candidate_path" "$caddy_container:$container_candidate_path"
  if ! docker exec "$caddy_container" caddy validate --config "$container_candidate_path" --adapter caddyfile >/dev/null; then
    docker exec "$caddy_container" rm -f "$container_candidate_path" >/dev/null 2>&1 || true
    container_candidate_path=''
    fail 'Caddy rejected the candidate configuration before any live file was changed.' 78
  fi
  docker cp "$caddy_container:/etc/caddy/Caddyfile" "$backup_path"
  chmod 0600 "$backup_path"
  [[ "$(sha256_file "$backup_path")" == "$expected_active_sha" ]] || fail 'The independent Caddy backup does not match the active baseline.'
  changed=true
  on_error() {
    local status=$?
    trap - EXIT
    if [[ -n "$container_candidate_path" ]]; then
      docker exec "$caddy_container" rm -f "$container_candidate_path" >/dev/null 2>&1 || true
    fi
    if ((status != 0)); then
      restore_backup "$backup_path" || echo 'Caddy rollback after an apply failure needs operator attention.' >&2
    fi
    exit "$status"
  }
  trap on_error EXIT
  cat -- "$candidate_path" > "$caddyfile"
  [[ "$(sha256_file "$caddyfile")" == "$expected_candidate_sha" ]] || fail 'The active Caddyfile does not match the validated candidate after application.'
  docker exec "$caddy_container" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
  verify_https_health
  verify_log_privacy
  verify_container_snapshots
  trap - EXIT
  docker exec "$caddy_container" rm -f "$container_candidate_path" >/dev/null
  container_candidate_path=''
  rm -f -- "$candidate_path"
  printf 'Caddy telemetry active; backup_id=%s started_at=%s expires_at=%s. No Compose services were started, stopped, or restarted.\n' "$backup_id" "$started_at" "$expires_at"
else
  [[ "$backup_id" =~ ^[0-9]+$ ]] || fail 'The rollback backup identifier is invalid.' 64
  [[ "$expected_active_sha" =~ ^[0-9a-f]{64}$ ]] || fail 'The active Caddyfile digest is invalid.' 64
  backup_path="$production_root/Caddyfile.cu-telemetry-backup.$backup_id"
  [[ -f "$backup_path" && ! -L "$backup_path" ]] || fail 'The requested Caddy-only rollback backup is missing.' 78
  [[ "$(sha256_file "$caddyfile")" == "$expected_active_sha" ]] || fail 'The active Caddyfile changed after rollback verification.' 75
  [[ "$expected_backup_sha" =~ ^[0-9a-f]{64}$ && "$(sha256_file "$backup_path")" == "$expected_backup_sha" ]] || fail 'The requested Caddy backup changed after verification.' 75
  grep -Fq '# BEGIN LUNIDEX CU TELEMETRY' "$caddyfile" || fail 'The active Caddyfile has no telemetry block to roll back.'
  if grep -Fq '# BEGIN LUNIDEX CU TELEMETRY' "$backup_path"; then fail 'The selected backup is not a pre-telemetry Caddyfile.'; fi
  container_candidate_path="/tmp/lunidex-caddy-rollback.$backup_id"
  docker cp "$backup_path" "$caddy_container:$container_candidate_path"
  if ! docker exec "$caddy_container" caddy validate --config "$container_candidate_path" --adapter caddyfile >/dev/null; then
    docker exec "$caddy_container" rm -f "$container_candidate_path" >/dev/null 2>&1 || true
    container_candidate_path=''
    fail 'Caddy rejected the rollback file before any live file was changed.' 78
  fi
  restore_backup "$backup_path"
  verify_https_health
  verify_container_snapshots
  docker exec "$caddy_container" rm -f "$container_candidate_path" >/dev/null
  container_candidate_path=''
  printf 'Caddy telemetry rolled back; backup_id=%s retained. App, preproduction, cron, volumes, certificates, and DNS were not changed.\n' "$backup_id"
fi
