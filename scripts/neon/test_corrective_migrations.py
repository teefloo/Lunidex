#!/usr/bin/env python3
"""Exercise the 0011-0013 reconciliation migrations against synthetic Postgres states."""

from __future__ import annotations

import atexit
import json
import hashlib
import os
import re
import uuid
import subprocess
import sys
import time
from pathlib import Path
from time import perf_counter

import diagnose_schema_contracts as diagnostic

ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS = (
    ROOT / "neon/migrations/0011_repair_tcg_collection_state_projection.sql",
    ROOT / "neon/migrations/0012_repair_tcg_price_history_refresh_targets.sql",
    ROOT / "neon/migrations/0013_restore_qualified_price_and_share_tables.sql",
)
RUN_ID = uuid.uuid4().hex[:12]
TEST_DATABASE_PREFIX = f"lunidex_reconcile_{RUN_ID}_"
DATABASES = (
    (f"{TEST_DATABASE_PREFIX}fresh", "fresh"),
    (f"{TEST_DATABASE_PREFIX}incomplete", "incomplete"),
    (f"{TEST_DATABASE_PREFIX}compliant", "compliant"),
)
INCOMPATIBLE_DATABASE = f"{TEST_DATABASE_PREFIX}incompatible"
LOCK_DATABASE = f"{TEST_DATABASE_PREFIX}locks"
ATOMIC_DATABASE = f"{TEST_DATABASE_PREFIX}atomic"
BENCHMARK_DATABASE = f"{TEST_DATABASE_PREFIX}benchmark"
CONTRACT_REFERENCE_DATABASE = f"{TEST_DATABASE_PREFIX}0013_reference"
TEST_DATABASES = {
    *(name for name, _ in DATABASES),
    INCOMPATIBLE_DATABASE,
    LOCK_DATABASE,
    ATOMIC_DATABASE,
    BENCHMARK_DATABASE,
    CONTRACT_REFERENCE_DATABASE,
}
CREATED_TEST_DATABASES: set[str] = set()

BASE_SCHEMA = r"""
CREATE TABLE public.friend_collection_snapshots (
  user_id uuid PRIMARY KEY,
  card_ids text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.friend_deck_snapshots (
  user_id uuid PRIMARY KEY,
  decks jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE TABLE public.user_state (
  user_id uuid PRIMARY KEY,
  data jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE SCHEMA app;
CREATE TABLE app.users (id uuid PRIMARY KEY);

CREATE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;
CREATE TRIGGER friend_collection_snapshot_set_updated_at
BEFORE UPDATE ON public.friend_collection_snapshots
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE FUNCTION public.sync_public_profile_from_user_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$ BEGIN RETURN NEW; END; $$;

-- Synthetic sentinel for already-conformant 0007 exchange objects.
CREATE TABLE public.tcg_sealed_transactions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  kind text NOT NULL,
  exchange_gives jsonb
);
ALTER TABLE public.tcg_sealed_transactions
  ADD CONSTRAINT tcg_sealed_transactions_exchange_gives_shape_check
  CHECK (
    exchange_gives IS NULL
    OR (
      kind = 'exchange'
      AND CASE
        WHEN jsonb_typeof(exchange_gives) = 'array'
          THEN jsonb_array_length(exchange_gives) BETWEEN 1 AND 100
        ELSE false
      END
    )
  );
CREATE INDEX tcg_sealed_transactions_user_exchange_gives_idx
  ON public.tcg_sealed_transactions USING gin (exchange_gives jsonb_path_ops);
INSERT INTO public.tcg_sealed_transactions (id, user_id, kind, exchange_gives)
VALUES (
  '00000000-0000-0000-0000-000000000007',
  '00000000-0000-0000-0000-000000000008',
  'exchange',
  '[{"synthetic":"fixture"}]'::jsonb
);
"""

FRESH_ROWS = r"""
INSERT INTO public.friend_collection_snapshots (user_id, card_ids, updated_at)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  ARRAY['set-base-card-01', 'set-base-card-02']::text[],
  '2026-01-01T00:00:00Z'
);
"""

INCOMPLETE_SCHEMA = r"""
ALTER TABLE public.friend_collection_snapshots
  ADD COLUMN collection_state jsonb;
INSERT INTO public.friend_collection_snapshots (user_id, card_ids, collection_state, updated_at)
VALUES (
  '00000000-0000-0000-0000-000000000002',
  ARRAY['set-partial-card-01', 'set-partial-card-02']::text[],
  '{}'::jsonb,
  '2026-01-01T00:00:00Z'
);

-- The relation and its data exist, but the 0009 key/check/index contracts do not.
CREATE TABLE public.tcg_price_history_refresh_targets (
  card_id text NOT NULL,
  card_language text NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  last_checked_at timestamptz
);
INSERT INTO public.tcg_price_history_refresh_targets
  (card_id, card_language, last_seen_at, last_checked_at)
VALUES ('set-partial-card-01', 'fr', '2026-01-01T00:00:00Z', NULL);
"""

COMPLIANT_ROW = r"""
INSERT INTO public.friend_collection_snapshots (user_id, card_ids, collection_state, updated_at)
VALUES (
  '00000000-0000-0000-0000-000000000003',
  ARRAY['set-preserved-card-01']::text[],
  jsonb_build_object(
    'modelVersion', 3,
    'browseLanguage', 'fr',
    'collections', jsonb_build_array(jsonb_build_object('id', 'synthetic')),
    'collectionCards', jsonb_build_array('set-preserved-card-01|001|normal|2'),
    'activeCollections', jsonb_build_array('synthetic'),
    'legacyOwnedCards', jsonb_build_array('set-preserved-card-01')
  ),
  '2026-01-01T00:00:00Z'
);
"""

EXCHANGE_SENTINEL_SELECT = r"""
SELECT json_build_object(
  'column_type', (
    SELECT data_type FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'tcg_sealed_transactions'
      AND column_name = 'exchange_gives'
  ),
  'column_nullable', (
    SELECT is_nullable FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'tcg_sealed_transactions'
      AND column_name = 'exchange_gives'
  ),
  'constraint', (
    SELECT pg_get_constraintdef(oid, true)
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.tcg_sealed_transactions'::regclass
      AND conname = 'tcg_sealed_transactions_exchange_gives_shape_check'
  ),
  'index', (
    SELECT pg_get_indexdef(indexrelid)
    FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_class ix ON ix.oid = i.indexrelid
    WHERE i.indrelid = 'public.tcg_sealed_transactions'::regclass
      AND ix.relname = 'tcg_sealed_transactions_user_exchange_gives_idx'
  )
)::text
"""

HELPER_FUNCTIONS_SELECT = r"""
SELECT json_build_object(
  'sync_friend_snapshots', (
    SELECT p.prosrc FROM pg_catalog.pg_proc p
    WHERE p.oid = to_regprocedure('public.sync_friend_snapshots()')
  ),
  'normalizer', (
    SELECT p.prosrc FROM pg_catalog.pg_proc p
    WHERE p.oid = to_regprocedure('public.tcg_collection_cards_v3(jsonb)')
  ),
  'state_count', (
    SELECT p.prosrc FROM pg_catalog.pg_proc p
    WHERE p.oid = to_regprocedure('public.physical_tcg_collection_state_count(jsonb)')
  ),
  'owned_count', (
    SELECT p.prosrc FROM pg_catalog.pg_proc p
    WHERE p.oid = to_regprocedure('public.physical_tcg_owned_count(jsonb)')
  )
)::text
"""


