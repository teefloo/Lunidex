#!/usr/bin/env bash
set -Eeuo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$script_dir/production-cron-lib.sh"

test_root="$(mktemp -d)"
trap 'rm -rf "$test_root"' EXIT
marker_dir="$test_root/cron-enabled"
state_dir="$test_root/systemd-state"
mkdir -p "$state_dir"

fail() { echo "FAIL: $*" >&2; exit 1; }
assert_file() { [[ -f "$1" ]] || fail "expected file $1"; }
assert_absent() { [[ ! -e "$1" ]] || fail "expected no file $1"; }
assert_success() { "$@" || fail "expected success: $*"; }
assert_failure() { if "$@" >/dev/null 2>&1; then fail "expected failure: $*"; fi; }

fake_systemctl() {
  local action="$1"
  shift
  local unit="${*: -1}"
  local key="${unit//[^a-zA-Z0-9_.-]/_}"
  case "$action" in
    is-enabled) [[ -f "$state_dir/$key.enabled" ]] ;;
    is-active) [[ -f "$state_dir/$key.active" ]] ;;
    enable)
      [[ "${FAIL_ENABLE_UNIT:-}" != "$unit" ]] || return 1
      touch "$state_dir/$key.enabled" "$state_dir/$key.active"
      ;;
    stop) rm -f "$state_dir/$key.active" ;;
    disable) rm -f "$state_dir/$key.enabled" ;;
    *) fail "unexpected systemctl action $action" ;;
  esac
}
production_cron_systemctl() { fake_systemctl "$@"; }
production_cron_marker_owner() { :; }
production_cron_check_user() { return 0; }
production_cron_check_group() { return 0; }

test_selection_is_explicit_and_allowlisted() {
  production_cron_parse_jobs tcg-sealed-sync || fail "valid job was rejected"
  [[ "${#PRODUCTION_CRON_SELECTED_JOBS[@]}" == 1 ]] || fail "selection length differs"
  [[ "${PRODUCTION_CRON_SELECTED_JOBS[0]}" == tcg-sealed-sync ]] || fail "selection changed"
  assert_failure production_cron_parse_jobs
  assert_failure production_cron_parse_jobs unknown-job
  assert_failure production_cron_parse_jobs tcg-sealed-sync tcg-sealed-sync
}

test_global_marker_never_grants_job_authorization() {
  printf 'enabled\n' > "$test_root/ENABLE_PRODUCTION_CRONS"
  assert_failure production_cron_is_authorized "$test_root" tcg-sealed-sync
  mkdir -p "$marker_dir"
  printf 'enabled\n' > "$marker_dir/tcg-sealed-sync"
  assert_success production_cron_is_authorized "$test_root" tcg-sealed-sync
  assert_failure production_cron_is_authorized "$test_root" metrics-retention
  assert_failure production_cron_is_authorized "$test_root" unknown-job
}

test_host_preconditions_reject_missing_legacy_marker_or_preproduction_timer() {
  touch "$test_root/.env"
  cat > "$test_root/app.env" <<'ENV'
NEON_DATABASE_URL=postgres://example.invalid
NEON_AUTH_BASE_URL=https://auth.example.invalid
NEON_AUTH_JWKS_URL=https://auth.example.invalid/.well-known/jwks.json
NEON_AUTH_COOKIE_SECRET=test-cookie-secret
LUNIDEX_CRON_SECRET=test-cron-secret
ENV
  assert_failure production_cron_check_host_preconditions "$test_root"
  touch "$test_root/LEGACY_SCHEDULES_DISABLED"
  sed -i.bak '/^LUNIDEX_CRON_SECRET=/d' "$test_root/app.env"
  rm -f "$test_root/app.env.bak"
  assert_failure production_cron_check_host_preconditions "$test_root"
  cat >> "$test_root/app.env" <<'ENV'
LUNIDEX_CRON_SECRET=test-cron-secret
ENV
  local unit="lunidex-cron@tcg-sealed-sync.timer"
  local key="${unit//[^a-zA-Z0-9_.-]/_}"
  touch "$state_dir/$key.active"
  assert_failure production_cron_check_host_preconditions "$test_root"
  rm -f "$state_dir/$key.active"
  assert_success production_cron_check_host_preconditions "$test_root"
}

test_runtime_configuration_refuses_each_missing_required_name_without_values() {
  local name
  for name in NEON_DATABASE_URL NEON_AUTH_BASE_URL NEON_AUTH_JWKS_URL NEON_AUTH_COOKIE_SECRET LUNIDEX_CRON_SECRET; do
    cat > "$test_root/app.env" <<'ENV'
NEON_DATABASE_URL=postgres://example.invalid
NEON_AUTH_BASE_URL=https://auth.example.invalid
NEON_AUTH_JWKS_URL=https://auth.example.invalid/.well-known/jwks.json
NEON_AUTH_COOKIE_SECRET=test-cookie-secret
LUNIDEX_CRON_SECRET=test-cron-secret
ENV
    sed -i.bak "/^$name=/d" "$test_root/app.env"
    rm -f "$test_root/app.env.bak"
    if production_cron_check_runtime_environment "$test_root/app.env" \
      NEON_DATABASE_URL NEON_AUTH_BASE_URL NEON_AUTH_JWKS_URL NEON_AUTH_COOKIE_SECRET LUNIDEX_CRON_SECRET \
      >/dev/null 2>&1; then
      fail "missing $name was accepted"
    fi
  done
  cat > "$test_root/app.env" <<'ENV'
NEON_DATABASE_URL=postgres://example.invalid
NEON_AUTH_BASE_URL=https://auth.example.invalid
NEON_AUTH_JWKS_URL=https://auth.example.invalid/.well-known/jwks.json
NEON_AUTH_COOKIE_SECRET=test-cookie-secret
LUNIDEX_CRON_SECRET=test-cron-secret
ENV
  assert_success production_cron_check_runtime_environment "$test_root/app.env" \
    NEON_DATABASE_URL NEON_AUTH_BASE_URL NEON_AUTH_JWKS_URL NEON_AUTH_COOKIE_SECRET LUNIDEX_CRON_SECRET
}

