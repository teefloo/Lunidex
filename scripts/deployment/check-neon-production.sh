#!/usr/bin/env bash
set -Eeuo pipefail

mode="${1:-}"
value="${2:-}"
# Bash with `set -u` treats an empty array as unset on some runner versions.
# Both endpoints are same-origin probes, so always send the production Origin.
origin_args=(-H 'Origin: https://lunidex.app')

case "$mode" in
  provider)
    # Before replacement the public app can still be the Supabase build. Probe
    # the configured Neon Auth service directly instead of routing through it.
    if [[ ! "$value" =~ ^https://ep-[A-Za-z0-9-]+\.neonauth\.[A-Za-z0-9-]+\.aws\.neon\.tech/[A-Za-z0-9_-]+/auth/?$ ]]; then
      echo 'Neon Auth provider probe requires the configured HTTPS Neon Auth base URL.' >&2
      exit 64
    fi
    endpoint="${value%/}/get-session"
    ;;
  app)
    if [[ "$value" != 'https://lunidex.app/api/auth/get-session' ]]; then
      echo 'Neon Auth app probe is restricted to the production session endpoint.' >&2
      exit 64
    fi
    endpoint="$value"
    ;;
  *)
    echo 'Usage: check-neon-production.sh provider <NEON_AUTH_BASE_URL> | app https://lunidex.app/api/auth/get-session' >&2
    exit 64
    ;;
esac

response_body="$(mktemp)"
trap 'rm -f "$response_body"' EXIT

http_status="$(curl --silent --show-error --max-time 10 \
  --output "$response_body" \
  --write-out '%{http_code}' \
  -H 'Accept: application/json' \
  "${origin_args[@]}" \
  "$endpoint")" || {
  echo 'Neon Auth availability probe could not reach the session endpoint.' >&2
  exit 1
}

case "$http_status" in
  200)
    if ! python3 -c 'import json, sys; sys.exit(0 if json.load(open(sys.argv[1], encoding="utf-8")) is None else 1)' "$response_body" 2>/dev/null; then
      echo 'Neon Auth session endpoint returned HTTP 200 without the expected anonymous JSON null.' >&2
      exit 1
    fi
    echo 'Neon Auth anonymous session endpoint returned HTTP 200 with JSON null.'
    ;;
  402)
    echo 'Neon Auth is unavailable: HTTP 402 quota response. This is a provider/functionality failure, not a Node process-health failure.' >&2
    exit 1
    ;;
  *)
    echo "Neon Auth session endpoint returned HTTP $http_status; provider functionality is unavailable." >&2
    exit 1
    ;;
esac