def database_environment() -> dict[str, str]:
    if os.environ.get("LUNIDEX_EPHEMERAL_POSTGRES") != "true":
        raise RuntimeError("refusing database tests without the ephemeral PostgreSQL flag")
    host = os.environ.get("PGHOST", "")
    local_tcp = host in {"localhost", "127.0.0.1"}
    local_socket = False
    if not local_tcp:
        socket_path = Path(host)
        try:
            resolved_socket_path = socket_path.resolve(strict=True)
        except OSError:
            resolved_socket_path = None
        if resolved_socket_path is not None and socket_path.is_absolute() and resolved_socket_path.name == "socket":
            socket_parent = resolved_socket_path.parent
            local_socket = (
                socket_parent.parent in {Path("/private/tmp"), Path("/tmp")}
                and socket_parent.name.startswith("lunidex_")
            )
    if (not local_tcp and not local_socket) or os.environ.get("PGPORT") != "5432":
        raise RuntimeError("refusing database tests outside the local PostgreSQL service")
    if os.environ.get("PGUSER") != "postgres" or (local_tcp and not os.environ.get("PGPASSWORD")):
        raise RuntimeError("ephemeral PostgreSQL test credentials are missing")
    if any(os.environ.get(key) for key in (
        "DATABASE_URL", "NEON_DATABASE_URL", "SUPABASE_DB_URL", "PGSERVICE", "PGSERVICEFILE", "PGHOSTADDR"
    )):
        raise RuntimeError("refusing database tests when external connection settings are present")
    environment = {
        "PATH": os.environ.get("PATH", ""),
        "HOME": os.environ.get("HOME", "/tmp"),
        "PGHOST": host,
        "PGPORT": "5432",
        "PGUSER": "postgres",
        "PGAPPNAME": "lunidex-migration-fixture",
        "PGCONNECT_TIMEOUT": "5",
    }
    if os.environ.get("PGPASSWORD"):
        environment["PGPASSWORD"] = os.environ["PGPASSWORD"]
    return environment


def run(command: list[str], *, sql: str | None = None, file: Path | None = None) -> str:
    result = subprocess.run(
        command,
        input=sql,
        text=True,
        capture_output=True,
        check=False,
        timeout=40,
        env=database_environment(),
    )
    if result.returncode != 0:
        # Do not echo environment values or database connection information.
        raise RuntimeError(
            f"synthetic PostgreSQL command failed: exit={result.returncode}; "
            f"command={Path(command[0]).name}"
        )
    return result.stdout.strip()