test_selected_jobs_are_an_exact_allowlist() {
  production_cron_check_unselected_jobs_disabled "$test_root" tcg-sealed-sync || fail "clean unselected job was rejected"
  printf 'enabled\n' > "$marker_dir/metrics-retention"
  assert_failure production_cron_check_unselected_jobs_disabled "$test_root" tcg-sealed-sync
  rm -f "$marker_dir/metrics-retention"
  local unit="lunidex-production-cron@metrics-retention.timer"
  local key="${unit//[^a-zA-Z0-9_.-]/_}"
  touch "$state_dir/$key.enabled"
  assert_failure production_cron_check_unselected_jobs_disabled "$test_root" tcg-sealed-sync
  rm -f "$state_dir/$key.enabled"
}

test_tcg_timer_keeps_the_natural_utc_schedule_without_catch_up() {
  local timer_file="$script_dir/../../deploy/systemd-production/lunidex-production-cron@tcg-sealed-sync.timer"
  grep -Fqx 'OnCalendar=*-*-* 04:47:00 UTC' "$timer_file" || fail "TCG timer UTC schedule changed"
  grep -Fqx 'Persistent=false' "$timer_file" || fail "TCG timer catch-up behavior changed"
  grep -Fq '/run/lunidex-cron/shared.lock' "$script_dir/run-production-cron.sh" || fail "shared flock path changed"
}

test_enable_is_idempotent_and_disable_is_individual() {
  production_cron_enable_jobs "$test_root" tcg-sealed-sync || fail "enable failed"
  assert_file "$marker_dir/tcg-sealed-sync"
  local key="lunidex-production-cron@tcg-sealed-sync.timer"
  key="${key//[^a-zA-Z0-9_.-]/_}"
  assert_file "$state_dir/$key.enabled"
  assert_file "$state_dir/$key.active"
  production_cron_enable_jobs "$test_root" tcg-sealed-sync || fail "repeat enable failed"

  production_cron_enable_jobs "$test_root" metrics-retention || fail "second enable failed"
  production_cron_disable_jobs "$test_root" tcg-sealed-sync || fail "individual disable failed"
  assert_absent "$marker_dir/tcg-sealed-sync"
  assert_file "$marker_dir/metrics-retention"
  assert_absent "$state_dir/$key.enabled"
  assert_absent "$state_dir/$key.active"
  production_cron_disable_jobs "$test_root" tcg-sealed-sync || fail "repeat disable failed"
}

test_partial_enable_failure_rolls_back_only_changes_from_this_attempt() {
  production_cron_disable_jobs "$test_root" metrics-retention tcg-sealed-sync || fail "reset failed"
  local first_unit="lunidex-production-cron@metrics-retention.timer"
  local first_key="${first_unit//[^a-zA-Z0-9_.-]/_}"
  local failing_unit="lunidex-production-cron@tcg-sealed-sync.timer"
  local failing_key="${failing_unit//[^a-zA-Z0-9_.-]/_}"
  if FAIL_ENABLE_UNIT="$failing_unit" production_cron_enable_jobs "$test_root" metrics-retention tcg-sealed-sync >/dev/null 2>&1; then
    fail "partial activation should have failed"
  fi
  assert_absent "$marker_dir/metrics-retention"
  assert_absent "$marker_dir/tcg-sealed-sync"
  assert_absent "$state_dir/$first_key.enabled"
  assert_absent "$state_dir/$first_key.active"
  assert_absent "$state_dir/$failing_key.enabled"
  assert_absent "$state_dir/$failing_key.active"

  # Preserve a pre-existing authorized timer and marker across rollback.
  printf 'enabled\n' > "$marker_dir/metrics-retention"
  touch "$state_dir/$first_key.enabled" "$state_dir/$first_key.active"
  if FAIL_ENABLE_UNIT="$failing_unit" production_cron_enable_jobs "$test_root" metrics-retention tcg-sealed-sync >/dev/null 2>&1; then
    fail "partial activation should have failed"
  fi
  assert_file "$marker_dir/metrics-retention"
  assert_file "$state_dir/$first_key.enabled"
  assert_file "$state_dir/$first_key.active"
  assert_absent "$marker_dir/tcg-sealed-sync"
}

test_selection_is_explicit_and_allowlisted
test_global_marker_never_grants_job_authorization
test_host_preconditions_reject_missing_legacy_marker_or_preproduction_timer
test_runtime_configuration_refuses_each_missing_required_name_without_values
test_selected_jobs_are_an_exact_allowlist
test_tcg_timer_keeps_the_natural_utc_schedule_without_catch_up
test_enable_is_idempotent_and_disable_is_individual
test_partial_enable_failure_rolls_back_only_changes_from_this_attempt

echo "Production cron control tests passed."
