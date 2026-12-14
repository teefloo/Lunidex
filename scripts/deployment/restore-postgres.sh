#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf 'Erreur: %s\n' "$1" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Usage: restore-postgres.sh --backup-file <path/to/*.dump.enc> [--clean-target]

Variables requises :
  - TARGET_DATABASE_URL (ou DATABASE_URL) : URL PostgreSQL cible de répétition
  - BACKUP_ENCRYPTION_PASSPHRASE ou BACKUP_ENCRYPTION_KEY_FILE : secret de déchiffrement

Options :
  --backup-file <path> : archive chiffrée .dump.enc (vérifie .sha256 et .manifest.json adjacents si présents)
  --clean-target       : recrée app, public, analytics et neon_auth sur une base de répétition locale uniquement

Ce script est volontairement limité aux répétitions sur loopback dans une base
nommée lunidex_rehearsal_*. La restauration de production requiert une procédure
séparée, revue et approuvée.
EOF
}

backup_file=""
clean_target=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --backup-file)
      [[ $# -ge 2 ]] || fail "--backup-file requiert un chemin."
      backup_file="$2"
      shift 2
      ;;
    --clean-target)
      clean_target=1
      shift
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

[[ -n "$backup_file" && -s "$backup_file" ]] || fail "Fichier de sauvegarde introuvable ou vide: $backup_file"
command -v pg_restore >/dev/null 2>&1 || fail "pg_restore est requis."
command -v psql >/dev/null 2>&1 || fail "psql est requis."
command -v node >/dev/null 2>&1 || fail "Node.js est requis pour le déchiffrement authentifié."
command -v openssl >/dev/null 2>&1 || fail "openssl est requis pour la vérification d'intégrité."

auth_crypto="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/postgres-backup-crypto.mjs"
[[ -f "$auth_crypto" ]] || fail "Helper de chiffrement authentifié introuvable."

target_url="${TARGET_DATABASE_URL:-${DATABASE_URL:-}}"
[[ -n "$target_url" ]] || fail "Définissez TARGET_DATABASE_URL (ou DATABASE_URL)."

# Validate the connection target before any database query or restore. The URL
# is passed through the environment and is never echoed or parsed by shell tools.
TARGET_DATABASE_URL="$target_url" node --input-type=module -e '
  try {
    const url = new URL(process.env.TARGET_DATABASE_URL ?? "");
    const host = url.hostname.toLowerCase();
    const database = decodeURIComponent(url.pathname.slice(1));
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) process.exit(1);
    if (!/^lunidex_rehearsal_[a-z0-9_]+$/i.test(database)) process.exit(1);
  } catch {
    process.exit(1);
  }
' || fail "Refusing restore: target must be loopback and named lunidex_rehearsal_* (URL was not queried)."

if [[ -n "${BACKUP_ENCRYPTION_KEY_FILE:-}" ]]; then
  [[ -r "$BACKUP_ENCRYPTION_KEY_FILE" && -s "$BACKUP_ENCRYPTION_KEY_FILE" ]] \
    || fail "BACKUP_ENCRYPTION_KEY_FILE introuvable ou vide."
elif [[ -n "${BACKUP_ENCRYPTION_PASSPHRASE:-}" ]]; then
  [[ "${#BACKUP_ENCRYPTION_PASSPHRASE}" -ge 16 ]] \
    || fail "BACKUP_ENCRYPTION_PASSPHRASE doit contenir au moins 16 caractères."
else
  fail "Définissez BACKUP_ENCRYPTION_PASSPHRASE ou BACKUP_ENCRYPTION_KEY_FILE."
fi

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

backup_dir="$(cd "$(dirname "$backup_file")" && pwd)"
backup_base="$(basename "$backup_file")"
stem="${backup_base%.dump.enc}"
sha_file="$backup_dir/${stem}.sha256"
manifest_file="$backup_dir/${stem}.manifest.json"

printf '1. Contrôle d’intégrité du fichier chiffré...\n'
actual_enc_sha256="$(file_sha256 "$backup_file")"
if [[ -s "$sha_file" ]]; then
  expected_enc_sha256="$(awk '{print $1}' "$sha_file" | head -n 1 | tr -d '[:space:]')"
  [[ "$actual_enc_sha256" == "$expected_enc_sha256" ]] \
    || fail "Empreinte SHA-256 chiffrée invalide (attendu=${expected_enc_sha256}, réel=${actual_enc_sha256})."
fi

work_dir="$(mktemp -d)"
chmod 700 "$work_dir"
cleanup() {
  rm -rf "$work_dir"
}
trap cleanup EXIT

