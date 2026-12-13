-- Explicit, table-scoped grants for the shared Lunidex PostgreSQL runtime:
-- Better Auth, application Route Handlers, and HTTP crons use one pg.Pool and
-- therefore one DATABASE_URL role. This file only applies ACLs; it never
-- creates a role, writes a password, changes table data, or installs a timer.
--
-- Pre-create lunidex_ovh_runtime securely as LOGIN NOINHERIT NOSUPERUSER
-- NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS, with no role
-- memberships and no owned database/schema/object. Deliver its password only
-- through the OVH secret store. Do not reuse the migration/backup owner.
--
-- Run against the reviewed target database as its owner or migration admin:
--   psql --no-psqlrc --set=ON_ERROR_STOP=1 \
--     --set=confirm_lunidex_runtime_grants=yes \
--     --dbname="$ADMIN_DATABASE_URL" \
--     --file=docs/deployment/postgres-auth-runtime-grants.sql
--
-- This does not revoke PUBLIC CONNECT on the database; the DBA must preserve
-- separate operator/backup access. It removes PUBLIC TEMP and CREATE, so grant
-- those explicitly to a reviewed operator role if needed. It also revokes
-- PUBLIC access to app data,
-- query-statistics views, the listed application functions, and all listed
-- SECURITY DEFINER functions. Grant monitoring access separately to a reviewed
-- operator role if needed.

BEGIN;

SELECT set_config(
  'lunidex.confirm_runtime_grants',
  :'confirm_lunidex_runtime_grants',
  true
);

DO $validate_runtime_role$
DECLARE
  runtime_role pg_roles%ROWTYPE;
  required_schema text;
  required_relation text;
  required_function text;
