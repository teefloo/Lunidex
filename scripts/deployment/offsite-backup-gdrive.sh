#!/usr/bin/env bash
set -Eeuo pipefail

# Autonomous off-VPS encrypted backup uploader (zero LLM, zero Raspberry Pi).
# Only uploads *.enc archives and matching *.sha256 sidecars from BACKUP_DIR.

BACKUP_DIR="${BACKUP_DIR:-/opt/lunidex-production/backups}"
RCLONE_CONFIG="${RCLONE_CONFIG:-/etc/lunidex-backup/rclone.conf}"
REMOTE_DEST="${REMOTE_DEST:-gdrive:LunidexBackups/daily-postgres}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
LOCK_FILE="${LOCK_FILE:-/run/lunidex-offsite-backup/sync.lock}"
MAX_RETRIES="${MAX_RETRIES:-3}"
RETRY_DELAY_SECONDS="${RETRY_DELAY_SECONDS:-20}"
DISCORD_ENV_FILE="${DISCORD_ENV_FILE:-/etc/lunidex-backup/discord.env}"
DRY_RUN=0

if [[ "${1:-}" == "--dry-run" ]]; then
  DRY_RUN=1
fi

log() {
  printf '%s [lunidex-offsite-backup] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

notify_discord_failure() {
  local message="$1"
  local webhook_url="${DISCORD_WEBHOOK_URL:-}"
  if [[ -z "$webhook_url" && -f "$DISCORD_ENV_FILE" ]]; then
    webhook_url="$(sed -n 's/^DISCORD_WEBHOOK_URL=//p' "$DISCORD_ENV_FILE" | tail -n 1 | tr -d '"'"'")"
  fi
  if [[ -z "$webhook_url" ]]; then
    return 0
  fi
  if [[ ! "$webhook_url" =~ ^https://(discord\.com|discordapp\.com)/api/webhooks/ ]]; then
    log "WARNING: Ignoring non-Discord webhook URL."
    return 0
  fi
  local payload
  payload="$(jq -nc --arg content "⚠️ **[Lunidex VPS Backup]** ${message}" '{content: $content}')"
  curl -fsS --max-time 15 -H 'Content-Type: application/json' -d "$payload" "$webhook_url" >/dev/null || \
    log "WARNING: Failed to deliver Discord alert."
}

on_error() {
  local line="$1"
  local status="$2"
  local host
  host="$(hostname -s 2>/dev/null || echo 'ovh-vps')"
  log "ERROR: Backup transfer failed on ${host} at line ${line} (exit ${status})."
  notify_discord_failure "Échec du transfert des sauvegardes chiffrées sur \`${host}\` (ligne ${line}, code ${status}). Vérifier \`journalctl -u lunidex-offsite-backup.service\`."
  exit "$status"
}
trap 'on_error "$LINENO" "$?"' ERR

if [[ "$DRY_RUN" -eq 0 ]]; then
  mkdir -p "$(dirname "$LOCK_FILE")"
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    log "Another offsite backup transfer is already running; skipping."
    exit 0
  fi
fi

if [[ ! -d "$BACKUP_DIR" ]]; then
  log "ERROR: Backup directory does not exist: $BACKUP_DIR"
  exit 1
fi

if [[ "$DRY_RUN" -eq 0 && ! -s "$RCLONE_CONFIG" ]]; then
  log "ERROR: Missing rclone config: $RCLONE_CONFIG"
  exit 78
fi

# Collect strictly *.enc archives, fail-closed on suspicious names.
mapfile -t enc_files < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name '*.enc' -printf '%f\n' | sort)
if ((${#enc_files[@]} == 0)); then
  log "ERROR: No encrypted backup files (*.enc) found in $BACKUP_DIR"
  exit 1
fi

for name in "${enc_files[@]}"; do
  if [[ "$name" =~ (key|secret|private|pgpass|password|\.env) ]]; then
    log "ERROR: Refusing suspicious filename in backup directory: $name"
    exit 65
  fi
done

# Pre-upload SHA-256 verification (fail-closed: missing or invalid checksum aborts).
verified_files=()
for enc_name in "${enc_files[@]}"; do
  sha_name=""
  if [[ "$enc_name" == *.dump.enc && -f "${BACKUP_DIR}/${enc_name%.dump.enc}.sha256" ]]; then
    sha_name="${enc_name%.dump.enc}.sha256"
  elif [[ "$enc_name" == *.tar.gz.enc && -f "${BACKUP_DIR}/${enc_name%.tar.gz.enc}.sha256" ]]; then
    sha_name="${enc_name%.tar.gz.enc}.sha256"
  fi
  if [[ -z "$sha_name" ]]; then
    log "ERROR: Missing .sha256 sidecar for $enc_name"
    exit 65
  fi
  (cd "$BACKUP_DIR" && sha256sum -c "$sha_name" >/dev/null)
  verified_files+=("$enc_name" "$sha_name")
done

log "Verified ${#enc_files[@]} encrypted archive(s) locally."

if [[ "$DRY_RUN" -eq 1 ]]; then
  log "DRY_RUN=1: Would sync ${#verified_files[@]} files to ${REMOTE_DEST}."
  exit 0
fi

# Read existing remote listing so we only upload missing files and avoid needless traffic.
remote_list="$(rclone --config "$RCLONE_CONFIG" lsf --files-only "$REMOTE_DEST" 2>/dev/null || true)"

retry_cmd() {
  local attempt=1
  while true; do
    if "$@"; then
      return 0
    fi
    if ((attempt >= MAX_RETRIES)); then
      return 1
    fi
    local delay=$((RETRY_DELAY_SECONDS * attempt))
    log "WARNING: Command failed (attempt ${attempt}/${MAX_RETRIES}); retrying in ${delay}s..."
    sleep "$delay"
    attempt=$((attempt + 1))
  done
}

uploaded=0
for file_name in "${verified_files[@]}"; do
  if printf '%s\n' "$remote_list" | grep -Fxq "$file_name"; then
    continue
  fi
  retry_cmd rclone --config "$RCLONE_CONFIG" copyto \
    --contimeout 30s --timeout 300s --retries 2 \
    "${BACKUP_DIR}/${file_name}" "${REMOTE_DEST}/${file_name}"
  uploaded=$((uploaded + 1))
done

# Post-upload SHA-256 verification on the latest PG17 and Coolify archives by re-reading Drive.
verify_latest_remote() {
  local pattern="$1"
  local latest_enc
  latest_enc="$(printf '%s\n' "${enc_files[@]}" | grep -E "$pattern" | sort | tail -n 1 || true)"
  if [[ -z "$latest_enc" ]]; then
    return 0
  fi
  local sha_name
  if [[ "$latest_enc" == *.dump.enc ]]; then
    sha_name="${latest_enc%.dump.enc}.sha256"
  else
    sha_name="${latest_enc%.tar.gz.enc}.sha256"
  fi
  local expected_sha remote_sha
  expected_sha="$(awk '{print $1}' "${BACKUP_DIR}/${sha_name}")"
  remote_sha="$(rclone --config "$RCLONE_CONFIG" cat "${REMOTE_DEST}/${latest_enc}" | sha256sum | awk '{print $1}')"
  if [[ "$expected_sha" != "$remote_sha" ]]; then
    log "ERROR: Remote SHA-256 mismatch for ${latest_enc}"
    return 1
  fi
  log "Verified remote SHA-256 for ${latest_enc}."
}

retry_cmd verify_latest_remote '^lunidex-pg17-.*\.dump\.enc$'
retry_cmd verify_latest_remote '^coolify-backup-.*\.tar\.gz\.enc$'

# Apply retention strictly inside REMOTE_DEST on *.enc/*.sha256 only when uploads & verification succeeded.
if ((RETENTION_DAYS > 0)); then
  rclone --config "$RCLONE_CONFIG" delete \
    --min-age "${RETENTION_DAYS}d" \
    --include '*.enc' \
    --include '*.sha256' \
    "$REMOTE_DEST"
fi

log "Offsite backup complete: uploaded=${uploaded}, verified_local=${#enc_files[@]}, retention_days=${RETENTION_DAYS}."
