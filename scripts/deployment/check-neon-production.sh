#!/usr/bin/env bash
# Retired compatibility stub. Neon Auth is not a health dependency of the
# PostgreSQL/Better Auth target, and this script must never probe production.
set -Eeuo pipefail

printf '%s\n' 'This legacy Neon Auth probe is disabled. Use the current application health endpoint and standalone Better Auth probe.' >&2
exit 2