BEGIN
  IF current_setting('lunidex.confirm_runtime_grants', true) IS DISTINCT FROM 'yes' THEN
    RAISE EXCEPTION 'Refusing runtime grants without the explicit psql confirmation variable.';
  END IF;

  IF current_user = 'lunidex_ovh_runtime' THEN
    RAISE EXCEPTION 'Apply grants as the database owner or migration admin, not as the runtime role.';
  END IF;

  SELECT * INTO runtime_role
  FROM pg_roles
  WHERE rolname = 'lunidex_ovh_runtime';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pre-create the dedicated lunidex_ovh_runtime role before applying grants.';
  END IF;

  IF NOT runtime_role.rolcanlogin
    OR runtime_role.rolinherit
    OR runtime_role.rolsuper
    OR runtime_role.rolcreaterole
    OR runtime_role.rolcreatedb
    OR runtime_role.rolreplication
    OR runtime_role.rolbypassrls THEN
    RAISE EXCEPTION 'Runtime role attributes are unsafe; expected LOGIN NOINHERIT and no elevated flags.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_auth_members
    WHERE member = runtime_role.oid OR roleid = runtime_role.oid
  ) THEN
    RAISE EXCEPTION 'Runtime role must not have role memberships or members.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_database
    WHERE datname = current_database() AND datdba = runtime_role.oid
  ) OR EXISTS (
    SELECT 1 FROM pg_namespace
    WHERE nspname IN ('app', 'public', 'analytics', 'neon_auth')
      AND nspowner = runtime_role.oid
  ) OR EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('app', 'public', 'analytics', 'neon_auth')
      AND c.relowner = runtime_role.oid
  ) OR EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('app', 'public', 'analytics', 'neon_auth')
      AND p.proowner = runtime_role.oid
  ) THEN
    RAISE EXCEPTION 'Runtime role must not own the database, schemas, tables, sequences, views, or functions.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_type
    WHERE typowner = runtime_role.oid
      AND typnamespace IN (
        SELECT oid FROM pg_namespace
        WHERE nspname IN ('app', 'public', 'analytics', 'neon_auth')
      )
  ) OR EXISTS (
    SELECT 1 FROM pg_extension WHERE extowner = runtime_role.oid
  ) THEN
    RAISE EXCEPTION 'Runtime role must not own application types or extensions.';
  END IF;

  FOREACH required_schema IN ARRAY ARRAY['app', 'public', 'analytics', 'neon_auth'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = required_schema) THEN
      RAISE EXCEPTION 'Required application schema % is missing.', required_schema;
    END IF;
  END LOOP;

  FOREACH required_relation IN ARRAY ARRAY[
    'app.users',
    'public.profiles', 'public.api_idempotency', 'public.api_keys',
    'public.api_quota_buckets', 'public.api_usage_daily', 'public.battle_rooms',
    'public.friend_collection_snapshots', 'public.friend_deck_snapshots',
    'public.friend_directory', 'public.friendships', 'public.public_profiles',
    'public.quiz_attempts', 'public.quiz_scores', 'public.tcg_collection_shares',
    'public.tcg_price_alerts', 'public.tcg_price_history',
    'public.tcg_price_history_qualified', 'public.tcg_price_history_refresh_targets',
    'public.tcg_sealed_aliases', 'public.tcg_sealed_allocations', 'public.tcg_sealed_audit',
    'public.tcg_sealed_portfolio_daily', 'public.tcg_sealed_price_snapshots',
    'public.tcg_sealed_products', 'public.tcg_sealed_settings', 'public.tcg_sealed_sync_runs',
    'public.tcg_sealed_transactions', 'public.tcg_sealed_user_revisions',
    'public.user_push_subscriptions', 'public.user_state',
    'analytics.daily_metrics', 'analytics.weekly_funnel',
    'neon_auth."user"', 'neon_auth.account', 'neon_auth.session',
    'neon_auth.verification', 'neon_auth.organization', 'neon_auth.member',
    'neon_auth.invitation',
    'public.tcg_price_history_qualified_id_seq', 'public.tcg_sealed_audit_id_seq'
  ] LOOP
    IF to_regclass(required_relation) IS NULL THEN
      RAISE EXCEPTION 'Required runtime relation % is missing.', required_relation;
    END IF;
  END LOOP;

  FOREACH required_function IN ARRAY ARRAY[
    'analytics.increment_daily_metric(text,text,text)',
    'public.require_active_account()',
    'public.sync_friend_directory()',
    'public.sync_friend_snapshots()',
    'public.sync_public_profile_from_user_state()',
    'public.caught_by_generation(jsonb)',
    'public.distinct_tcg_owned_count(jsonb)',
    'public.physical_tcg_collection_state_count(jsonb)',
    'public.physical_tcg_owned_count(jsonb)'
  ] LOOP
    IF to_regprocedure(required_function) IS NULL THEN
      RAISE EXCEPTION 'Required runtime function % is missing.', required_function;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'analytics.increment_daily_metric(text,text,text)'::regprocedure
      AND prosecdef
      AND proconfig @> ARRAY['search_path=pg_catalog, analytics']
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.require_active_account()'::regprocedure
      AND prosecdef
      AND proconfig @> ARRAY['search_path=pg_catalog, public, app']
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.sync_friend_directory()'::regprocedure
      AND prosecdef
      AND proconfig @> ARRAY['search_path=pg_catalog, public']
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.sync_friend_snapshots()'::regprocedure
      AND prosecdef
      AND proconfig @> ARRAY['search_path=pg_catalog, public']
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.sync_public_profile_from_user_state()'::regprocedure
      AND prosecdef
      AND proconfig @> ARRAY['search_path=pg_catalog, public']
  ) THEN
    RAISE EXCEPTION 'Runtime SECURITY DEFINER functions must retain their reviewed fixed search_path.';
  END IF;

  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), runtime_role.rolname);
END
$validate_runtime_role$;

-- A runtime process does not need schema creation or temporary tables.
REVOKE CREATE ON SCHEMA app, public, analytics, neon_auth FROM PUBLIC;

DO $revoke_public_temp$
BEGIN
  EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
END
$revoke_public_temp$;

-- Remove default PUBLIC data/function access on the exact runtime relations.
REVOKE ALL ON TABLE
  app.users, public.profiles,
  public.api_idempotency, public.api_keys, public.api_quota_buckets, public.api_usage_daily,
  public.battle_rooms, public.friend_collection_snapshots, public.friend_deck_snapshots,
  public.friend_directory, public.friendships, public.public_profiles, public.quiz_attempts,
  public.quiz_scores, public.tcg_collection_shares, public.tcg_price_alerts, public.tcg_price_history,
  public.tcg_price_history_qualified, public.tcg_price_history_refresh_targets,
  public.tcg_sealed_aliases, public.tcg_sealed_allocations, public.tcg_sealed_audit,
  public.tcg_sealed_portfolio_daily, public.tcg_sealed_price_snapshots, public.tcg_sealed_products,
  public.tcg_sealed_settings, public.tcg_sealed_sync_runs, public.tcg_sealed_transactions,
  public.tcg_sealed_user_revisions, public.user_push_subscriptions, public.user_state,
  analytics.daily_metrics, analytics.weekly_funnel,
  neon_auth."user", neon_auth.account, neon_auth.session, neon_auth.verification,
  neon_auth.organization, neon_auth.member, neon_auth.invitation
