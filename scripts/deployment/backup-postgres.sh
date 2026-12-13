#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf 'Erreur: %s\n' "$1" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Usage: backup-postgres.sh [--output-dir <dir>] [--retention-days <days>] [--prefix <name>]
                           [--require-mount <mountpoint>]

Variables requises :
  - DATABASE_URL : URL PostgreSQL source (jamais journalisée)
  - BACKUP_ENCRYPTION_PASSPHRASE ou BACKUP_ENCRYPTION_KEY_FILE : secret de chiffrement AES-256-GCM (PBKDF2)
  - --require-mount : refuse de sauvegarder si le chemin cible n'est pas sur le montage attendu
EOF
}

output_dir="${BACKUP_OUTPUT_DIR:-./backups}"
retention_days="${BACKUP_RETENTION_DAYS:-}"
backup_prefix="lunidex-pg"
required_mountpoint=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --output-dir)
      [[ $# -ge 2 ]] || fail "--output-dir requiert un chemin."
      output_dir="$2"
      shift 2
      ;;
    --retention-days)
      [[ $# -ge 2 ]] || fail "--retention-days requiert un entier positif."
      retention_days="$2"
      shift 2
      ;;
    --prefix)
      [[ $# -ge 2 ]] || fail "--prefix requiert un préfixe."
      backup_prefix="$2"
      shift 2
      ;;
    --require-mount)
      [[ $# -ge 2 ]] || fail "--require-mount requiert le point de montage attendu."
      required_mountpoint="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      fail "Option non reconnue: $1"
      ;;
  esac
done

if [[ -n "$retention_days" ]] && ! [[ "$retention_days" =~ ^[1-9][0-9]*$ ]]; then
  fail "--retention-days doit être un entier strictement positif."
fi

command -v pg_dump >/dev/null 2>&1 || fail "pg_dump est requis."
command -v pg_restore >/dev/null 2>&1 || fail "pg_restore est requis."
command -v psql >/dev/null 2>&1 || fail "psql est requis."
command -v node >/dev/null 2>&1 || fail "Node.js est requis pour le chiffrement authentifié."
command -v openssl >/dev/null 2>&1 || fail "openssl est requis."

file_sha256() {
  local target_file="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$target_file" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$target_file" | awk '{print $1}'
  else
    openssl dgst -sha256 -r "$target_file" | awk '{print $1}'
  fi
}

db_url="${DATABASE_URL:-}"
[[ -n "$db_url" ]] || fail "Définissez DATABASE_URL."
unset DATABASE_URL

if [[ -n "${BACKUP_ENCRYPTION_KEY_FILE:-}" ]]; then
  [[ -r "$BACKUP_ENCRYPTION_KEY_FILE" && -s "$BACKUP_ENCRYPTION_KEY_FILE" ]] \
    || fail "BACKUP_ENCRYPTION_KEY_FILE introuvable ou vide."
elif [[ -n "${BACKUP_ENCRYPTION_PASSPHRASE:-}" ]]; then
  [[ "${#BACKUP_ENCRYPTION_PASSPHRASE}" -ge 16 ]] \
    || fail "BACKUP_ENCRYPTION_PASSPHRASE doit contenir au moins 16 caractères."
else
  fail "Définissez BACKUP_ENCRYPTION_PASSPHRASE ou BACKUP_ENCRYPTION_KEY_FILE."
fi

if [[ -n "$required_mountpoint" ]]; then
  command -v mountpoint >/dev/null 2>&1 || fail "mountpoint est requis avec --require-mount."
  command -v findmnt >/dev/null 2>&1 || fail "findmnt est requis avec --require-mount."
  command -v realpath >/dev/null 2>&1 || fail "realpath est requis avec --require-mount."
  [[ -d "$required_mountpoint" && ! -L "$required_mountpoint" ]] || fail "Le point de montage attendu est absent ou invalide."
  mountpoint -q "$required_mountpoint" || fail "Le NAS attendu n'est pas monté; aucune archive n'a été écrite."
  expected_mount="$(realpath -e "$required_mountpoint")"
  resolved_output="$(realpath -m "$output_dir")"
  [[ "$resolved_output" == "$expected_mount" || "$resolved_output" == "$expected_mount/"* ]] \
    || fail "Le dossier de sortie ne se trouve pas sous le montage NAS attendu."
  actual_mount="$(findmnt --noheadings --output TARGET --target "$resolved_output" | head -n 1 | xargs)"
  [[ -n "$actual_mount" && "$(realpath -e "$actual_mount")" == "$expected_mount" ]] \
    || fail "Le dossier de sortie n'est pas sur le montage NAS attendu; aucune archive n'a été écrite."
fi

mkdir -p "$output_dir"
chmod 700 "$output_dir"

work_dir="$(mktemp -d)"
chmod 700 "$work_dir"
cleanup() {
  rm -rf "$work_dir"
}
trap cleanup EXIT

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if ! printf '%s' "$db_url" | node "$script_dir/postgres-connection-service.mjs" "$work_dir"; then
  unset db_url
  fail "Impossible de préparer une connexion PostgreSQL temporaire protégée."
fi
unset db_url
export PGSERVICEFILE="$work_dir/pg_service.conf"
export PGPASSFILE="$work_dir/pgpass"
backup_connection="service=lunidex_backup"

timestamp_utc="$(date -u +%Y%m%dT%H%M%SZ)"
base_name="${backup_prefix}-${timestamp_utc}"
raw_dump="$work_dir/${base_name}.dump"
verify_dump="$work_dir/${base_name}.verify.dump"
enc_file="$output_dir/${base_name}.dump.enc"
sha_file="$output_dir/${base_name}.sha256"
manifest_file="$output_dir/${base_name}.manifest.json"

printf '1. Export logique pg_dump (format custom, sans propriétaire ni ACL)...\n'
pg_dump \
  --format=custom \
  --no-owner \
  --no-acl \
  --exclude-table='neon_auth.jwks' \
  --exclude-table='neon_auth.project_config' \
  --exclude-schema='supabase_*' \
  --exclude-schema=pgbouncer \
  --exclude-schema=auth \
  --exclude-schema=storage \
  --exclude-schema=realtime \
  --file="$raw_dump" \
  "$backup_connection"

pg_restore --list "$raw_dump" >/dev/null || fail "L'archive pg_dump générée est invalide."
dump_sha256="$(file_sha256 "$raw_dump")"
dump_bytes="$(wc -c < "$raw_dump" | tr -d '[:space:]')"

printf '2. Chiffrement authentifié AES-256-GCM (PBKDF2-HMAC-SHA256, 600000 itérations)...\n'
node "$script_dir/postgres-backup-crypto.mjs" encrypt "$raw_dump" "$enc_file"
chmod 600 "$enc_file"

enc_sha256="$(file_sha256 "$enc_file")"
enc_bytes="$(wc -c < "$enc_file" | tr -d '[:space:]')"

printf '3. Vérification de relecture (déchiffrement authentifié + pg_restore --list)...\n'
node "$script_dir/postgres-backup-crypto.mjs" decrypt "$enc_file" "$verify_dump"
verify_sha256="$(file_sha256 "$verify_dump")"
[[ "$verify_sha256" == "$dump_sha256" ]] || fail "Échec de vérification SHA-256 après déchiffrement."
pg_restore --list "$verify_dump" >/dev/null || fail "Échec de lecture pg_restore sur l'archive déchiffrée."

printf '4. Génération du manifeste d''intégrité (sans secret ni PII)...\n'
pg_version="$(psql --no-psqlrc --no-password --set=ON_ERROR_STOP=1 --tuples-only --no-align \
  --command="show server_version" "$backup_connection" | tr -d '[:space:]')"
table_counts_json="$(psql --no-psqlrc --no-password --set=ON_ERROR_STOP=1 --tuples-only --no-align \
  "$backup_connection" 2>/dev/null <<'SQL'
select coalesce(json_object_agg(schemaname || '.' || relname, n_live_tup order by schemaname, relname), '{}'::json)::text
from pg_stat_user_tables
where schemaname in ('app', 'public', 'analytics', 'neon_auth')
  and schemaname || '.' || relname not in ('neon_auth.jwks', 'neon_auth.project_config');
SQL
)" || table_counts_json="{}"

cat > "$sha_file" <<EOF
${enc_sha256}  ${base_name}.dump.enc
EOF
chmod 600 "$sha_file"

cat > "$manifest_file" <<EOF
{
  "format": "pg_dump-custom-aes256gcm-pbkdf2",
  "created_at_utc": "${timestamp_utc}",
  "postgres_server_version": "${pg_version}",
  "cipher": "aes-256-gcm",
  "kdf": "pbkdf2-sha256-600000",
  "encrypted_file": "${base_name}.dump.enc",
  "encrypted_bytes": ${enc_bytes},
  "encrypted_sha256": "${enc_sha256}",
  "plaintext_dump_bytes": ${dump_bytes},
  "plaintext_dump_sha256": "${dump_sha256}",
  "schema_scopes": ["app", "public", "analytics", "neon_auth Better Auth tables (excluding jwks and project_config)"],
  "estimated_live_tuples": ${table_counts_json}
}
EOF
chmod 600 "$manifest_file"

if [[ -n "$retention_days" ]]; then
  printf '5. Nettoyage des sauvegardes de plus de %s jours dans %s...\n' "$retention_days" "$output_dir"
  find "$output_dir" -maxdepth 1 -type f \
    \( -name "${backup_prefix}-*.dump.enc" -o -name "${backup_prefix}-*.sha256" -o -name "${backup_prefix}-*.manifest.json" \) \
    -mtime +"$retention_days" -delete
fi

printf 'Sauvegarde chiffrée réussie : %s (sha256=%s)\n' "$enc_file" "${enc_sha256:0:12}..."