def psql_command(database: str, *, file: Path | None = None) -> list[str]:
    command = ["psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "--dbname", database]
    if file is not None:
        command.extend(["--file", str(file)])
    return command


def psql(database: str, *, sql: str | None = None, file: Path | None = None) -> str:
    return run(psql_command(database, file=file), sql=sql)


def migration_function_definition(migration: Path, function_name: str) -> str:
    source = migration.read_text()
    match = re.search(
        rf"create or replace function public\.{function_name}\(.*?\)\s*returns\s+\w+.*?\bas\s+\$\$.*?\$\$;",
        source,
        re.IGNORECASE | re.DOTALL,
    )
    if match is None:
        raise AssertionError(f"missing baseline function definition: {function_name}")
    return match.group(0)


def initialize_base_schema(
    database: str,
    *,
    sync_function_migration: Path = ROOT / "neon/migrations/0004_tcg_collection_variants.sql",
) -> None:
    psql(database, sql=BASE_SCHEMA)
    psql(database, sql=migration_function_definition(
        ROOT / "neon/migrations/0001_lunidex_app.sql",
        "distinct_tcg_owned_count",
    ))
    psql(database, sql=migration_function_definition(
        sync_function_migration,
        "sync_friend_snapshots",
    ))
    psql(database, sql=r"""
      CREATE TRIGGER sync_friend_snapshots_on_user_state
      AFTER INSERT OR UPDATE OF data OR DELETE ON public.user_state
      FOR EACH ROW EXECUTE FUNCTION public.sync_friend_snapshots();
    """)


def expect_migration_failure(database: str, migration: Path) -> None:
    result = subprocess.run(
        psql_command(database, file=migration),
        text=True,
        capture_output=True,
        check=False,
        timeout=40,
        env=database_environment(),
    )
    if result.returncode == 0:
        raise AssertionError(f"expected migration guard to reject {migration.name}")


def scalar(database: str, sql: str) -> str:
    return psql(database, sql=sql)


def relation_lock_holder(database: str, relation: str) -> subprocess.Popen[str]:
    allowed_relations = {
        "public.friend_collection_snapshots",
        "public.user_state",
        "public.tcg_price_history_refresh_targets",
    }
    if relation not in allowed_relations:
        raise AssertionError("unexpected synthetic relation for lock test")
    holder = subprocess.Popen(
        psql_command(database),
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        text=True,
        env=database_environment(),
    )
    assert holder.stdin is not None
    lock_mode = "ROW EXCLUSIVE" if relation == "public.user_state" else "ACCESS SHARE"
    pg_lock_mode = "RowExclusiveLock" if relation == "public.user_state" else "AccessShareLock"
    holder.stdin.write(f"BEGIN; LOCK TABLE {relation} IN {lock_mode} MODE;\n")
    holder.stdin.flush()
    for _ in range(50):
        if holder.poll() is not None:
            raise AssertionError("synthetic lock-holder session exited unexpectedly")
        acquired = scalar(database, f"""
          SELECT count(*)
          FROM pg_catalog.pg_locks
          WHERE locktype = 'relation'
            AND relation = '{relation}'::regclass
            AND mode = '{pg_lock_mode}'
            AND granted
            AND pid <> pg_backend_pid()
        """)
        if acquired != "0":
            return holder
        time.sleep(0.1)
    holder.terminate()
    holder.wait(timeout=5)
    raise AssertionError("synthetic relation lock was not observed")


def stop_lock_holder(holder: subprocess.Popen[str]) -> None:
    if holder.poll() is None:
        if holder.stdin is not None:
            holder.stdin.write("ROLLBACK;\\q\n")
            holder.stdin.flush()
            holder.stdin.close()
        try:
            holder.wait(timeout=5)
        except subprocess.TimeoutExpired:
            holder.terminate()
            holder.wait(timeout=5)


def snapshot_0011_state(database: str) -> str:
    return scalar(database, r"""
      SELECT json_build_object(
        'column_exists', EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'friend_collection_snapshots'
            AND column_name = 'collection_state'
        ),
        'collection_count_function_exists',
          to_regprocedure('public.physical_tcg_collection_state_count(jsonb)') IS NOT NULL,
        'collection_count_argument_names', (
          SELECT p.proargnames FROM pg_catalog.pg_proc p
          WHERE p.oid = to_regprocedure('public.physical_tcg_collection_state_count(jsonb)')
        ),
        'owned_count_function_exists',
          to_regprocedure('public.physical_tcg_owned_count(jsonb)') IS NOT NULL,
        'normalizer_function_exists',
          to_regprocedure('public.tcg_collection_cards_v3(jsonb)') IS NOT NULL,
        'sync_friend_snapshots_source', (
          SELECT p.prosrc FROM pg_catalog.pg_proc p
          WHERE p.oid = to_regprocedure('public.sync_friend_snapshots()')
        ),
        'sync_friend_snapshots_metadata', (
          SELECT json_build_object(
            'return_type', p.prorettype::regtype::text,
            'language', l.lanname,
            'volatility', p.provolatile,
            'security_definer', p.prosecdef,
            'settings', p.proconfig
          )
          FROM pg_catalog.pg_proc p
          JOIN pg_catalog.pg_language l ON l.oid = p.prolang
          WHERE p.oid = to_regprocedure('public.sync_friend_snapshots()')
        ),
        'distinct_tcg_owned_count_source', (
          SELECT p.prosrc FROM pg_catalog.pg_proc p
          WHERE p.oid = to_regprocedure('public.distinct_tcg_owned_count(jsonb)')
        ),
        'distinct_tcg_owned_count_argument_names', (
          SELECT p.proargnames FROM pg_catalog.pg_proc p
          WHERE p.oid = to_regprocedure('public.distinct_tcg_owned_count(jsonb)')
        ),
        'sync_friend_snapshots_trigger', (
          SELECT json_build_object(
            'enabled', t.tgenabled,
            'events', t.tgtype,
            'updated_columns', t.tgattr::text,
            'function', t.tgfoid::regprocedure::text,
            'condition', t.tgqual IS NOT NULL
          )
          FROM pg_catalog.pg_trigger t
          WHERE t.tgrelid = to_regclass('public.user_state')
            AND t.tgname = 'sync_friend_snapshots_on_user_state'
        ),
        'rows', coalesce((
          SELECT json_agg(json_build_object(
            'user_id', user_id::text, 'card_ids', card_ids, 'updated_at', updated_at
          )
            ORDER BY user_id)
          FROM public.friend_collection_snapshots
        ), '[]'::json)
      )::text
    """)


def snapshot_0012_state(database: str) -> str:
    return scalar(database, r"""
      SELECT json_build_object(
        'columns', (
          SELECT json_agg(json_build_object(
            'name', column_name, 'type', data_type,
            'nullable', is_nullable, 'default', column_default
          ) ORDER BY ordinal_position)
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'tcg_price_history_refresh_targets'
        ),
        'rows', (
          SELECT json_agg(json_build_object(
            'card_id', card_id, 'card_language', card_language,
            'last_seen_at', last_seen_at, 'last_checked_at', last_checked_at
          ) ORDER BY card_id, card_language, last_seen_at)
          FROM public.tcg_price_history_refresh_targets
        ),
        'constraints', (
          SELECT json_agg(json_build_object('name', conname, 'definition', pg_get_constraintdef(oid, true))
            ORDER BY conname)
          FROM pg_catalog.pg_constraint
          WHERE conrelid = 'public.tcg_price_history_refresh_targets'::regclass
        ),
        'indexes', (
          SELECT json_agg(pg_get_indexdef(indexrelid) ORDER BY indexrelid::regclass::text)
          FROM pg_catalog.pg_index
          WHERE indrelid = 'public.tcg_price_history_refresh_targets'::regclass
        ),
        'relation_security_and_hooks', (
          SELECT json_build_object(
            'kind', c.relkind::text,
            'persistence', c.relpersistence::text,
            'row_security', c.relrowsecurity,
            'force_row_security', c.relforcerowsecurity,
            'partition', c.relispartition,
            'triggers', (
              SELECT json_agg(json_build_object('name', t.tgname, 'enabled', t.tgenabled)
                ORDER BY t.tgname)
              FROM pg_catalog.pg_trigger t
              WHERE t.tgrelid = c.oid AND NOT t.tgisinternal
            ),
            'policies', (
              SELECT json_agg(p.polname ORDER BY p.polname)
              FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid
            ),
            'rules', (
              SELECT json_agg(r.rulename ORDER BY r.rulename)
              FROM pg_catalog.pg_rewrite r
              WHERE r.ev_class = c.oid AND r.rulename <> '_RETURN'
            ),
            'inheritance', EXISTS (
              SELECT 1 FROM pg_catalog.pg_inherits i
              WHERE i.inhrelid = c.oid OR i.inhparent = c.oid
            )
          )
          FROM pg_catalog.pg_class c
          WHERE c.oid = to_regclass('public.tcg_price_history_refresh_targets')
        )
      )::text
    """)


def snapshot_0013_table(database: str, table_name: str) -> str | None:
    if table_name not in {"tcg_price_history_qualified", "tcg_collection_shares"}:
        raise AssertionError("unexpected 0013 test relation")
    relation = f"public.{table_name}"
    if scalar(database, f"SELECT to_regclass('{relation}') IS NOT NULL") != "t":
        return None
    return scalar(database, f"""
      SELECT jsonb_build_object(
        'columns', (
          SELECT jsonb_agg(jsonb_build_object(
            'ordinal', a.attnum,
            'name', a.attname,
            'type', format_type(a.atttypid, a.atttypmod),
            'not_null', a.attnotnull,
            'default', pg_get_expr(d.adbin, d.adrelid),
            'generated', nullif(a.attgenerated, ' '),
            'identity', nullif(a.attidentity, ' ')
          ) ORDER BY a.attnum)
          FROM pg_catalog.pg_attribute a
          LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
          WHERE a.attrelid = '{relation}'::regclass AND a.attnum > 0 AND NOT a.attisdropped
        ),
        'constraints', (
          SELECT jsonb_agg(jsonb_build_object(
            'name', c.conname, 'type', c.contype::text,
            'validated', c.convalidated, 'deferrable', c.condeferrable,
            'deferred', c.condeferred, 'definition', pg_get_constraintdef(c.oid, true)
          ) ORDER BY c.conname)
          FROM pg_catalog.pg_constraint c WHERE c.conrelid = '{relation}'::regclass
        ),
        'indexes', (
          SELECT jsonb_agg(jsonb_build_object(
            'name', ix.relname, 'definition', pg_get_indexdef(i.indexrelid),
            'valid', i.indisvalid, 'ready', i.indisready, 'live', i.indislive
          ) ORDER BY ix.relname)
          FROM pg_catalog.pg_index i
          JOIN pg_catalog.pg_class ix ON ix.oid = i.indexrelid
          WHERE i.indrelid = '{relation}'::regclass
        ),
        'comment', obj_description('{relation}'::regclass, 'pg_class'),
        'rows', (SELECT jsonb_agg(to_jsonb(row_data)) FROM {relation} AS row_data)
      )::text
    """)


def assert_0011_helpers_match_0004_source() -> None:
    migration_0004 = (ROOT / "neon/migrations/0004_tcg_collection_variants.sql").read_text()
    migration_0011 = MIGRATIONS[0].read_text()
    for name in (
        "tcg_collection_cards_v3",
        "physical_tcg_collection_state_count",
        "physical_tcg_owned_count",
    ):
        source = re.search(
            rf"create or replace function public\.{name}\(.*?\)\s+returns\s+\w+.*?\bas\s+\$\$(.*?)\$\$;",
            migration_0004,
            re.IGNORECASE | re.DOTALL,
        )
        draft = re.search(
            rf"'signature', 'public\.{name}\(jsonb\)'.*?'body', \$body\$(.*?)\$body\$",
            migration_0011,
            re.DOTALL,
        )
        if source is None or draft is None or source.group(1).strip() != draft.group(1).strip():
            raise AssertionError(f"0011 helper source no longer matches migration 0004: {name}")
    for migration, name, expected_hash in (
        (ROOT / "neon/migrations/0001_lunidex_app.sql", "sync_friend_snapshots", "47f5e2c5ee953315f0ab5ce5e5542164"),
        (ROOT / "neon/migrations/0004_tcg_collection_variants.sql", "sync_friend_snapshots", "2ed35a52e91e6f0b0cdbcbeac4f07bb7"),
        (ROOT / "neon/migrations/0001_lunidex_app.sql", "distinct_tcg_owned_count", "20cffbbdac5cb955314aa2098ebb6a30"),
    ):
        definition = migration_function_definition(migration, name)
        body = re.search(r"\bas\s+\$\$(.*?)\$\$;", definition, re.IGNORECASE | re.DOTALL)
        if body is None or hashlib.md5(body.group(1).strip().encode()).hexdigest() != expected_hash:
            raise AssertionError(f"baseline function contract fingerprint mismatch: {name}")
    current_sync_source = migration_function_definition(
        ROOT / "neon/migrations/0004_tcg_collection_variants.sql",
        "sync_friend_snapshots",
    )
    current_sync_body = re.search(
        r"\bas\s+\$\$(.*?)\$\$;", current_sync_source, re.IGNORECASE | re.DOTALL
    )
    migration_0011_sync_body = re.search(
        r"as \$sync_body\$(.*?)\$sync_body\$;",
        MIGRATIONS[0].read_text(),
        re.IGNORECASE | re.DOTALL,
    )
    if (
        current_sync_body is None
        or migration_0011_sync_body is None
        or current_sync_body.group(1).strip() != migration_0011_sync_body.group(1).strip()
    ):
        raise AssertionError("0011 sync trigger replacement no longer matches migration 0004")
    if "'signature', 'public.physical_tcg_collection_state_count(jsonb)',\n      'argument_name', 'p_state',\n      'return_type', 'integer',\n      'language', 'sql'" not in migration_0011:
        raise AssertionError("0011 collection-state count is not defined as the 0004 SQL helper")
    if "actual_argument_names is distinct from array[spec.argument_name]::text[]" not in migration_0011:
        raise AssertionError("0011 does not validate helper argument names")
    print("PASS migration 0011 helpers and trigger match their 0001/0004 baselines")


def assert_0013_matches_source_migrations() -> None:
    reference = CONTRACT_REFERENCE_DATABASE
    target = ATOMIC_DATABASE
    recreate_database(reference)
    initialize_base_schema(reference)
    psql(reference, file=ROOT / "neon/migrations/0008_tcg_qualified_price_history.sql")
    psql(reference, file=ROOT / "neon/migrations/0010_tcg_custom_collection_shares.sql")
    psql(reference, file=MIGRATIONS[2])

    recreate_database(target)
    initialize_base_schema(target)
    psql(target, file=MIGRATIONS[2])
    for table_name in ("tcg_price_history_qualified", "tcg_collection_shares"):
        if snapshot_0013_table(reference, table_name) != snapshot_0013_table(target, table_name):
            raise AssertionError(f"0013 contract differs from its original migration: {table_name}")

    psql(reference, sql="INSERT INTO app.users (id) VALUES ('00000000-0000-0000-0000-000000000051')")
    psql(reference, sql=r"""
      INSERT INTO public.tcg_price_history_qualified (
        card_id, set_id, card_language, cardmarket_product_id, variant,
        source, metric, currency, value, source_observed_at
      ) VALUES (
        'set-synthetic-card-051', 'set-synthetic-051', 'en', 51, 'normal',
        'tcgdex-cardmarket', 'trend', 'EUR', 1.2345, '2026-01-05T00:00:00Z'
      );
      INSERT INTO public.tcg_collection_shares (
        user_id, collection_id, token_hash, show_quantities, show_prices
      ) VALUES (
        '00000000-0000-0000-0000-000000000051',
        '00000000-0000-0000-0000-000000000052', repeat('a', 64), true, false
      );
    """)
    before = {
        table_name: snapshot_0013_table(reference, table_name)
        for table_name in ("tcg_price_history_qualified", "tcg_collection_shares")
    }
    psql(reference, file=MIGRATIONS[2])
    psql(reference, file=MIGRATIONS[2])
    after = {
        table_name: snapshot_0013_table(reference, table_name)
        for table_name in ("tcg_price_history_qualified", "tcg_collection_shares")
    }
    if before != after:
        raise AssertionError("0013 changed existing compatible price/share table data or metadata")
    print("PASS 0013 matches original 0008/0010 and preserves compatible synthetic rows on rerun")


def assert_0013_does_not_backfill_legacy_data() -> None:
    database = CONTRACT_REFERENCE_DATABASE
    recreate_database(database)
    initialize_base_schema(database)
    psql(database, file=MIGRATIONS[0])
    psql(database, sql=r"""
      CREATE TABLE public.tcg_price_history (card_id text, recorded_at timestamptz);
      INSERT INTO public.tcg_price_history (card_id, recorded_at)
      VALUES ('set-unqualified-legacy-051', '2026-01-05T00:00:00Z');
      INSERT INTO app.users (id) VALUES ('00000000-0000-0000-0000-000000000053');
      INSERT INTO public.user_state (user_id, data)
      VALUES (
        '00000000-0000-0000-0000-000000000053',
        jsonb_build_object('tcgCollections', jsonb_build_array(
          jsonb_build_object('id', '00000000-0000-0000-0000-000000000054', 'name', 'synthetic')
        ))
      );
    """)
    psql(database, file=MIGRATIONS[2])
    counts = json.loads(psql(database, sql=r"""
      SELECT json_build_object(
        'legacy_price_rows', (SELECT count(*) FROM public.tcg_price_history),
        'qualified_price_rows', (SELECT count(*) FROM public.tcg_price_history_qualified),
        'share_rows', (SELECT count(*) FROM public.tcg_collection_shares)
      )::text
    """))
    if counts != {"legacy_price_rows": 1, "qualified_price_rows": 0, "share_rows": 0}:
        raise AssertionError("0013 synthesized qualified history or share links from legacy data")
    print("PASS 0013 creates no qualified prices or share links from legacy rows/state")


def assert_0013_incompatible_tables_fail_closed() -> None:
    database = INCOMPATIBLE_DATABASE
    recreate_database(database)
    initialize_base_schema(database)
    psql(database, sql=r"""
      CREATE TABLE public.tcg_price_history_qualified (card_id text, unexpected text NOT NULL);
      INSERT INTO public.tcg_price_history_qualified VALUES ('synthetic-sentinel', 'preserve-me');
    """)
    before = snapshot_0013_table(database, "tcg_price_history_qualified")
    expect_migration_failure(database, MIGRATIONS[2])
    after = snapshot_0013_table(database, "tcg_price_history_qualified")
    if before != after or snapshot_0013_table(database, "tcg_collection_shares") is not None:
        raise AssertionError("0013 changed an incompatible qualified-price relation or created shares after failure")

    recreate_database(database)
    initialize_base_schema(database)
    psql(database, file=ROOT / "neon/migrations/0010_tcg_custom_collection_shares.sql")
    psql(database, sql="INSERT INTO app.users (id) VALUES ('00000000-0000-0000-0000-000000000055')")
    psql(database, sql=r"""
      ALTER TABLE public.tcg_collection_shares DROP CONSTRAINT tcg_collection_shares_token_hash_check;
      INSERT INTO public.tcg_collection_shares (user_id, collection_id, token_hash)
      VALUES (
        '00000000-0000-0000-0000-000000000055',
        '00000000-0000-0000-0000-000000000056', 'invalid-synthetic-hash'
      );
    """)
    before = snapshot_0013_table(database, "tcg_collection_shares")
    expect_migration_failure(database, MIGRATIONS[2])
    after = snapshot_0013_table(database, "tcg_collection_shares")
    if before != after or snapshot_0013_table(database, "tcg_price_history_qualified") is not None:
        raise AssertionError("0013 changed an incompatible share table or created price history after failure")

    recreate_database(database)
    initialize_base_schema(database)
    psql(database, file=ROOT / "neon/migrations/0008_tcg_qualified_price_history.sql")
    psql(database, sql=r"""
      INSERT INTO public.tcg_price_history_qualified (
        id, card_id, set_id, card_language, cardmarket_product_id,
        variant, source, metric, currency, value, source_observed_at
      ) VALUES (
        500, 'set-sequence-sentinel', 'set-sequence-sentinel', 'en', 500,
        'normal', 'tcgdex-cardmarket', 'trend', 'EUR', 1,
        '2026-01-05T00:00:00Z'
      );
    """)
    before = snapshot_0013_table(database, "tcg_price_history_qualified")
    expect_migration_failure(database, MIGRATIONS[2])
    after = snapshot_0013_table(database, "tcg_price_history_qualified")
    if before != after or snapshot_0013_table(database, "tcg_collection_shares") is not None:
        raise AssertionError("0013 accepted a sequence behind explicit existing IDs or partially created shares")
    print("PASS 0013 rejects incompatible tables, invalid share data, and stale sequences without partial creation")


def assert_0011_trigger_contract_fails_closed() -> None:
    database = INCOMPATIBLE_DATABASE
    cases = (
        (
            "disabled trigger",
            "ALTER TABLE public.user_state DISABLE TRIGGER sync_friend_snapshots_on_user_state;",
        ),
        (
            "missing trigger",
            "DROP TRIGGER sync_friend_snapshots_on_user_state ON public.user_state;",
        ),
        (
            "all-column UPDATE trigger",
            r"""
              DROP TRIGGER sync_friend_snapshots_on_user_state ON public.user_state;
              CREATE TRIGGER sync_friend_snapshots_on_user_state
              AFTER INSERT OR UPDATE OR DELETE ON public.user_state
              FOR EACH ROW EXECUTE FUNCTION public.sync_friend_snapshots();
            """,
        ),
        (
            "duplicate snapshot trigger",
            r"""
              CREATE TRIGGER synthetic_duplicate_snapshot_sync
              AFTER INSERT ON public.user_state
              FOR EACH ROW EXECUTE FUNCTION public.sync_friend_snapshots();
            """,
        ),
    )
    for label, setup in cases:
        recreate_database(database)
        initialize_base_schema(database)
        psql(database, sql=setup)
        before = snapshot_0011_state(database)
        expect_migration_failure(database, MIGRATIONS[0])
        after = snapshot_0011_state(database)
        if before != after:
            raise AssertionError(f"0011 changed schema or data after detecting a {label}")
    print("PASS 0011 rejects missing, disabled, incorrectly scoped, and duplicate snapshot-sync triggers")


def assert_0012_relation_features_fail_closed() -> None:
    database = INCOMPATIBLE_DATABASE
    relation = r"""
      CREATE TABLE public.tcg_price_history_refresh_targets (
        card_id text NOT NULL,
        card_language text NOT NULL,
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        last_checked_at timestamptz
      );
    """
    cases = (
        ("RLS", "ALTER TABLE public.tcg_price_history_refresh_targets ENABLE ROW LEVEL SECURITY;"),
        ("policy", "CREATE POLICY synthetic_refresh_target_policy ON public.tcg_price_history_refresh_targets USING (true);"),
        (
            "trigger",
            r"""
              CREATE FUNCTION public.synthetic_refresh_target_hook()
              RETURNS trigger LANGUAGE plpgsql
              AS $$ BEGIN RETURN NEW; END; $$;
              CREATE TRIGGER synthetic_refresh_target_hook
              BEFORE INSERT ON public.tcg_price_history_refresh_targets
              FOR EACH ROW EXECUTE FUNCTION public.synthetic_refresh_target_hook();
            """,
        ),
    )
    for label, feature in cases:
        recreate_database(database)
        initialize_base_schema(database)
        psql(database, sql=relation + feature)
        before = snapshot_0012_state(database)
        expect_migration_failure(database, MIGRATIONS[1])
        after = snapshot_0012_state(database)
        if before != after:
            raise AssertionError(f"0012 changed schema or data after detecting refresh-target {label}")
    print("PASS 0012 rejects RLS, policies, and user triggers on refresh targets")


def recreate_database(database: str) -> None:
    if database not in TEST_DATABASES or not re.fullmatch(
        r"lunidex_reconcile_[0-9a-f]{12}_[a-z0-9_]+", database
    ):
        raise RuntimeError("refusing to recreate a database outside the synthetic test allowlist")
    if database in CREATED_TEST_DATABASES:
        run(["dropdb", database])
    elif scalar("postgres", f"SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '{database}')") == "t":
        raise RuntimeError("refusing to overwrite an existing database with a synthetic test name")
    run(["createdb", "--template=template0", database])
    CREATED_TEST_DATABASES.add(database)


def assert_test_database_names_unused() -> None:
    database_names = ", ".join(f"'{name}'" for name in sorted(TEST_DATABASES))
    collisions = scalar(
        "postgres",
        f"SELECT datname FROM pg_database WHERE datname IN ({database_names}) ORDER BY datname",
    )
    if collisions:
        raise RuntimeError(
            "refusing migration tests because a generated synthetic database name already exists; "
            "rerun to generate a fresh run identifier"
        )


def cleanup_created_test_databases() -> None:
    for database in sorted(CREATED_TEST_DATABASES):
        run(["dropdb", database])
    CREATED_TEST_DATABASES.clear()


def apply_migrations(database: str) -> list[float]:
    durations: list[float] = []
    for migration in MIGRATIONS:
        started = perf_counter()
        psql(database, file=migration)
        durations.append(perf_counter() - started)
    return durations


def parse_json_output(database: str, sql: str) -> dict[str, object]:
    return json.loads(psql(database, sql=sql))


def assert_contracts(database: str, state: str) -> None:
    contract_0003 = parse_json_output(database, diagnostic.CONTRACT_0003_SELECT)
    for name in diagnostic.CONTRACT_0003_FLAG_ALLOWLIST:
        if contract_0003.get(name) is not True:
            raise AssertionError(f"{state}: migration 0003 contract failed: {name}")

    contract_0009 = parse_json_output(database, diagnostic.CONTRACT_0009_SELECT)
    for name in diagnostic.CONTRACT_0009_FLAG_ALLOWLIST:
        if contract_0009.get(name) is not True:
            raise AssertionError(f"{state}: migration 0009 contract failed: {name}")

    contract_0013 = parse_json_output(database, diagnostic.CONTRACT_0013_SELECT)
    for name in diagnostic.CONTRACT_0013_FLAG_ALLOWLIST:
        if contract_0013.get(name) is not True:
            raise AssertionError(f"{state}: migration 0013 contract failed: {name}")


def assert_quantity_and_variant_semantics(database: str, state: str) -> None:
    actual = parse_json_output(database, r"""
      SELECT json_build_object(
        'normalizer', public.tcg_collection_cards_v3(jsonb_build_array(
          'set-synthetic-001|001',
          'set-synthetic-001|002|holo|3',
          'invalid-synthetic-token'
        )) = jsonb_build_array(
          'set-synthetic-001|001|unspecified|1',
          'set-synthetic-001|002|holo|3',
          'invalid-synthetic-token'
        ),
        'state_count', public.physical_tcg_collection_state_count(jsonb_build_object(
          'legacyOwnedCards', jsonb_build_array('set-synthetic-legacy-001'),
          'collectionCards', jsonb_build_array(
            'set-synthetic-001|001',
            'set-synthetic-001|002|holo|3',
            'set-synthetic-001|003|reverse|2',
            'set-synthetic-001|004|promo|0',
            'invalid-synthetic-token'
          )
        )) = 7,
        'new_model_count', public.physical_tcg_owned_count(jsonb_build_object(
          'tcgCollectionModelVersion', '3',
          'tcgLegacyOwnedCards', jsonb_build_array('set-synthetic-legacy-001'),
          'tcgCollectionCards', jsonb_build_array(
            'set-synthetic-001|001',
            'set-synthetic-001|002|holo|3',
            'set-synthetic-001|003|reverse|2',
            'set-synthetic-001|004|promo|0',
            'invalid-synthetic-token'
          )
        )) = 7,
        'v1_distinct_count', public.physical_tcg_owned_count(jsonb_build_object(
          'tcgCollectionModelVersion', '1',
          'tcgOwnedCards', jsonb_build_array(
            'set-synthetic-v1-001', 'SET-SYNTHETIC-V1-001', 'set-synthetic-v1-002'
          )
        )) = 2
      )::text
    """)
    if not all(actual.values()):
        raise AssertionError(f"{state}: 0004 synthetic quantity/variant behavior changed")


def assert_preserved_rows(database: str, state: str) -> None:
    rows = json.loads(psql(database, sql=r"""
      SELECT coalesce(json_agg(json_build_object(
        'user_id', user_id::text,
        'card_ids', card_ids,
        'collection_state', collection_state,
        'updated_at_advanced', updated_at > '2026-01-01T00:00:00Z'::timestamptz
      ) ORDER BY user_id), '[]'::json)::text
      FROM public.friend_collection_snapshots
    """))
    if state in {"fresh", "incomplete"}:
        expected_prefix = "set-base-card" if state == "fresh" else "set-partial-card"
        if len(rows) != 1:
            raise AssertionError(f"{state}: expected one synthetic snapshot row")
        projection = rows[0]["collection_state"]
        if projection.get("modelVersion") != 3:
            raise AssertionError(f"{state}: missing modelVersion 3 legacy projection")
        if projection.get("legacyOwnedCards") != rows[0]["card_ids"]:
            raise AssertionError(f"{state}: legacy card IDs were not preserved")
        if not all(card_id.startswith(expected_prefix) for card_id in rows[0]["card_ids"]):
            raise AssertionError(f"{state}: unexpected synthetic fixture contents")
        if rows[0]["updated_at_advanced"] is not True:
            raise AssertionError(f"{state}: the collection backfill did not fire the existing updated_at trigger")
    else:
        projection = rows[0]["collection_state"]
        if rows[0]["updated_at_advanced"] is not False:
            raise AssertionError("compliant: a non-empty projection unexpectedly fired the backfill trigger")
        if projection.get("browseLanguage") != "fr" or projection.get("legacyOwnedCards") != ["set-preserved-card-01"]:
            raise AssertionError("compliant: a non-empty projection was overwritten")
        if projection.get("collectionCards") != ["set-preserved-card-01|001|normal|2"]:
            raise AssertionError("compliant: existing quantity/variant token was changed")

    if state == "incomplete":
        target = json.loads(psql(database, sql=r"""
          SELECT json_build_object(
            'count', count(*),
            'card_id', min(card_id),
            'language', min(card_language),
            'last_seen_epoch', extract(epoch from min(last_seen_at))::bigint,
            'last_checked_at_null', bool_and(last_checked_at IS NULL)
          )::text
          FROM public.tcg_price_history_refresh_targets
        """))
        if target != {
            "count": 1,
            "card_id": "set-partial-card-01",
            "language": "fr",
            "last_seen_epoch": 1767225600,
            "last_checked_at_null": True,
        }:
            raise AssertionError("incomplete: existing synthetic target data changed")


def assert_incompatible_schemas_fail_closed() -> None:
    database = INCOMPATIBLE_DATABASE
    recreate_database(database)
    initialize_base_schema(database)

    psql(database, sql=r"""
      ALTER TABLE public.friend_collection_snapshots
        ADD COLUMN collection_state text;
      INSERT INTO public.friend_collection_snapshots (user_id, card_ids, collection_state)
      VALUES (
        '00000000-0000-0000-0000-000000000004',
        ARRAY['set-guard-card-01']::text[],
        'synthetic-state'
      );
    """)
    before_collection = psql(database, sql=r"""
      SELECT json_build_object(
        'type', (
          SELECT data_type FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'friend_collection_snapshots'
            AND column_name = 'collection_state'
        ),
        'value', min(collection_state)
      )::text
      FROM public.friend_collection_snapshots
    """)
    expect_migration_failure(database, MIGRATIONS[0])
    after_collection = psql(database, sql=r"""
      SELECT json_build_object(
        'type', (
          SELECT data_type FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'friend_collection_snapshots'
            AND column_name = 'collection_state'
        ),
        'value', min(collection_state)
      )::text
      FROM public.friend_collection_snapshots
    """)
    if before_collection != after_collection:
        raise AssertionError("0011 changed a populated incompatible collection_state column")

    recreate_database(database)
    initialize_base_schema(database)
    psql(database, sql=r"""
      ALTER TABLE public.friend_collection_snapshots
        ADD COLUMN collection_state jsonb NOT NULL DEFAULT '{"sentinel":true}'::jsonb;
      INSERT INTO public.friend_collection_snapshots (user_id, card_ids)
      VALUES (
        '00000000-0000-0000-0000-000000000005',
        ARRAY['set-guard-card-05']::text[]
      );
    """)
    before_projection_default = psql(database, sql=r"""
      SELECT json_build_object(
        'default', (
          SELECT column_default FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'friend_collection_snapshots'
            AND column_name = 'collection_state'
        ),
        'value', min(collection_state::text)
      )::text
      FROM public.friend_collection_snapshots
    """)
    expect_migration_failure(database, MIGRATIONS[0])
    after_projection_default = psql(database, sql=r"""
      SELECT json_build_object(
        'default', (
          SELECT column_default FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'friend_collection_snapshots'
            AND column_name = 'collection_state'
        ),
        'value', min(collection_state::text)
      )::text
      FROM public.friend_collection_snapshots
    """)
    if before_projection_default != after_projection_default:
        raise AssertionError("0011 overwrote an unexpected collection_state default")

    recreate_database(database)
    initialize_base_schema(database)
    psql(database, sql=r"""
      CREATE TABLE public.tcg_price_history_refresh_targets (
        card_id text,
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        last_checked_at timestamptz
      );
      INSERT INTO public.tcg_price_history_refresh_targets
        (card_id, last_seen_at)
      VALUES ('set-guard-card-02', '2026-01-03T00:00:00Z');
    """)
    before_targets = psql(database, sql=r"""
      SELECT json_build_object(
        'columns', (
          SELECT json_agg(column_name ORDER BY ordinal_position)
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'tcg_price_history_refresh_targets'
        ),
        'rows', count(*)
      )::text
      FROM public.tcg_price_history_refresh_targets
    """)
    expect_migration_failure(database, MIGRATIONS[1])
    after_targets = psql(database, sql=r"""
      SELECT json_build_object(
        'columns', (
          SELECT json_agg(column_name ORDER BY ordinal_position)
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'tcg_price_history_refresh_targets'
        ),
        'rows', count(*)
      )::text
      FROM public.tcg_price_history_refresh_targets
    """)
    if before_targets != after_targets:
        raise AssertionError("0012 changed a populated incomplete refresh-target table")

    recreate_database(database)
    initialize_base_schema(database)
    psql(database, sql=r"""
      CREATE TABLE public.tcg_price_history_refresh_targets (
        card_id text NOT NULL,
        card_language text NOT NULL,
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        last_checked_at timestamptz,
        PRIMARY KEY (card_id, card_language),
        CONSTRAINT tcg_price_history_refresh_targets_card_language_check
          CHECK (card_language <> '')
      );
      INSERT INTO public.tcg_price_history_refresh_targets
        (card_id, card_language)
      VALUES ('set-guard-card-03', 'fr');
    """)
    before_constraint = psql(database, sql=r"""
      SELECT pg_get_constraintdef(oid, true)
      FROM pg_catalog.pg_constraint
      WHERE conrelid = 'public.tcg_price_history_refresh_targets'::regclass
        AND conname = 'tcg_price_history_refresh_targets_card_language_check'
    """)
    expect_migration_failure(database, MIGRATIONS[1])
    after_constraint = psql(database, sql=r"""
      SELECT pg_get_constraintdef(oid, true)
      FROM pg_catalog.pg_constraint
      WHERE conrelid = 'public.tcg_price_history_refresh_targets'::regclass
        AND conname = 'tcg_price_history_refresh_targets_card_language_check'
    """)
    if before_constraint != after_constraint:
        raise AssertionError("0012 replaced an incompatible named check constraint")

    recreate_database(database)
    initialize_base_schema(database)
    psql(database, sql=r"""
      CREATE TABLE public.tcg_price_history_refresh_targets (
        card_id text NOT NULL DEFAULT 'fallback-card',
        card_language text NOT NULL,
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        last_checked_at timestamptz NOT NULL
      );
      INSERT INTO public.tcg_price_history_refresh_targets
        (card_id, card_language, last_seen_at, last_checked_at)
      VALUES ('set-guard-card-04', 'fr', '2026-01-04T00:00:00Z', '2026-01-04T00:00:00Z');
    """)
    before_metadata = psql(database, sql=r"""
      SELECT json_build_object(
        'columns', (
          SELECT json_agg(json_build_object('name', column_name, 'nullable', is_nullable, 'default', column_default)
            ORDER BY ordinal_position)
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'tcg_price_history_refresh_targets'
        ),
        'rows', count(*)
      )::text
      FROM public.tcg_price_history_refresh_targets
    """)
    expect_migration_failure(database, MIGRATIONS[1])
    after_metadata = psql(database, sql=r"""
      SELECT json_build_object(
        'columns', (
          SELECT json_agg(json_build_object('name', column_name, 'nullable', is_nullable, 'default', column_default)
            ORDER BY ordinal_position)
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'tcg_price_history_refresh_targets'
        ),
        'rows', count(*)
      )::text
      FROM public.tcg_price_history_refresh_targets
    """)
    if before_metadata != after_metadata:
        raise AssertionError("0012 changed incompatible defaults/nullability instead of failing")

    recreate_database(database)
    initialize_base_schema(database)
    psql(database, sql=r"""
      CREATE TABLE public.tcg_price_history_refresh_targets (
        card_id text NOT NULL,
        card_language text NOT NULL,
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        last_checked_at timestamptz
      );
      COMMENT ON TABLE public.tcg_price_history_refresh_targets IS 'preserve this synthetic comment';
    """)
    before_comment = psql(database, sql=r"""
      SELECT obj_description('public.tcg_price_history_refresh_targets'::regclass, 'pg_class')
    """)
    expect_migration_failure(database, MIGRATIONS[1])
    after_comment = psql(database, sql=r"""
      SELECT obj_description('public.tcg_price_history_refresh_targets'::regclass, 'pg_class')
    """)
    if before_comment != after_comment:
        raise AssertionError("0012 overwrote a pre-existing table comment")

    print("PASS fail-closed guards: incompatible columns, defaults, constraints, and comments were preserved")


def assert_existing_helper_mismatch_fails_closed() -> None:
    database = INCOMPATIBLE_DATABASE
    recreate_database(database)
    initialize_base_schema(database)
    psql(database, sql=r"""
      CREATE FUNCTION public.physical_tcg_collection_state_count(p_state jsonb)
      RETURNS integer
      LANGUAGE sql
      IMMUTABLE
      SET search_path = pg_catalog, public
      AS $$ SELECT 999::integer; $$;
    """)
    before = snapshot_0011_state(database)
    expect_migration_failure(database, MIGRATIONS[0])
    after = snapshot_0011_state(database)
    if before != after:
        raise AssertionError("0011 mutated schema or data after finding a non-0004 helper")

    recreate_database(database)
    initialize_base_schema(database)
    psql(database, sql=r"""
      CREATE FUNCTION public.physical_tcg_collection_state_count(p_other jsonb)
      RETURNS integer
      LANGUAGE sql
      IMMUTABLE
      SET search_path = pg_catalog, public
      AS $$ SELECT 999::integer; $$;
    """)
    before = snapshot_0011_state(database)
    expect_migration_failure(database, MIGRATIONS[0])
    after = snapshot_0011_state(database)
    if before != after:
        raise AssertionError("0011 changed a function with a non-contract argument name")

    recreate_database(database)
    initialize_base_schema(database)
    psql(database, sql=r"""
      CREATE OR REPLACE FUNCTION public.sync_friend_snapshots()
      RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, public
      AS $$ BEGIN
        -- tcg_collection_cards_v3 is mentioned here but never called.
        RETURN NEW;
      END; $$;
    """)
    noncanonical_trigger_hash = scalar(database, r"""
      SELECT md5(regexp_replace(p.prosrc,
        '^[[:space:]]+|[[:space:]]+$', '', 'g'))
      FROM pg_catalog.pg_proc p
      WHERE p.oid = to_regprocedure('public.sync_friend_snapshots()')
    """)
    if noncanonical_trigger_hash == "2ed35a52e91e6f0b0cdbcbeac4f07bb7":
        raise AssertionError("comment-only sync trigger fixture unexpectedly matches the 0004 fingerprint")
    before = snapshot_0011_state(database)
    expect_migration_failure(database, MIGRATIONS[0])
    after = snapshot_0011_state(database)
    if before != after:
        raise AssertionError("0011 mutated helpers/schema instead of rejecting a trigger without the 0004 call")

    recreate_database(database)
    initialize_base_schema(database)
    psql(database, sql=r"""
      CREATE OR REPLACE FUNCTION public.distinct_tcg_owned_count(p_cards jsonb)
      RETURNS integer
      LANGUAGE sql
      IMMUTABLE
      SET search_path = pg_catalog, public
      AS $$ SELECT 0::integer; $$;
    """)
    before = snapshot_0011_state(database)
    expect_migration_failure(database, MIGRATIONS[0])
    after = snapshot_0011_state(database)
    if before != after:
        raise AssertionError("0011 changed the non-conforming 0001 v1 fallback helper")

    recreate_database(database)
    initialize_base_schema(
        database,
        sync_function_migration=ROOT / "neon/migrations/0001_lunidex_app.sql",
    )
    psql(database, sql="ALTER FUNCTION public.sync_friend_snapshots() SECURITY INVOKER")
    before = snapshot_0011_state(database)
    expect_migration_failure(database, MIGRATIONS[0])
    after = snapshot_0011_state(database)
    if before != after:
        raise AssertionError("0011 changed the exact 0001 trigger with incompatible security metadata")

    recreate_database(database)
    initialize_base_schema(
        database,
        sync_function_migration=ROOT / "neon/migrations/0001_lunidex_app.sql",
    )
    psql(database, sql="ALTER FUNCTION public.sync_friend_snapshots() SET row_security = on")
    before = snapshot_0011_state(database)
    expect_migration_failure(database, MIGRATIONS[0])
    after = snapshot_0011_state(database)
    if before != after:
        raise AssertionError("0011 changed the exact 0001 trigger with an extra function setting")
    print("PASS 0011 rejects unknown helpers/triggers and incompatible trigger metadata without mutation")


def assert_known_legacy_sync_is_upgraded() -> None:
    database = INCOMPATIBLE_DATABASE
    recreate_database(database)
    initialize_base_schema(
        database,
        sync_function_migration=ROOT / "neon/migrations/0001_lunidex_app.sql",
    )
    observed_legacy_hash = scalar(database, r"""
      SELECT md5(p.prosrc)
      FROM pg_catalog.pg_proc p
      WHERE p.oid = to_regprocedure('public.sync_friend_snapshots()')
    """)
    normalized_legacy_hash = scalar(database, r"""
      SELECT md5(regexp_replace(p.prosrc,
        '^[[:space:]]+|[[:space:]]+$', '', 'g'))
      FROM pg_catalog.pg_proc p
      WHERE p.oid = to_regprocedure('public.sync_friend_snapshots()')
    """)
    if observed_legacy_hash != "6aa2e81f9e190f9e900436a750257b21":
        raise AssertionError("synthetic production legacy trigger does not match the read-only source fingerprint")
    if normalized_legacy_hash != "47f5e2c5ee953315f0ab5ce5e5542164":
        raise AssertionError("legacy 0001 trigger normalization changed unexpectedly")

    psql(database, sql=FRESH_ROWS)
    apply_migrations(database)
    upgraded_hash = scalar(database, r"""
      SELECT md5(regexp_replace(p.prosrc,
        '^[[:space:]]+|[[:space:]]+$', '', 'g'))
      FROM pg_catalog.pg_proc p
      WHERE p.oid = to_regprocedure('public.sync_friend_snapshots()')
    """)
    if upgraded_hash != "2ed35a52e91e6f0b0cdbcbeac4f07bb7":
        raise AssertionError("0011 did not upgrade the exact 0001 trigger to the 0004 projection")

    psql(database, sql=r"""
      INSERT INTO public.user_state (user_id, data)
      VALUES (
        '00000000-0000-0000-0000-000000000014',
        jsonb_build_object(
          'tcgCollectionModelVersion', '3',
          'tcgLegacyOwnedCards', jsonb_build_array('set-sync-legacy-01'),
          'tcgCollectionCards', jsonb_build_array('set-sync-card-01|001|holo|2'),
          'tcgDecks', jsonb_build_array(jsonb_build_object('id', 'synthetic-deck'))
        )
      );
      UPDATE public.user_state
      SET data = jsonb_set(
        data,
        '{tcgCollectionCards}',
        jsonb_build_array('set-sync-card-02|002|reverse|3')
      )
      WHERE user_id = '00000000-0000-0000-0000-000000000014';
    """)
    projection = json.loads(psql(database, sql=r"""
      SELECT json_build_object(
        'collection_state', collection_state,
        'decks', (
          SELECT decks FROM public.friend_deck_snapshots
          WHERE user_id = friend_collection_snapshots.user_id
        )
      )::text
      FROM public.friend_collection_snapshots
      WHERE user_id = '00000000-0000-0000-0000-000000000014'
    """))
    state = projection["collection_state"]
    if state.get("modelVersion") != 3:
        raise AssertionError("upgraded trigger did not preserve collection model version 3")
    if state.get("legacyOwnedCards") != ["set-sync-legacy-01"]:
        raise AssertionError("upgraded trigger did not preserve legacy owned cards")
    if state.get("collectionCards") != ["set-sync-card-02|002|reverse|3"]:
        raise AssertionError("upgraded trigger did not refresh the collection projection on update")
    if projection.get("decks") != [{"id": "synthetic-deck"}]:
        raise AssertionError("upgraded trigger did not preserve deck snapshot behavior")

    before_rerun = scalar(database, r"""
      SELECT md5(regexp_replace(p.prosrc,
        '^[[:space:]]+|[[:space:]]+$', '', 'g'))
      FROM pg_catalog.pg_proc p
      WHERE p.oid = to_regprocedure('public.sync_friend_snapshots()')
    """)
    apply_migrations(database)
    after_rerun = scalar(database, r"""
      SELECT md5(regexp_replace(p.prosrc,
        '^[[:space:]]+|[[:space:]]+$', '', 'g'))
      FROM pg_catalog.pg_proc p
      WHERE p.oid = to_regprocedure('public.sync_friend_snapshots()')
    """)
    if before_rerun != after_rerun or after_rerun != upgraded_hash:
        raise AssertionError("0011 changed the upgraded trigger on rerun")
    print("PASS 0011 upgrades exact 0001 trigger and refreshes synthetic future snapshots")


def assert_late_failure_rolls_back_atomically() -> None:
    database = ATOMIC_DATABASE
    recreate_database(database)
    initialize_base_schema(database)
    psql(database, sql=r"""
      INSERT INTO public.friend_collection_snapshots (user_id, card_ids, updated_at)
      VALUES (
        '00000000-0000-0000-0000-000000000011',
        ARRAY['set-atomic-card-01']::text[],
        '2026-01-01T00:00:00Z'
      );
      CREATE FUNCTION public.abort_snapshot_projection_update()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'synthetic late failure'; END; $$;
      CREATE TRIGGER zzz_abort_snapshot_projection_update
      BEFORE UPDATE ON public.friend_collection_snapshots
      FOR EACH ROW EXECUTE FUNCTION public.abort_snapshot_projection_update();
    """)
    before_0011 = snapshot_0011_state(database)
    expect_migration_failure(database, MIGRATIONS[0])
    after_0011 = snapshot_0011_state(database)
    if before_0011 != after_0011:
        raise AssertionError("0011 did not roll back its helper and column changes atomically")

    recreate_database(database)
    initialize_base_schema(database)
    psql(database, sql=r"""
      CREATE TABLE public.tcg_price_history_refresh_targets (
        card_id text NOT NULL,
        card_language text NOT NULL,
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        last_checked_at timestamptz
      );
      INSERT INTO public.tcg_price_history_refresh_targets
        (card_id, card_language, last_seen_at, last_checked_at)
      VALUES
        ('set-duplicate-card-01', 'fr', '2026-01-01T00:00:00Z', NULL),
        ('set-duplicate-card-01', 'fr', '2026-01-02T00:00:00Z', NULL);
    """)
    before_0012 = snapshot_0012_state(database)
    expect_migration_failure(database, MIGRATIONS[1])
    after_0012 = snapshot_0012_state(database)
    if before_0012 != after_0012:
        raise AssertionError("0012 left partial constraints or indexes after duplicate-key failure")
    print("PASS late failures in 0011/0012 roll back all schema and row changes")


def assert_lock_guards_fail_fast() -> None:
    database = LOCK_DATABASE
    recreate_database(database)
    initialize_base_schema(database)
    apply_migrations(database)

    for relation, migration in (
        ("public.friend_collection_snapshots", MIGRATIONS[0]),
        ("public.user_state", MIGRATIONS[0]),
        ("public.tcg_price_history_refresh_targets", MIGRATIONS[1]),
    ):
        holder = relation_lock_holder(database, relation)
        started = perf_counter()
        try:
            expect_migration_failure(database, migration)
            elapsed = perf_counter() - started
        finally:
            stop_lock_holder(holder)
        if elapsed < 0.5 or elapsed > 3.0:
            raise AssertionError(f"{migration.name} did not honor its bounded lock_timeout on {relation}")
    print("PASS migration locks: concurrent readers trigger the configured bounded lock_timeout")


def assert_expected_checks_remain_unchanged() -> None:
    database = INCOMPATIBLE_DATABASE
    recreate_database(database)
    initialize_base_schema(database)
    psql(database, sql=r"""
      CREATE TABLE public.tcg_price_history_refresh_targets (
        card_id text NOT NULL,
        card_language text NOT NULL,
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        last_checked_at timestamptz,
        CONSTRAINT tcg_price_history_refresh_targets_card_id_check
          CHECK (char_length(card_id) BETWEEN 1 AND 128),
        CONSTRAINT tcg_price_history_refresh_targets_card_language_check
          CHECK (card_language IN (
            'en', 'fr', 'es', 'it', 'pt', 'pt-br', 'pt-pt', 'de', 'nl', 'pl', 'ru', 'ja', 'ko', 'zh-tw', 'id', 'th', 'zh-cn'
          ))
      );
      INSERT INTO public.tcg_price_history_refresh_targets
        (card_id, card_language, last_seen_at, last_checked_at)
      VALUES ('set-check-fixture-001', 'fr', '2026-01-01T00:00:00Z', NULL);
    """)
    before = scalar(database, r"""
      SELECT json_agg(json_build_object(
        'name', conname,
        'definition', pg_get_constraintdef(oid, true),
        'validated', convalidated,
        'deferrable', condeferrable,
        'deferred', condeferred
      ) ORDER BY conname)::text
      FROM pg_catalog.pg_constraint
      WHERE conrelid = 'public.tcg_price_history_refresh_targets'::regclass
        AND conname IN (
          'tcg_price_history_refresh_targets_card_id_check',
          'tcg_price_history_refresh_targets_card_language_check'
        )
    """)
    psql(database, file=MIGRATIONS[1])
    after = scalar(database, r"""
      SELECT json_agg(json_build_object(
        'name', conname,
        'definition', pg_get_constraintdef(oid, true),
        'validated', convalidated,
        'deferrable', condeferrable,
        'deferred', condeferred
      ) ORDER BY conname)::text
      FROM pg_catalog.pg_constraint
      WHERE conrelid = 'public.tcg_price_history_refresh_targets'::regclass
        AND conname IN (
          'tcg_price_history_refresh_targets_card_id_check',
          'tcg_price_history_refresh_targets_card_language_check'
        )
    """)
    if before != after:
        raise AssertionError("0012 changed an already-valid 0009 CHECK definition or constraint mode")
    print("PASS 0012 preserves both existing valid 0009 CHECK constraints")


def run_synthetic_benchmark() -> None:
    database = BENCHMARK_DATABASE
    row_count = 5000
    recreate_database(database)
    initialize_base_schema(database)
    psql(database, sql=f"""
      INSERT INTO public.friend_collection_snapshots (user_id, card_ids, updated_at)
      SELECT
        ('00000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
        ARRAY['set-benchmark-card-' || i::text]::text[],
        '2026-01-01T00:00:00Z'::timestamptz
      FROM generate_series(1, {row_count}) AS series(i);
      CREATE TABLE public.tcg_price_history_refresh_targets (
        card_id text NOT NULL,
        card_language text NOT NULL,
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        last_checked_at timestamptz
      );
      INSERT INTO public.tcg_price_history_refresh_targets
        (card_id, card_language, last_seen_at, last_checked_at)
      SELECT
        'set-benchmark-card-' || i::text, 'en',
        '2026-01-01T00:00:00Z'::timestamptz, NULL
      FROM generate_series(1, {row_count}) AS series(i);
    """)
    durations = apply_migrations(database)
    rows = scalar(database, """
      SELECT (SELECT count(*) FROM public.friend_collection_snapshots)
        + (SELECT count(*) FROM public.tcg_price_history_refresh_targets)
    """)
    if rows != str(row_count * 2):
        raise AssertionError("synthetic benchmark row count changed unexpectedly")
    print(
        "SYNTHETIC_TIMING rows_per_table=5000 "
        f"0011_seconds={durations[0]:.3f} 0012_seconds={durations[1]:.3f} "
        f"0013_seconds={durations[2]:.3f}"
    )


def run_scenario(database: str, state: str) -> None:
    recreate_database(database)
    initialize_base_schema(database)

    if state == "fresh":
        psql(database, sql=FRESH_ROWS)
    elif state == "incomplete":
        psql(database, sql=INCOMPLETE_SCHEMA)
    elif state == "compliant":
        apply_migrations(database)
        psql(database, sql=COMPLIANT_ROW)
        psql(database, sql=r"""
          INSERT INTO public.tcg_price_history_refresh_targets
            (card_id, card_language, last_seen_at, last_checked_at)
          VALUES ('set-compliant-card-01', 'en', '2026-01-02T00:00:00Z', NULL)
        """)
    else:
        raise AssertionError(f"unknown scenario: {state}")

    before_exchange = psql(database, sql=EXCHANGE_SENTINEL_SELECT)
    # One pass reconciles the initial state. Capture helper definitions only
    # after their expected creation, then prove a second pass does not replace
    # them. The compliant scenario already had one fixture pass above.
    apply_migrations(database)
    reconciled_helpers = psql(database, sql=HELPER_FUNCTIONS_SELECT)
    apply_migrations(database)
    after_exchange = psql(database, sql=EXCHANGE_SENTINEL_SELECT)
    after_helpers = psql(database, sql=HELPER_FUNCTIONS_SELECT)

    if before_exchange != after_exchange:
        raise AssertionError(f"{state}: migration altered compliant 0007 exchange objects")
    if reconciled_helpers != after_helpers:
        raise AssertionError(f"{state}: reconciliation helpers changed on rerun")

    assert_contracts(database, state)
    assert_quantity_and_variant_semantics(database, state)
    assert_preserved_rows(database, state)
    print(f"PASS {state}: column/table contracts, idempotency, synthetic-row preservation, 0007 sentinel")


def main() -> int:
    assert_0011_helpers_match_0004_source()
    try:
        database_environment()
        assert_test_database_names_unused()
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        return 2
    atexit.register(cleanup_created_test_databases)
    assert_0013_matches_source_migrations()
    assert_0013_does_not_backfill_legacy_data()
    assert_0013_incompatible_tables_fail_closed()
    assert_0011_trigger_contract_fails_closed()
    assert_0012_relation_features_fail_closed()
    for database, state in DATABASES:
        run_scenario(database, state)
    assert_incompatible_schemas_fail_closed()
    assert_existing_helper_mismatch_fails_closed()
    assert_known_legacy_sync_is_upgraded()
    assert_late_failure_rolls_back_atomically()
    assert_lock_guards_fail_fast()
    assert_expected_checks_remain_unchanged()
    run_synthetic_benchmark()
    print(
        "PASS synthetic states, trigger/RLS/sequence guards, 0007 preservation, no-backfill, "
        f"rollback, and lock guards; run_id={RUN_ID}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