plain_dump="$work_dir/${stem}.dump"
printf '2. Déchiffrement authentifié AES-256-GCM vers un répertoire temporaire (0700)...\n'
node "$auth_crypto" decrypt "$backup_file" "$plain_dump"

if [[ -s "$manifest_file" ]]; then
  expected_plain_sha256="$(grep '"plaintext_dump_sha256"' "$manifest_file" | sed -E 's/.*"([0-9a-f]{64})".*/\1/' | head -n 1)"
  if [[ -n "$expected_plain_sha256" ]]; then
    actual_plain_sha256="$(file_sha256 "$plain_dump")"
    [[ "$actual_plain_sha256" == "$expected_plain_sha256" ]] \
      || fail "Empreinte SHA-256 du dump déchiffré invalide (attendu=${expected_plain_sha256}, réel=${actual_plain_sha256})."
  fi
fi

pg_restore --list "$plain_dump" >/dev/null || fail "Le dump déchiffré n’est pas une archive pg_dump valide."

printf '3. Vérification de la base de répétition locale...\n'
if [[ "$clean_target" -eq 1 ]]; then
  psql --no-psqlrc --no-password --set=ON_ERROR_STOP=1 "$target_url" <<'SQL'
drop schema if exists app, public, analytics, neon_auth cascade;
create schema public;
SQL
else
  non_empty="$(psql --no-psqlrc --no-password --set=ON_ERROR_STOP=1 --tuples-only --no-align "$target_url" <<'SQL'
select exists (
  select 1
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('app', 'public', 'analytics', 'neon_auth')
    and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
    and not exists (
      select 1 from pg_catalog.pg_depend d
      where d.classid = 'pg_catalog.pg_class'::regclass
        and d.objid = c.oid
        and d.objsubid = 0
        and d.refclassid = 'pg_catalog.pg_extension'::regclass
        and d.deptype = 'e'
    )
);
SQL
)"
  [[ "$non_empty" == "f" ]] || fail "La base de répétition n’est pas vide. Utilisez une base vierge ou --clean-target."
fi

printf '4. Restauration transactionnelle pg_restore...\n'
pg_restore \
  --no-owner \
  --no-acl \
  --exit-on-error \
  --single-transaction \
  --dbname="$target_url" \
  "$plain_dump"

printf '5. Invalidation des sessions et vérifications héritées dans la copie locale...\n'
invalidated_auth_rows="$(psql --no-psqlrc --no-password --set=ON_ERROR_STOP=1 --tuples-only --no-align "$target_url" <<'SQL'
with removed_sessions as (
  delete from neon_auth.session returning 1
), removed_verifications as (
  delete from neon_auth.verification returning 1
)
select (select count(*) from removed_sessions)::text || '|' ||
       (select count(*) from removed_verifications)::text;
SQL
)"
printf 'Lignes invalidées dans la répétition locale : sessions=%s vérifications=%s\n' \
  "${invalidated_auth_rows%%|*}" "${invalidated_auth_rows#*|}"

printf '6. Contrôles post-restauration...\n'
post_check="$(psql --no-psqlrc --no-password --set=ON_ERROR_STOP=1 --tuples-only --no-align "$target_url" <<'SQL'
select concat(
  to_regclass('app.users') is not null,
  '|',
  to_regclass('public.profiles') is not null,
  '|',
  to_regclass('public.user_state') is not null,
  '|',
  to_regclass('analytics.daily_metrics') is not null,
  '|',
  to_regclass('neon_auth."user"') is not null,
  '|',
  to_regclass('neon_auth.account') is not null,
  '|',
  to_regclass('neon_auth.session') is not null,
  '|',
  to_regclass('neon_auth.verification') is not null,
  '|',
  to_regclass('neon_auth.organization') is not null,
  '|',
  to_regclass('neon_auth.member') is not null,
  '|',
  to_regclass('neon_auth.invitation') is not null,
  '|',
  exists (select 1 from pg_extension where extname = 'pgcrypto'),
  '|',
  not exists (
    select 1
    from pg_trigger tg
    join pg_class c on c.oid = tg.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where not tg.tgisinternal
      and n.nspname in ('public', 'analytics')
      and tg.tgenabled = 'D'
  )
);
SQL
)"
[[ "$post_check" == "t|t|t|t|t|t|t|t|t|t|t|t|t" ]] || fail "Contrôle post-restauration en échec (${post_check})."

printf 'Restauration de répétition terminée et vérifiée (%s).\n' "$post_check"
