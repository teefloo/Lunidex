#!/usr/bin/env bash
set -Eeuo pipefail

hours="${1:-0}"
app_env="${2:-/opt/lunidex-production/app.env}"

if [[ "$hours" != '0' && "$hours" != '48' ]]; then
  echo 'Telemetry window must be 0 or 48 hours.' >&2
  exit 64
fi
if [[ ! -f "$app_env" || ! -r "$app_env" || ! -w "$app_env" ]]; then
  echo 'The production app environment file must exist and be readable and writable.' >&2
  exit 78
fi

temp_file="$(mktemp "${app_env}.telemetry.XXXXXX")"
trap 'rm -f -- "$temp_file"' EXIT
umask 077

# Replace only these three optional telemetry settings. All other runtime
# settings, including secrets, remain byte-for-byte unchanged.
awk -F= '
  $1 == "LUNIDEX_CU_TELEMETRY_ENABLED" ||
  $1 == "LUNIDEX_CU_TELEMETRY_STARTED_AT" ||
  $1 == "LUNIDEX_CU_TELEMETRY_EXPIRES_AT" { next }
  { print }
' "$app_env" > "$temp_file"

if [[ "$hours" == '48' ]]; then
  started_at="$(date -u +%s)"
  [[ "$started_at" =~ ^[0-9]{10}$ ]] || {
    echo 'Could not create a valid UTC telemetry start timestamp.' >&2
    exit 78
  }
  expires_at=$((started_at + 48 * 60 * 60))
  printf 'LUNIDEX_CU_TELEMETRY_ENABLED=true\nLUNIDEX_CU_TELEMETRY_STARTED_AT=%s\nLUNIDEX_CU_TELEMETRY_EXPIRES_AT=%s\n' \
    "$started_at" "$expires_at" >> "$temp_file"
else
  started_at=0
  expires_at=0
fi

chmod 0600 "$temp_file"
mv -f -- "$temp_file" "$app_env"
trap - EXIT

if [[ "$hours" == '48' ]]; then
  printf 'LUNIDEX_CU_TELEMETRY_WINDOW started_at=%s expires_at=%s duration_seconds=172800\n' \
    "$started_at" "$expires_at"
else
  printf '%s\n' 'LUNIDEX_CU_TELEMETRY_WINDOW enabled=false'
fi
