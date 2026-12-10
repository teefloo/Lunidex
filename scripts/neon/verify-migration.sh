#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf 'Erreur: %s\n' "$1" >&2
  exit 1
}

command -v psql >/dev/null 2>&1 || fail "psql est requis (client PostgreSQL)."

source_url="${SUPABASE_DB_URL-}"
target_url="${NEON_DATABASE_URL-}"
[[ -n "$source_url" ]] || fail "Définissez SUPABASE_DB_URL dans l'environnement local."
[[ -n "$target_url" ]] || fail "Définissez NEON_DATABASE_URL dans l'environnement local."

count_rows() {
  local database_url="$1"
  local table_name="$2"
  psql --no-psqlrc --no-password --set=ON_ERROR_STOP=1 \
    --tuples-only --no-align \
    --command="select count(*) from ${table_name}" \
    "$database_url" | tr -d '[:space:]'
}

table_pairs=(
  "auth.users|app.users"
  "public.profiles|public.profiles"
  "public.user_state|public.user_state"
  "public.quiz_scores|public.quiz_scores"
  "public.battle_rooms|public.battle_rooms"
  "public.tcg_price_history|public.tcg_price_history"
  "public.tcg_price_alerts|public.tcg_price_alerts"
  "public.user_push_subscriptions|public.user_push_subscriptions"
  "public.friend_directory|public.friend_directory"
  "public.friendships|public.friendships"
  "public.friend_collection_snapshots|public.friend_collection_snapshots"
  "public.friend_deck_snapshots|public.friend_deck_snapshots"
  "analytics.daily_metrics|analytics.daily_metrics"
)

failed=0
printf 'Comparaison des volumes:\n'
for pair in "${table_pairs[@]}"; do
  source_table="${pair%%|*}"
  target_table="${pair#*|}"
  source_count="$(count_rows "$source_url" "$source_table")"
  target_count="$(count_rows "$target_url" "$target_table")"
  if [[ "$source_count" == "$target_count" ]]; then
    printf '  OK %-38s %s\n' "$source_table -> $target_table" "$source_count"
  else
    printf '  ECART %-35s source=%s cible=%s\n' "$source_table -> $target_table" "$source_count" "$target_count"
    failed=1
  fi
done

object_check="$(
  psql --no-psqlrc --no-password --set=ON_ERROR_STOP=1 \
    --tuples-only --no-align "$target_url" <<'SQL'
