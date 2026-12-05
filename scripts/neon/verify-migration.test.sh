#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
verifier="$repo_root/scripts/neon/verify-migration.sh"
temp_dir="$(mktemp -d)"
trap 'rm -rf "$temp_dir"' EXIT
mkdir -p "$temp_dir/bin"

cat > "$temp_dir/bin/psql" <<'MOCK_PSQL'
#!/usr/bin/env bash
set -euo pipefail

for argument in "$@"; do
  if [[ "$argument" == --command=* ]]; then
    printf '1\n'
    exit 0
  fi
done

query="$(cat)"
for expected in \
  "friend_collection_snapshots" \
  "collection_state" \
  "tcg_sealed_transactions" \
  "exchange_gives" \
  "tcg_sealed_allocations" \
  "exchange_give_index" \
  "tcg_price_history_refresh_targets" \
  "tcg_price_history_refresh_targets_due_idx" \
  "tcg_price_history_refresh_targets_seen_idx" \
  "tcg_sealed_transactions_user_exchange_gives_idx" \
  "tcg_sealed_allocations_exchange_give_idx" \
  "tcg_sealed_transactions_exchange_gives_shape_check" \
  "column_default" \
  "default_expression" \
  "'''{}''::jsonb" \
  "now()"; do
  [[ "$query" == *"$expected"* ]] || {
    printf 'Expected schema contract missing from verifier query: %s\n' "$expected" >&2
    exit 90
  }
done

case "${MOCK_PSQL_MISSING:-}" in
  tables)                 printf 'f|t|t|t|t|t|t|t|t|t|t|t|t\n' ;;
  indexes)                printf 't|f|t|t|t|t|t|t|t|t|t|t|t\n' ;;
  constraints)            printf 't|t|f|t|t|t|t|t|t|t|t|t|t\n' ;;
  columns)                printf 't|t|t|f|t|t|t|t|t|t|t|t|t\n' ;;
  defaults_missing|defaults_incorrect) printf 't|t|t|t|f|t|t|t|t|t|t|t|t\n' ;;
  migration_constraints)  printf 't|t|t|t|t|f|t|t|t|t|t|t|t\n' ;;
  *)                      printf 't|t|t|t|t|t|t|t|t|t|t|t|t\n' ;;
esac
MOCK_PSQL
chmod +x "$temp_dir/bin/psql"

run_verifier() {
  local missing="${1:-}"
  PATH="$temp_dir/bin:$PATH" \
    MOCK_PSQL_MISSING="$missing" \
    SUPABASE_DB_URL='postgresql://source.invalid/test' \
    NEON_DATABASE_URL='postgresql://target.invalid/test' \
    bash "$verifier"
}

if ! output="$(run_verifier 2>&1)"; then
  printf 'Expected a complete mocked schema to pass:\n%s\n' "$output" >&2
  exit 1
fi
[[ "$output" == *"Vérification réussie."* ]] || {
  printf 'Expected success message in verifier output.\n' >&2
  exit 1
}

for missing in tables indexes constraints columns defaults_missing defaults_incorrect migration_constraints; do
  if output="$(run_verifier "$missing" 2>&1)"; then
    printf 'Expected the verifier to fail when %s are missing.\n' "$missing" >&2
    exit 1
  fi
  [[ "$output" == *"La vérification a détecté un écart."* ]] || {
    printf 'Expected schema mismatch failure for %s:\n%s\n' "$missing" "$output" >&2
    exit 1
  }
done

printf 'Tests du vérificateur de migration réussis (schéma complet et sept écarts simulés).\n'
