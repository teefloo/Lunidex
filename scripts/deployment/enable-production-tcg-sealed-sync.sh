#!/usr/bin/bash
set -Eeuo pipefail

readonly ROOT=/opt/lunidex-production
readonly ROOT_WRAPPER=/usr/local/sbin/lunidex-enable-production-tcg-sealed-sync
readonly SUDOERS_DIRECTORY=/etc/sudoers.d
readonly SUDOERS_FILE=/etc/sudoers.d/lunidex-production-tcg-sealed-sync
readonly CONFIRMATION=ENABLE_TCG_SEALED_SYNC
readonly TCG_TIMER=lunidex-production-cron@tcg-sealed-sync.timer
readonly TCG_SERVICE=lunidex-production-cron@tcg-sealed-sync.service
readonly METRICS_TIMER=lunidex-production-cron@metrics-retention.timer
readonly CRON_ENABLED_DIRECTORY="$ROOT/cron-enabled"
readonly METRICS_MARKER="$CRON_ENABLED_DIRECTORY/metrics-retention"
readonly TCG_MARKER="$CRON_ENABLED_DIRECTORY/tcg-sealed-sync"
readonly LEGACY_MARKER="$ROOT/ENABLE_PRODUCTION_CRONS"

fail() {
  printf '%s\n' "$1" >&2
  return 78
}

stat_owner_id() {
  if /usr/bin/stat --version >/dev/null 2>&1; then
    /usr/bin/stat -c '%u' "$1"
  else
    /usr/bin/stat -f '%u' "$1"
  fi
}

stat_mode() {
  if /usr/bin/stat --version >/dev/null 2>&1; then
    /usr/bin/stat -c '%a' "$1"
  else
    /usr/bin/stat -f '%Lp' "$1"
  fi
}

stat_owner_group_mode() {
  if /usr/bin/stat --version >/dev/null 2>&1; then
    /usr/bin/stat -c '%U:%G:%a' "$1"
  else
    /usr/bin/stat -f '%Su:%Sg:%Lp' "$1"
  fi
}