with required_tables(schema_name, table_name) as (
  values
    ('app', 'users'),
    ('public', 'profiles'),
    ('public', 'user_state'),
    ('public', 'quiz_scores'),
    ('public', 'battle_rooms'),
    ('public', 'tcg_price_history'),
    ('public', 'tcg_price_alerts'),
    ('public', 'user_push_subscriptions'),
    ('public', 'friend_directory'),
    ('public', 'friendships'),
    ('public', 'friend_collection_snapshots'),
    ('public', 'friend_deck_snapshots'),
    ('public', 'tcg_price_history_refresh_targets'),
    ('analytics', 'daily_metrics')
),
required_indexes(index_name) as (
  values
    ('profiles_public_handle_unique'),
    ('profiles_handle_lookup'),
    ('quiz_scores_date_score_idx'),
    ('quiz_attempts_user_daily_unique'),
    ('idx_battle_rooms_player1'),
    ('idx_battle_rooms_player2'),
    ('idx_battle_rooms_created_at'),
    ('idx_price_history_card_id'),
    ('quiz_attempts_status_started_at_idx'),
    ('tcg_price_history_recorded_at_idx'),
    ('tcg_price_history_refresh_targets_due_idx'),
    ('tcg_price_history_refresh_targets_seen_idx'),
    ('tcg_price_alerts_user_id_idx'),
    ('tcg_sealed_transactions_user_exchange_gives_idx'),
    ('tcg_sealed_allocations_exchange_give_idx'),
    ('user_push_subscriptions_user_endpoint_unique'),
    ('friend_directory_handle_unique'),
    ('friendships_pair_unique'),
    ('friendships_requester_status'),
    ('friendships_addressee_status')
),
required_constraints(constraint_schema, table_name, constraint_name) as (
  values
    ('public', 'quiz_scores', 'quiz_scores_mode_allowed'),
    ('public', 'quiz_scores', 'quiz_scores_challenge_allowed'),
    ('public', 'tcg_sealed_transactions', 'tcg_sealed_transactions_exchange_gives_shape_check'),
    ('public', 'tcg_sealed_allocations', 'tcg_sealed_allocations_exchange_give_index_check'),
    ('public', 'tcg_price_history_refresh_targets', 'tcg_price_history_refresh_targets_pkey'),
    ('public', 'tcg_price_history_refresh_targets', 'tcg_price_history_refresh_targets_card_id_check'),
    ('public', 'tcg_price_history_refresh_targets', 'tcg_price_history_refresh_targets_card_language_check')
),
required_schema_columns(schema_name, table_name, column_name, data_type, is_nullable) as (
  values
    ('public', 'friend_collection_snapshots', 'collection_state', 'jsonb', 'NO'),
    ('public', 'tcg_sealed_transactions', 'exchange_gives', 'jsonb', 'YES'),
    ('public', 'tcg_sealed_allocations', 'exchange_give_index', 'smallint', 'YES'),
    ('public', 'tcg_price_history_refresh_targets', 'card_id', 'text', 'NO'),
    ('public', 'tcg_price_history_refresh_targets', 'card_language', 'text', 'NO'),
    ('public', 'tcg_price_history_refresh_targets', 'last_seen_at', 'timestamp with time zone', 'NO'),
    ('public', 'tcg_price_history_refresh_targets', 'last_checked_at', 'timestamp with time zone', 'YES')
),
required_schema_defaults(schema_name, table_name, column_name, default_expression) as (
  values
    ('public', 'friend_collection_snapshots', 'collection_state', '''{}''::jsonb'),
    ('public', 'tcg_price_history_refresh_targets', 'last_seen_at', 'now()')
),
required_validated_constraints(schema_name, table_name, constraint_name, constraint_type) as (
  values
    ('public', 'tcg_sealed_transactions', 'tcg_sealed_transactions_exchange_gives_shape_check', 'c'),
    ('public', 'tcg_sealed_allocations', 'tcg_sealed_allocations_exchange_give_index_check', 'c'),
    ('public', 'tcg_price_history_refresh_targets', 'tcg_price_history_refresh_targets_pkey', 'p'),
    ('public', 'tcg_price_history_refresh_targets', 'tcg_price_history_refresh_targets_card_id_check', 'c'),
    ('public', 'tcg_price_history_refresh_targets', 'tcg_price_history_refresh_targets_card_language_check', 'c')
),
required_cascade_fks(constraint_schema, table_name, constraint_name) as (
  values
    ('public', 'battle_rooms', 'battle_rooms_player1_id_fkey'),
    ('public', 'battle_rooms', 'battle_rooms_player2_id_fkey')
),
required_functions(schema_name, function_name) as (
  values
    ('analytics', 'increment_daily_metric'),
    ('public', 'set_updated_at'),
    ('public', 'caught_by_generation'),
    ('public', 'distinct_tcg_owned_count'),
    ('public', 'tcg_collection_cards_v3'),
    ('public', 'physical_tcg_collection_state_count'),
    ('public', 'physical_tcg_owned_count'),
    ('public', 'require_active_account'),
    ('public', 'sync_public_profile_from_user_state'),
    ('public', 'enforce_friendship_transition'),
    ('public', 'sync_friend_directory'),
    ('public', 'sync_friend_snapshots')
)
select concat(
  (select count(*) from required_tables r
   where exists (
     select 1 from information_schema.tables t
     where t.table_schema = r.schema_name and t.table_name = r.table_name
   )) = (select count(*) from required_tables),
  '|',
  (select count(*) from required_indexes r
   where exists (
     select 1 from pg_indexes i
     where i.schemaname = 'public' and i.indexname = r.index_name
   )) = (select count(*) from required_indexes),
  '|',
  (select count(*) from required_constraints r
   where exists (
     select 1 from information_schema.table_constraints c
     where c.constraint_schema = r.constraint_schema
       and c.table_name = r.table_name
       and c.constraint_name = r.constraint_name
   )) = (select count(*) from required_constraints),
  '|',
  (select count(*) from required_schema_columns r
   where exists (
     select 1 from information_schema.columns c
     where c.table_schema = r.schema_name
       and c.table_name = r.table_name
       and c.column_name = r.column_name
       and c.data_type = r.data_type
       and c.is_nullable = r.is_nullable
   )) = (select count(*) from required_schema_columns),
  '|',
  (select count(*) from required_schema_defaults r
   where exists (
     select 1 from information_schema.columns c
     where c.table_schema = r.schema_name
       and c.table_name = r.table_name
       and c.column_name = r.column_name
       and trim(c.column_default) = r.default_expression
   )) = (select count(*) from required_schema_defaults),
  '|',
  (select count(*) from required_validated_constraints r
   where exists (
     select 1
     from pg_constraint c
     join pg_class t on t.oid = c.conrelid
     join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = r.schema_name
       and t.relname = r.table_name
       and c.conname = r.constraint_name
       and c.contype = r.constraint_type
       and c.convalidated
   )) = (select count(*) from required_validated_constraints),
  '|',
  (select count(*) from required_cascade_fks r
   where exists (
     select 1
     from information_schema.table_constraints c
     join information_schema.referential_constraints rc
       on rc.constraint_schema = c.constraint_schema
      and rc.constraint_name = c.constraint_name
     where c.constraint_schema = r.constraint_schema
       and c.table_name = r.table_name
       and c.constraint_name = r.constraint_name
       and rc.delete_rule = 'CASCADE'
   )) = (select count(*) from required_cascade_fks),
  '|',
  (select count(*) from information_schema.table_constraints
   where constraint_type = 'FOREIGN KEY'
     and table_schema in ('app', 'public')
     and table_name in (
       'users', 'profiles', 'user_state', 'quiz_scores', 'battle_rooms',
       'tcg_price_alerts', 'user_push_subscriptions', 'friend_directory',
       'friendships', 'friend_collection_snapshots', 'friend_deck_snapshots'
     )) >= 12,
  '|',
  (select count(*) from information_schema.triggers
   where trigger_schema in ('public', 'analytics')) >= 11,
  '|',
  (select count(*) from required_functions r
   where exists (
     select 1
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = r.schema_name and p.proname = r.function_name
   )) = (select count(*) from required_functions),
  '|',
  (select count(*) from information_schema.views
   where (table_schema, table_name) in (
     ('public', 'public_profiles'),
     ('analytics', 'weekly_funnel')
   )) = 2,
  '|',
  exists (select 1 from pg_extension where extname = 'pgcrypto'),
  '|',
  (select count(*) from pg_class c
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'tcg_price_history_id_seq') = 1
);
SQL
)"

IFS='|' read -r tables indexes constraints columns defaults migration_constraints cascades foreign_keys triggers functions views extension sequence <<< "$object_check"
printf 'Vérification des objets Neon: tables=%s index=%s contraintes=%s colonnes=%s defaults=%s contraintes_migrations=%s cascades=%s FK=%s triggers=%s fonctions=%s vues=%s pgcrypto=%s séquence=%s\n' \
  "$tables" "$indexes" "$constraints" "$columns" "$defaults" "$migration_constraints" "$cascades" "$foreign_keys" "$triggers" "$functions" "$views" "$extension" "$sequence"

for result in "$tables" "$indexes" "$constraints" "$columns" "$defaults" "$migration_constraints" "$cascades" "$foreign_keys" "$triggers" "$functions" "$views" "$extension" "$sequence"; do
  [[ "$result" == "t" ]] || failed=1
done

if [[ "$failed" -ne 0 ]]; then
  fail "La vérification a détecté un écart. Ne basculez pas le trafic."
fi

printf 'Vérification réussie. Gardez Supabase disponible jusqu''à la validation fonctionnelle et au canary.\n'