FROM PUBLIC;

REVOKE ALL ON SEQUENCE
  public.tcg_price_history_qualified_id_seq, public.tcg_sealed_audit_id_seq
FROM PUBLIC;

REVOKE EXECUTE ON FUNCTION
  analytics.increment_daily_metric(text,text,text),
  public.require_active_account(),
  public.sync_friend_directory(),
  public.sync_friend_snapshots(),
  public.sync_public_profile_from_user_state(),
  public.caught_by_generation(jsonb),
  public.distinct_tcg_owned_count(jsonb),
  public.physical_tcg_collection_state_count(jsonb),
  public.physical_tcg_owned_count(jsonb)
FROM PUBLIC;

DO $revoke_public_statistics$
BEGIN
  IF to_regclass('public.pg_stat_statements') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.pg_stat_statements FROM PUBLIC';
  END IF;
  IF to_regclass('public.pg_stat_statements_info') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.pg_stat_statements_info FROM PUBLIC';
  END IF;
END
$revoke_public_statistics$;

GRANT USAGE ON SCHEMA app, public, analytics, neon_auth TO lunidex_ovh_runtime;

GRANT SELECT ON TABLE
  app.users, public.profiles,
  public.api_idempotency, public.api_keys, public.api_quota_buckets, public.api_usage_daily,
  public.battle_rooms, public.friend_collection_snapshots, public.friend_deck_snapshots,
  public.friend_directory, public.friendships, public.public_profiles, public.quiz_attempts,
  public.quiz_scores, public.tcg_collection_shares, public.tcg_price_alerts, public.tcg_price_history,
  public.tcg_price_history_qualified, public.tcg_price_history_refresh_targets,
  public.tcg_sealed_aliases, public.tcg_sealed_allocations, public.tcg_sealed_audit,
  public.tcg_sealed_portfolio_daily, public.tcg_sealed_price_snapshots, public.tcg_sealed_products,
  public.tcg_sealed_settings, public.tcg_sealed_sync_runs, public.tcg_sealed_transactions,
  public.tcg_sealed_user_revisions, public.user_push_subscriptions, public.user_state,
  analytics.daily_metrics, analytics.weekly_funnel,
  neon_auth."user", neon_auth.account, neon_auth.session, neon_auth.verification,
  neon_auth.organization, neon_auth.member, neon_auth.invitation
TO lunidex_ovh_runtime;

GRANT INSERT, UPDATE, DELETE ON TABLE
  app.users, public.profiles,
  public.api_idempotency, public.api_keys, public.api_quota_buckets, public.api_usage_daily,
  public.battle_rooms, public.friendships, public.quiz_attempts, public.quiz_scores,
  public.tcg_collection_shares, public.tcg_price_alerts, public.tcg_price_history_qualified,
  public.tcg_price_history_refresh_targets, public.tcg_sealed_aliases,
  public.tcg_sealed_portfolio_daily, public.tcg_sealed_settings,
  public.tcg_sealed_transactions, public.tcg_sealed_user_revisions,
  public.user_push_subscriptions, public.user_state,
  neon_auth."user", neon_auth.account, neon_auth.session, neon_auth.verification,
  neon_auth.organization, neon_auth.member, neon_auth.invitation
TO lunidex_ovh_runtime;

GRANT INSERT, DELETE ON TABLE
  public.tcg_sealed_allocations, public.tcg_sealed_audit
TO lunidex_ovh_runtime;

GRANT INSERT ON TABLE public.tcg_sealed_price_snapshots TO lunidex_ovh_runtime;

GRANT INSERT, UPDATE ON TABLE
  public.tcg_sealed_products, public.tcg_sealed_sync_runs
TO lunidex_ovh_runtime;

GRANT DELETE ON TABLE
  analytics.daily_metrics,
  public.friend_collection_snapshots, public.friend_deck_snapshots, public.friend_directory,
  public.tcg_price_history
TO lunidex_ovh_runtime;

GRANT USAGE ON SEQUENCE
  public.tcg_price_history_qualified_id_seq, public.tcg_sealed_audit_id_seq
TO lunidex_ovh_runtime;

GRANT EXECUTE ON FUNCTION
  analytics.increment_daily_metric(text,text,text),
  public.caught_by_generation(jsonb),
  public.distinct_tcg_owned_count(jsonb),
  public.physical_tcg_collection_state_count(jsonb),
  public.physical_tcg_owned_count(jsonb)
TO lunidex_ovh_runtime;

COMMIT;