require_root_owned_secure_path() {
  local path="${1:-}" kind="${2:-}" expected_owner="${3:-0}" executable="${4:-no}" mode
  if [[ "$kind" == 'directory' ]]; then
    [[ -d "$path" && ! -L "$path" ]] || { fail "Required privileged directory is missing or unsafe: $path"; return 78; }
  elif [[ "$kind" == 'file' ]]; then
    [[ -f "$path" && ! -L "$path" ]] || { fail "Required privileged file is missing or unsafe: $path"; return 78; }
  else
    fail 'Internal path verification received an unsupported file type.'
    return 78
  fi
  if [[ "$(stat_owner_id "$path")" != "$expected_owner" ]]; then
    fail "Required privileged path has an unexpected owner: $path"
    return 78
  fi
  mode="$(stat_mode "$path")"
  if [[ ! "$mode" =~ ^[0-7]{3,4}$ ]] || (( (8#$mode & 0022) != 0 )); then
    fail "Required privileged path is group/world writable or has unverifiable permissions: $path"
    return 78
  fi
  if [[ "$executable" == 'yes' && ! -x "$path" ]]; then
    fail "Required privileged wrapper is not executable: $path"
    return 78
  fi
}

require_sudoers_policy() {
  local sudoers_path="${1:-}" visudo_path="${2:-/usr/sbin/visudo}" expected_visudo_owner="${3:-0}"
  require_root_owned_secure_path "$visudo_path" file "$expected_visudo_owner" yes || return $?
  if ! printf '%s\n' \
    'Defaults:lunidex-deploy !setenv' \
    'lunidex-deploy ALL=(root) NOPASSWD: /usr/local/sbin/lunidex-enable-production-tcg-sealed-sync ENABLE_TCG_SEALED_SYNC' \
    | /usr/bin/cmp -s - "$sudoers_path"; then
    fail 'The restricted sudoers file must contain only the exact TCG wrapper rule.'
    return 78
  fi
  if ! "$visudo_path" -cf "$sudoers_path" >/dev/null 2>&1; then
    fail 'The restricted sudoers file did not pass visudo validation.'
    return 78
  fi
}

require_auth_http_200() {
  local status="${1:-}"
  if [[ "$status" != '200' ]]; then
    fail "The standalone Better Auth session endpoint did not return HTTP 200 (status ${status:-unavailable}); no timer was enabled."
    return 78
  fi
}

require_legacy_schedules_disabled() {
  local marker="${1:-}" expected_owner="${2:-0}"
  if [[ ! -f "$marker" || -L "$marker" ]]; then
    fail 'The LEGACY_SCHEDULES_DISABLED marker is missing; verify external schedulers before enabling production cron.'
    return 78
  fi
  if [[ "$(stat_owner_id "$marker")" != "$expected_owner" ]]; then
    fail 'The LEGACY_SCHEDULES_DISABLED marker must be root-owned.'
    return 78
  fi
  local mode
  mode="$(stat_mode "$marker")"
  if [[ ! "$mode" =~ ^[0-7]{3,4}$ ]]; then
    fail 'The legacy scheduler marker permissions could not be verified.'
    return 78
  fi
  if (( (8#$mode & 0022) != 0 )); then
    fail 'The legacy scheduler marker must not be group/world writable.'
    return 78
  fi
}

require_runtime_environment() {
  local env_file="${1:-}" runtime_file="${2:-}" key
  if [[ ! -f "$env_file" || -L "$env_file" || ! -f "$runtime_file" || -L "$runtime_file" ]]; then
    fail 'Production environment files are missing or unsafe; no timer was enabled.'
    return 78
  fi
  for key in APP_IMAGE_REF; do
    if ! /usr/bin/grep -Eq "^${key}=.+$" "$env_file"; then
      fail "Production environment is missing ${key}; no timer was enabled."
      return 78
    fi
  done
  for key in DATABASE_URL BETTER_AUTH_SECRET BETTER_AUTH_URL LUNIDEX_CRON_SECRET; do
    if ! /usr/bin/grep -Eq "^${key}=.+$" "$runtime_file"; then
      fail "Production runtime environment is missing ${key}; no timer was enabled."
      return 78
    fi
  done
}

require_running_image_matches() {
  local expected="${1:-}" actual="${2:-}"
  if [[ ! "$expected" =~ ^ghcr\.io/teefloo/lunidex@sha256:[0-9a-f]{64}$ ]]; then
    fail 'APP_IMAGE_REF is not an immutable Lunidex GHCR digest; no timer was enabled.'
    return 78
  fi
  if [[ "$actual" != "$expected" ]]; then
    fail 'The running production image does not match the immutable APP_IMAGE_REF; no timer was enabled.'
    return 78
  fi
}

require_confirmation() {
  if [[ "$#" -ne 1 || "${1:-}" != "$CONFIRMATION" ]]; then
    fail 'Pass the exact ENABLE_TCG_SEALED_SYNC confirmation.' || true
    return 64
  fi
}

ensure_marker_file() {
  local marker="${1:-}" owner="${2:-}" group="${3:-}" current_owner current_group current_mode marker_tmp marker_dir marker_name
  marker_dir="$(/usr/bin/dirname "$marker")"
  if [[ ! -e "$marker_dir" && ! -L "$marker_dir" ]]; then
    /usr/bin/install -d -o "$owner" -g "$group" -m 0750 "$marker_dir"
  fi
  if [[ ! -d "$marker_dir" || -L "$marker_dir" ]]; then
    fail 'The production cron authorization directory must be a real directory.'
    return 78
  fi
  IFS=: read -r current_owner current_group current_mode < <(stat_owner_group_mode "$marker_dir")
  if [[ "$current_owner" != "$owner" || "$current_group" != "$group" || "$current_mode" != '750' ]]; then
    fail 'The production cron authorization directory has unexpected ownership or permissions.'
    return 78
  fi
  if [[ -e "$marker" || -L "$marker" ]]; then
    if [[ ! -f "$marker" || -L "$marker" ]]; then
      fail 'The existing TCG cron marker must be a regular file.'
      return 78
    fi
    IFS=: read -r current_owner current_group current_mode < <(stat_owner_group_mode "$marker")
    if [[ "$current_owner" != "$owner" || "$current_group" != "$group" || "$current_mode" != '640' ]] || ! /usr/bin/grep -qx 'enabled' "$marker"; then
      fail 'The existing TCG cron marker has unexpected ownership, permissions, or content.'
      return 78
    fi
    return 0
  fi

  marker_name="$(/usr/bin/basename "$marker")"
  marker_tmp="$(/usr/bin/mktemp "$marker_dir/.${marker_name}.XXXXXX")"
  printf 'enabled\n' > "$marker_tmp"
  chown "$owner:$group" "$marker_tmp"
  chmod 0640 "$marker_tmp"
  mv -f -- "$marker_tmp" "$marker"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  if [[ "$EUID" -ne 0 ]]; then
    echo 'This root-owned operation requires administrator privileges.' >&2
    exit 77
  fi
  PATH=/usr/sbin:/usr/bin
  export PATH
  if [[ "$0" != "$ROOT_WRAPPER" ]]; then
    fail 'The root operation must run from its fixed sudoers path.'
    exit 78
  fi
  require_root_owned_secure_path /usr/bin directory 0 || exit $?
  require_root_owned_secure_path /usr/sbin directory 0 || exit $?
  require_root_owned_secure_path /usr directory 0 || exit $?
  require_root_owned_secure_path /usr/local directory 0 || exit $?
  require_root_owned_secure_path /usr/local/bin directory 0 || exit $?
  require_root_owned_secure_path /usr/local/sbin directory 0 || exit $?
  require_root_owned_secure_path "$ROOT_WRAPPER" file 0 yes || exit $?
  require_root_owned_secure_path /etc directory 0 || exit $?
  require_root_owned_secure_path "$SUDOERS_DIRECTORY" directory 0 || exit $?
  require_root_owned_secure_path "$SUDOERS_FILE" file 0 || exit $?
  require_root_owned_secure_path /etc/systemd directory 0 || exit $?
  require_root_owned_secure_path /etc/systemd/system directory 0 || exit $?
  [[ "$(stat_mode "$SUDOERS_FILE")" == '440' ]] || { fail 'The restricted sudoers file must use mode 0440.'; exit 78; }
  require_sudoers_policy "$SUDOERS_FILE" /usr/sbin/visudo || exit $?
  require_confirmation "$@" || exit $?
  [[ ! -L "$ROOT" ]] || { fail 'The production directory must not be a symbolic link.'; exit $?; }
  cd "$ROOT"

  require_legacy_schedules_disabled "$ROOT/LEGACY_SCHEDULES_DISABLED" || exit $?
  require_runtime_environment "$ROOT/.env" "$ROOT/app.env" || exit $?
  expected_image_ref="$(/usr/bin/awk -F= '$1 == "APP_IMAGE_REF" { count++; value = substr($0, index($0, "=") + 1) } END { if (count != 1) exit 1; print value }' "$ROOT/.env")" || {
    fail 'Could not read one unambiguous immutable APP_IMAGE_REF; no timer was enabled.' || exit $?
  }
  running_image_ref="$(/usr/bin/docker inspect --format '{{.Config.Image}}' lunidex-production-app 2>/dev/null || true)"
  require_running_image_matches "$expected_image_ref" "$running_image_ref" || exit $?
  unset expected_image_ref running_image_ref

  if ! /usr/bin/id -u lunidex-deploy >/dev/null 2>&1 || ! /usr/bin/getent group lunidex-deploy >/dev/null; then
    fail 'The production service account or group is missing.' || exit $?
  fi
  if ! /usr/bin/getent group docker >/dev/null || ! /usr/bin/id -nG lunidex-deploy | /usr/bin/tr ' ' '\n' | /usr/bin/grep -Fxq docker; then
    fail 'The production service account lacks Docker group access.' || exit $?
  fi

  for unit in \
    lunidex-cron@metrics-retention.timer \
    lunidex-cron@tcg-sealed-sync.timer; do
    if /usr/bin/systemctl is-enabled --quiet "$unit" || /usr/bin/systemctl is-active --quiet "$unit"; then
      fail "A preproduction timer is enabled or active: $unit" || exit $?
    fi
  done

  if /usr/bin/systemctl is-enabled --quiet "$METRICS_TIMER" || /usr/bin/systemctl is-active --quiet "$METRICS_TIMER" \
    || [[ -e "$METRICS_MARKER" || -L "$METRICS_MARKER" || -e "$LEGACY_MARKER" || -L "$LEGACY_MARKER" ]]; then
    fail 'Metrics retention or the legacy global cron marker is enabled; refusing a TCG-only activation.' || exit $?
  fi
  if /usr/bin/systemctl is-active --quiet "$TCG_SERVICE"; then
    fail 'The TCG sync service is already running; refusing to overlap a manual run.' || exit $?
  fi

  for file in \
    /usr/local/bin/lunidex-production-cron \
    /etc/systemd/system/lunidex-production-cron@.service \
    /etc/systemd/system/lunidex-production-cron@metrics-retention.timer \
    /etc/systemd/system/lunidex-production-cron@tcg-sealed-sync.timer; do
    [[ -f "$file" && ! -L "$file" ]] || { fail "Required root-installed cron unit is missing: $file"; exit $?; }
    [[ "$(stat_owner_id "$file")" == '0' ]] || { fail "Required cron file is not root-owned: $file"; exit 78; }
    mode="$(stat_mode "$file")"
    [[ "$mode" =~ ^[0-7]{3,4}$ ]] && (( (8#$mode & 0022) == 0 )) || { fail "Required cron file permissions are unsafe: $file"; exit 78; }
  done
  [[ -x /usr/local/bin/lunidex-production-cron ]] || { fail 'The root-installed cron runner is not executable.'; exit 78; }

  service_user="$(/usr/bin/systemctl show -p User --value "$TCG_SERVICE")"
  service_exec="$(/usr/bin/systemctl show -p ExecStart --value "$TCG_SERVICE")"
  timer_calendar="$(/usr/bin/systemctl show -p TimersCalendar --value "$TCG_TIMER")"
  timer_persistent="$(/usr/bin/systemctl show -p Persistent --value "$TCG_TIMER")"
  [[ "$service_user" == 'lunidex-deploy' && "$service_exec" == *'/usr/local/bin/lunidex-production-cron'*'tcg-sealed-sync'* ]] || {
    fail 'The installed TCG service unit does not match the restricted production runner.' || exit $?
  }
  [[ "$timer_calendar" == *'04:47:00'* && "$timer_persistent" == 'no' ]] || {
    fail 'The TCG timer must run daily at 04:47 UTC with Persistent=false.' || exit $?
  }

  app_health="$(/usr/bin/docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}unavailable{{end}}' lunidex-production-app 2>/dev/null || true)"
  [[ "$app_health" == 'healthy' ]] || { fail 'The production app container is not healthy.'; exit 78; }
  if ! /usr/bin/docker exec lunidex-production-app node --input-type=module -e \
    'const r=await fetch("http://127.0.0.1:3000/api/healthz",{signal:AbortSignal.timeout(5000)});if(!r.ok)process.exit(1);const p=await r.json();if(p.status!=="ok")process.exit(1);'; then
    fail 'The production app health endpoint failed.' || exit $?
  fi

  auth_status="$(/usr/bin/curl --silent --output /dev/null --write-out '%{http_code}' --connect-timeout 5 --max-time 15 https://lunidex.app/api/auth/get-session 2>/dev/null || true)"
  require_auth_http_200 "$auth_status" || exit $?

  if ! /usr/bin/docker exec lunidex-production-app node --input-type=module -e '
    import pg from "pg";
    if (!process.env.DATABASE_URL || !process.env.LUNIDEX_CRON_SECRET) process.exit(78);
    try {
      const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 });
      try {
        const result = await pool.query("SELECT 1 AS connectivity_check");
        if (result.rows[0]?.connectivity_check !== 1) process.exitCode = 1;
      } finally {
        await pool.end();
      }
    } catch {
      process.exit(1);
    }
  ' >/dev/null 2>&1; then
    fail 'The single read-only PostgreSQL connection check failed; no timer was enabled.' || exit $?
  fi
  echo 'Application health, Better Auth status, runtime configuration, and one read-only PostgreSQL connectivity check passed.'

  timer_was_enabled=false
  timer_was_active=false
  marker_was_present=false
  /usr/bin/systemctl is-enabled --quiet "$TCG_TIMER" && timer_was_enabled=true || true
  /usr/bin/systemctl is-active --quiet "$TCG_TIMER" && timer_was_active=true || true
  [[ -f "$TCG_MARKER" ]] && marker_was_present=true
  ensure_marker_file "$TCG_MARKER" root lunidex-deploy || exit $?

  /usr/bin/systemctl daemon-reload
  if ! /usr/bin/systemctl enable --now "$TCG_TIMER" >/dev/null 2>&1; then
    if [[ "$timer_was_active" != true ]]; then /usr/bin/systemctl stop "$TCG_TIMER" >/dev/null 2>&1 || true; fi
    if [[ "$timer_was_enabled" != true ]]; then /usr/bin/systemctl disable "$TCG_TIMER" >/dev/null 2>&1 || true; fi
    if [[ "$marker_was_present" != true ]]; then rm -f -- "$TCG_MARKER"; fi
    fail 'systemd could not enable the TCG-only timer; no synchronization was started.' || exit $?
  fi

  if /usr/bin/systemctl is-enabled --quiet "$METRICS_TIMER" || /usr/bin/systemctl is-active --quiet "$METRICS_TIMER" \
    || [[ -e "$METRICS_MARKER" || -L "$METRICS_MARKER" ]]; then
    if [[ "$timer_was_active" != true ]]; then /usr/bin/systemctl stop "$TCG_TIMER" >/dev/null 2>&1 || true; fi
    if [[ "$timer_was_enabled" != true ]]; then /usr/bin/systemctl disable "$TCG_TIMER" >/dev/null 2>&1 || true; fi
    if [[ "$marker_was_present" != true ]]; then rm -f -- "$TCG_MARKER"; fi
    fail 'Post-activation verification found metrics-retention enabled; the newly enabled TCG timer was rolled back.' || exit $?
  fi

  /usr/bin/systemctl is-enabled --quiet "$TCG_TIMER" && /usr/bin/systemctl is-active --quiet "$TCG_TIMER" || {
    if [[ "$timer_was_active" != true ]]; then /usr/bin/systemctl stop "$TCG_TIMER" >/dev/null 2>&1 || true; fi
    if [[ "$timer_was_enabled" != true ]]; then /usr/bin/systemctl disable "$TCG_TIMER" >/dev/null 2>&1 || true; fi
    if [[ "$marker_was_present" != true ]]; then rm -f -- "$TCG_MARKER"; fi
    fail 'The TCG timer failed its enabled/active verification.' || exit $?
  }

  echo 'Only tcg-sealed-sync is enabled. Persistent=false prevents missed-run catch-up; no sync was launched immediately.'
  /usr/bin/systemctl list-timers --all --no-pager "$TCG_TIMER"
fi
