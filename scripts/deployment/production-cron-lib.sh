#!/usr/bin/env bash
# Shared policy and state transitions for production scheduled jobs.

PRODUCTION_CRON_SELECTED_JOBS=()

production_cron_valid_job() {
  case "${1:-}" in
    metrics-retention|tcg-sealed-sync) return 0 ;;
    *) return 1 ;;
  esac
}

production_cron_unit_for_job() {
  case "${1:-}" in
    metrics-retention|tcg-sealed-sync) printf 'lunidex-production-cron@%s.timer\n' "$1" ;;
    *) return 64 ;;
  esac
}

production_cron_parse_jobs() {
  PRODUCTION_CRON_SELECTED_JOBS=()
  if [[ "$#" -eq 0 ]]; then
    echo "Select at least one production cron job explicitly." >&2
    return 64
  fi

  local job existing index
  for job in "$@"; do
    if ! production_cron_valid_job "$job"; then
      echo "Unknown production Lunidex cron job: $job" >&2
      return 64
    fi
    for ((index = 0; index < ${#PRODUCTION_CRON_SELECTED_JOBS[@]}; index += 1)); do
      existing="${PRODUCTION_CRON_SELECTED_JOBS[index]}"
      if [[ "$existing" == "$job" ]]; then
        echo "Production cron job was selected more than once: $job" >&2
        return 64
      fi
    done
    PRODUCTION_CRON_SELECTED_JOBS+=("$job")
  done
}

production_cron_systemctl() {
  systemctl "$@"
}

production_cron_marker_owner() {
  chown root:lunidex-deploy "$1"
}

production_cron_check_user() {
  id -u "$1" >/dev/null 2>&1
}

production_cron_check_group() {
  getent group "$1" >/dev/null 2>&1
}

production_cron_env_has_nonempty_value() {
  local env_file="$1" name="$2"
  awk -v expected_name="$name" '
    {
      separator = index($0, "=")
      if (separator > 0 && substr($0, 1, separator - 1) == expected_name) {
        value = substr($0, separator + 1)
        sub(/^[[:space:]]+/, "", value)
        sub(/[[:space:]]+$/, "", value)
        if (value != "" && value != "\"\"" && value != "\047\047") found = 1
      }
    }
    END { exit(found ? 0 : 1) }
  ' "$env_file"
}

production_cron_check_runtime_environment() {
  local env_file="$1" name
  shift
  local -a missing=()
  for name in "$@"; do
    if ! production_cron_env_has_nonempty_value "$env_file" "$name"; then
      missing+=("$name")
    fi
  done
  if [[ "${#missing[@]}" -gt 0 ]]; then
    printf 'Missing required production runtime variable names in app.env:' >&2
    printf ' %s' "${missing[@]}" >&2
    printf '\n' >&2
    return 78
  fi
}

production_cron_marker_path() {
  local root="$1" job="$2"
  production_cron_valid_job "$job" || return 64
  printf '%s/cron-enabled/%s\n' "$root" "$job"
}

production_cron_marker_authorized() {
  local marker="$1"
  [[ -f "$marker" && ! -L "$marker" ]] || return 1
  [[ "$(cat "$marker" 2>/dev/null)" == "enabled" ]]
}

production_cron_is_authorized() {
  local root="$1" job="$2" marker
  production_cron_valid_job "$job" || return 1
  marker="$(production_cron_marker_path "$root" "$job")" || return 1
  production_cron_marker_authorized "$marker"
}

production_cron_check_host_preconditions() {
  local root="$1" unit
  if [[ ! -f "$root/LEGACY_SCHEDULES_DISABLED" ]]; then
    echo "Create LEGACY_SCHEDULES_DISABLED after verifying no other scheduler can target production." >&2
    return 78
  fi
  if [[ ! -f "$root/.env" || ! -f "$root/app.env" ]]; then
    echo "Production environment files are missing." >&2
    return 78
  fi
  production_cron_check_runtime_environment "$root/app.env" \
    NEON_DATABASE_URL NEON_AUTH_BASE_URL NEON_AUTH_JWKS_URL NEON_AUTH_COOKIE_SECRET LUNIDEX_CRON_SECRET || return 78
  if ! production_cron_check_user lunidex-deploy || ! production_cron_check_group lunidex-deploy; then
    echo "The lunidex-deploy service account or group is missing." >&2
    return 78
  fi

  for unit in \
    lunidex-cron@metrics-retention.timer \
    lunidex-cron@tcg-sealed-sync.timer; do
    if production_cron_systemctl is-enabled --quiet "$unit" \
      || production_cron_systemctl is-active --quiet "$unit"; then
      echo "A preproduction timer is enabled or active: $unit" >&2
      return 78
    fi
  done
}

production_cron_job_selected() {
  local requested="${1:-}" selected
  shift
  for selected in "$@"; do
    [[ "$selected" == "$requested" ]] && return 0
  done
  return 1
}

production_cron_check_unselected_jobs_disabled() {
  local root="$1" job unit marker marker_status
  shift
  local -a selected_jobs=("$@")
  for job in metrics-retention tcg-sealed-sync; do
    production_cron_job_selected "$job" "${selected_jobs[@]}" && continue
    marker="$(production_cron_marker_path "$root" "$job")"
    if production_cron_marker_state "$marker"; then
      echo "Unselected production cron job remains authorized: $job; disable it first." >&2
      return 78
    else
      marker_status="$?"
      if [[ "$marker_status" -ne 1 ]]; then
        return "$marker_status"
      fi
    fi
    unit="$(production_cron_unit_for_job "$job")"
    if production_cron_systemctl is-enabled --quiet "$unit" \
      || production_cron_systemctl is-active --quiet "$unit"; then
      echo "Unselected production timer is enabled or active: $unit; disable it first." >&2
      return 78
    fi
  done
}

production_cron_marker_state() {
  local marker="$1"
  if [[ -L "$marker" ]]; then
    echo "Refusing a symbolic-link production cron authorization marker: $marker" >&2
    return 78
  fi
  if [[ -e "$marker" ]]; then
    if ! production_cron_marker_authorized "$marker"; then
      echo "Refusing an invalid production cron authorization marker: $marker" >&2
      return 78
    fi
    return 0
  fi
  return 1
}

production_cron_write_marker() {
  local marker_dir="$1" job="$2" marker temporary
  # Callers pass the production root, not the marker directory.
  marker_dir="$1/cron-enabled"
  marker="$marker_dir/$job"
  mkdir -p "$marker_dir"
  production_cron_marker_owner "$marker_dir" || return 1
  chmod 0750 "$marker_dir" || return 1

  if production_cron_marker_authorized "$marker"; then
    return 0
  fi
  if [[ -e "$marker" || -L "$marker" ]]; then
    echo "Refusing to overwrite an invalid production cron authorization marker: $marker" >&2
    return 78
  fi

  temporary="$(mktemp "$marker_dir/.$job.XXXXXX")" || return 1
  if ! printf 'enabled\n' > "$temporary" \
    || ! production_cron_marker_owner "$temporary" \
    || ! chmod 0640 "$temporary" \
    || ! mv -f "$temporary" "$marker"; then
    rm -f "$temporary"
    return 1
  fi
}

production_cron_enable_jobs() {
  local root="$1"
  shift
  local -a jobs=("$@") previous_marker=() previous_enabled=() previous_active=()
  local count="${#jobs[@]}" index job unit marker
  local activation_failed=0 rollback_failed=0 marker_status

  production_cron_parse_jobs "${jobs[@]}" || return $?
  jobs=("${PRODUCTION_CRON_SELECTED_JOBS[@]}")
  count="${#jobs[@]}"

  # Snapshot the complete selected state before changing any marker or timer.
  for ((index = 0; index < count; index += 1)); do
    job="${jobs[index]}"
    marker="$(production_cron_marker_path "$root" "$job")"
    if production_cron_marker_state "$marker"; then
      previous_marker[index]=1
    else
      marker_status="$?"
      if [[ "$marker_status" -eq 1 ]]; then
        previous_marker[index]=0
      else
        return "$marker_status"
      fi
    fi
    unit="$(production_cron_unit_for_job "$job")"
    if production_cron_systemctl is-enabled --quiet "$unit"; then previous_enabled[index]=1; else previous_enabled[index]=0; fi
    if production_cron_systemctl is-active --quiet "$unit"; then previous_active[index]=1; else previous_active[index]=0; fi
  done

  for job in "${jobs[@]}"; do
    if ! production_cron_write_marker "$root" "$job"; then
      echo "Could not authorize production cron job: $job" >&2
      activation_failed=1
      break
    fi
    unit="$(production_cron_unit_for_job "$job")"
    if ! production_cron_systemctl enable --now "$unit"; then
      echo "Could not enable production timer: $unit" >&2
      activation_failed=1
      break
    fi
  done
  [[ "$activation_failed" -eq 0 ]] && return 0

  echo "Rolling back production cron changes from this attempt." >&2
  for ((index = count - 1; index >= 0; index -= 1)); do
    job="${jobs[index]}"
    marker="$(production_cron_marker_path "$root" "$job")"
    unit="$(production_cron_unit_for_job "$job")"
    if [[ "${previous_marker[index]}" == 0 ]]; then
      rm -f "$marker" || rollback_failed=1
    fi
    if [[ "${previous_active[index]}" == 0 ]] && production_cron_systemctl is-active --quiet "$unit"; then
      production_cron_systemctl stop "$unit" || rollback_failed=1
    fi
    if [[ "${previous_enabled[index]}" == 0 ]] && production_cron_systemctl is-enabled --quiet "$unit"; then
      production_cron_systemctl disable "$unit" || rollback_failed=1
    fi
  done
  if [[ "$rollback_failed" -ne 0 ]]; then
    echo "Production cron rollback could not restore every timer state; inspect systemd and cron-enabled markers." >&2
  else
    echo "Production cron timers and authorization markers were restored to their pre-command state." >&2
  fi
  return 1
}

production_cron_disable_jobs() {
  local root="$1"
  shift
  local -a jobs=("$@")
  local job unit marker failed=0
  production_cron_parse_jobs "${jobs[@]}" || return $?
  jobs=("${PRODUCTION_CRON_SELECTED_JOBS[@]}")

  # Remove permission first so a timer racing with this command fails closed.
  for job in "${jobs[@]}"; do
    marker="$(production_cron_marker_path "$root" "$job")"
    if [[ -L "$marker" || -e "$marker" ]]; then
      rm -f "$marker" || failed=1
    fi
  done
  for job in "${jobs[@]}"; do
    unit="$(production_cron_unit_for_job "$job")"
    if production_cron_systemctl is-active --quiet "$unit"; then
      production_cron_systemctl stop "$unit" || failed=1
    fi
    if production_cron_systemctl is-enabled --quiet "$unit"; then
      production_cron_systemctl disable "$unit" || failed=1
    fi
  done
  if [[ "$failed" -ne 0 ]]; then
    echo "One or more production timers could not be fully disabled." >&2
    return 1
  fi
}

production_cron_disable_all_jobs() {
  production_cron_disable_jobs "$1" metrics-retention tcg-sealed-sync
}

