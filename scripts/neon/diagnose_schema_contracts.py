#!/usr/bin/env python3
"""Run a bounded, allowlisted, read-only migration-source schema diagnostic."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional
from urllib.parse import parse_qsl, unquote, urlsplit


READ_ONLY_TIMEOUTS = (
    "SET LOCAL statement_timeout = '15000ms';",
    "SET LOCAL lock_timeout = '3000ms';",
    "SET LOCAL idle_in_transaction_session_timeout = '15000ms';",
)
SQLSTATE_RE = re.compile(r"(?m)^(?:ERROR|FATAL|PANIC):\s*([0-9A-Z]{5})$")
LIBPQ_FAILURE_PATTERNS = (
    (
        "startup_parameter",
        (
            re.compile(r'(?im)^(?:psql: error: )?(?:(?:connection to server at "[^"\r\n]+"(?: \([^\r\n]*\))?, port [0-9]+ failed: )?(?:(?:FATAL|ERROR): )?)unsupported startup parameter:? (?:"[^"\r\n]+"|[A-Za-z_][A-Za-z0-9_.-]*)\s*$'),
        ),
    ),
    (
        "auth",
        (
            re.compile(r'(?im)^(?:psql: error: )?(?:(?:connection to server at "[^"\r\n]+"(?: \([^\r\n]*\))?, port [0-9]+ failed: )?(?:(?:FATAL|ERROR): )?)password authentication failed(?: for user (?:"[^"\r\n]+"|[A-Za-z0-9_$@.-]+))?\s*$'),
        ),
    ),
    (
        "timeout",
        (
            re.compile(r'(?im)^psql: error: connection to server at "[^"\r\n]+"(?: \([^\r\n]*\))?, port [0-9]+ failed: (?:timeout expired|connection timed out|operation timed out)\s*$'),
            re.compile(r"(?im)^psql: error: (?:connection timed out|timeout expired)\s*$"),
        ),
    ),
    (
        "tls",
        (
            re.compile(r'(?im)^psql: error: connection to server at "[^"\r\n]+"(?: \([^\r\n]*\))?, port [0-9]+ failed: SSL error: (?:certificate verify failed|hostname mismatch|certificate has expired|self-signed certificate|unable to get local issuer certificate|tlsv[0-9.]+ alert [a-z ]+)\s*$'),
            re.compile(r"(?im)^psql: error: SSL error: (?:certificate verify failed|hostname mismatch|certificate has expired|self-signed certificate|unable to get local issuer certificate|tlsv[0-9.]+ alert [a-z ]+)\s*$"),
            re.compile(r'(?im)^psql: error: root certificate file "[^"\r\n]+" (?:does not exist|is not a regular file)\s*$'),
            re.compile(r'(?im)^psql: error: server certificate for "[^"\r\n]+" does not match host name "[^"\r\n]+"\s*$'),
        ),
    ),
    (
        "connection",
        (
            re.compile(r'(?im)^psql: error: could not translate host name "[^"\r\n]+" to address: (?:name or service not known|nodename nor servname provided, or not known|temporary failure in name resolution|no address associated with hostname)\s*$'),
            re.compile(r'(?im)^psql: error: connection to server at "[^"\r\n]+"(?: \([^\r\n]*\))?, port [0-9]+ failed: (?:connection refused|no route to host|network is unreachable|connection reset by peer)\s*$'),
            re.compile(r"(?im)^psql: error: could not connect to server: (?:connection refused|no route to host|network is unreachable|connection reset by peer)\s*$"),
        ),
    ),
)
ALLOWED_REGISTRIES = {
    "supabase_migrations.schema_migrations": (
        "has_version", "has_name", "has_statements",
        "version_type_ok", "name_type_ok", "statements_type_ok",
        "version_primary_key_ok", "exact_columns_ok",
    ),
    "drizzle.__drizzle_migrations": (
        "has_created_at", "has_id", "has_hash",
        "id_type_ok", "hash_type_ok", "created_at_type_ok",
        "id_primary_key_ok", "exact_columns_ok",
    ),
    "public.__drizzle_migrations": (
        "has_created_at", "has_id", "has_hash",
        "id_type_ok", "hash_type_ok", "created_at_type_ok",
        "id_primary_key_ok", "exact_columns_ok",
    ),
}
ERROR_CATEGORIES = {
    "startup_parameter", "tls", "auth", "connection", "permissions",
    "sql", "timeout", "parsing", "unexpected",
}
DIAGNOSTIC_PHASES = {
    "url_validation", "client_connection", "client_tls_verification", "backend_tls_observation",
    "read_only_transaction", "minimal_query", "contract_0003",
    "contract_0007", "contract_0009", "contract_0013", "migration_registry", "complete",
}


@dataclass(frozen=True)
class ConnectionConfig:
    host: str
    port: int
    database: str
    username: str
    password: str
    pooler_endpoint: bool


@dataclass(frozen=True)
class ContractStageResult:
    flags: Optional[dict[str, bool]] = None
    failure_category: Optional[str] = None
    failure_sqlstate: Optional[str] = None
    failure_phase: Optional[str] = None


@dataclass(frozen=True)
class UrlDiagnostics:
    url_valid: Optional[bool] = None
    startup_options_present: Optional[bool] = None
    pooler_endpoint: Optional[bool] = None
    direct_endpoint: Optional[bool] = None

    def as_dict(self) -> dict[str, Optional[bool]]:
        return {
            "url_valid": self.url_valid,
            "startup_options_present": self.startup_options_present,
            "pooler_endpoint": self.pooler_endpoint,
            "direct_endpoint": self.direct_endpoint,
        }


@dataclass
class DiagnosticProgress:
    url: UrlDiagnostics = field(default_factory=UrlDiagnostics)
    client_tls_verified: Optional[bool] = None
    backend_tls: Optional[bool] = None
    transaction_read_only: Optional[bool] = None
    minimal_query_ok: Optional[bool] = None
    phase: str = "url_validation"
    failure_category: Optional[str] = None
    sqlstate: Optional[str] = None
    contracts: dict[str, ContractStageResult] = field(default_factory=dict)
    registries: dict[str, dict[str, object]] = field(default_factory=dict)

    def apply_failure(self, failure: "DiagnosticFailure") -> None:
        self.phase = failure.phase if failure.phase in DIAGNOSTIC_PHASES else "unexpected"
        self.failure_category = failure.category if failure.category in ERROR_CATEGORIES else "unexpected"
        self.sqlstate = (
            failure.sqlstate
            if failure.sqlstate and re.fullmatch(r"[0-9A-Z]{5}", failure.sqlstate)
            else None
        )
        if failure.url_diagnostics is not None:
            self.url = failure.url_diagnostics


class DiagnosticFailure(Exception):
    def __init__(
        self,
        category: str,
        sqlstate: Optional[str] = None,
        *,
        phase: str = "unexpected",
        server_responded: bool = False,
        url_diagnostics: Optional[UrlDiagnostics] = None,
    ):
        super().__init__(category if category in ERROR_CATEGORIES else "unexpected")
        self.category = category
        self.sqlstate = sqlstate
        self.phase = phase
        self.server_responded = server_responded
        self.url_diagnostics = url_diagnostics


def parse_connection_url(raw_url: str, *, allow_localhost: bool = False) -> ConnectionConfig:
    """Parse an endpoint without returning or logging any identifying fields."""
    config, _diagnostics = inspect_connection_url(raw_url, allow_localhost=allow_localhost)
    return config


def inspect_connection_url(
    raw_url: str, *, allow_localhost: bool = False
) -> tuple[ConnectionConfig, UrlDiagnostics]:
    """Parse an endpoint and retain only safe booleans for a partial report."""
    if not raw_url or len(raw_url) > 8192:
        raise DiagnosticFailure(
            "parsing", phase="url_validation", url_diagnostics=UrlDiagnostics(url_valid=False)
        )
    try:
        parsed = urlsplit(raw_url)
        query = parse_qsl(parsed.query, keep_blank_values=True)
        host = (parsed.hostname or "").lower()
        port = parsed.port if parsed.port is not None else 5432
        database = unquote(parsed.path.lstrip("/"))
        username = unquote(parsed.username or "")
        password = unquote(parsed.password or "")
    except (ValueError, UnicodeError):
        raise DiagnosticFailure(
            "parsing", phase="url_validation", url_diagnostics=UrlDiagnostics(url_valid=False)
        ) from None

    query_keys = {key.lower() for key, _value in query}
    host_is_allowed = host.endswith(".neon.tech")
    if allow_localhost:
        host_is_allowed = host in {"localhost", "127.0.0.1"}
    endpoint_is_neon = host.endswith(".neon.tech") and bool(
        re.fullmatch(r"[a-z0-9.-]{1,253}", host)
    ) and ".." not in host
    endpoint_label = host.split(".", 1)[0] if endpoint_is_neon else ""
    pooler_endpoint = endpoint_label.endswith("-pooler") if endpoint_is_neon else None
    url_valid = not (
        parsed.scheme not in {"postgres", "postgresql"}
        or not host_is_allowed
        or not re.fullmatch(r"[a-z0-9.-]{1,253}", host)
        or ".." in host
        or parsed.fragment
        or not 1 <= port <= 65535
        or not database
        or not username
        or not password
        or len(database) > 512
        or len(username) > 512
        or len(password) > 4096
        or any("\n" in part or "\r" in part or "\0" in part
               for part in (database, username, password))
    )
    diagnostics = UrlDiagnostics(
        url_valid=url_valid,
        startup_options_present="options" in query_keys,
        pooler_endpoint=pooler_endpoint,
        direct_endpoint=(not pooler_endpoint) if pooler_endpoint is not None else None,
    )
    if not url_valid:
        raise DiagnosticFailure("parsing", phase="url_validation", url_diagnostics=diagnostics)
    if diagnostics.startup_options_present:
        raise DiagnosticFailure(
            "startup_parameter", phase="url_validation", url_diagnostics=diagnostics
        )

    return ConnectionConfig(
        host=host,
        port=port,
        database=database,
        username=username,
        password=password,
        pooler_endpoint=bool(pooler_endpoint),
    ), diagnostics


def classify_sqlstate(sqlstate: Optional[str], stage: str) -> tuple[str, Optional[str]]:
    """Classify only by a PostgreSQL SQLSTATE and a fixed diagnostic stage."""
    if sqlstate is None:
        return ({"url": "parsing", "tls": "connection", "connection": "connection"}.get(stage, "unexpected"), None)
    code = sqlstate.upper()
    if not re.fullmatch(r"[0-9A-Z]{5}", code):
        return "unexpected", None
    startup_stages = {
        "tls",
        "connection",
        "client_tls_verification",
        "backend_tls_observation",
    }
    if code == "08P01" or (code in {"22023", "42704"} and stage in startup_stages):
        return "startup_parameter", code
    if code.startswith("28"):
        return "auth", code
    if code == "42501":
        return "permissions", code
    if code in {"57014", "55P03"}:
        return "timeout", code
    if code.startswith("08"):
        return "connection", code
    if code.startswith(("42", "22", "3D", "3F", "0A")):
        return "sql", code
    return "unexpected", code


def extract_sqlstate(stderr: str) -> Optional[str]:
    """Extract only severity and SQLSTATE from psql's sqlstate-only mode."""
    match = SQLSTATE_RE.search(stderr)
    return match.group(1) if match else None


def classify_psql_failure(stderr: str, stage: str) -> tuple[str, Optional[str]]:
    """Use SQLSTATE first, then strict libpq message markers without returning text."""
    sqlstate = extract_sqlstate(stderr)
    if sqlstate is not None:
        return classify_sqlstate(sqlstate, stage)
    for category, patterns in LIBPQ_FAILURE_PATTERNS:
        if any(pattern.search(stderr) for pattern in patterns):
            return category, None
    return classify_sqlstate(None, stage)


def read_only_transaction(query: str) -> str:
    """Wrap one static SELECT in its own bounded READ ONLY transaction."""
    if not query.lstrip().upper().startswith("SELECT ") or ";" in query:
        raise DiagnosticFailure("unexpected")
    return "\n".join((
        "BEGIN READ ONLY;",
        *READ_ONLY_TIMEOUTS,
        "SELECT current_setting('transaction_read_only')::boolean;",
        query.rstrip().rstrip(";") + ";",
        "ROLLBACK;",
        "",
    ))


TLS_SELECT = """SELECT json_build_object(
  'tls_active', coalesce((
    SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid = pg_catalog.pg_backend_pid()
  ), false)
)::text"""

READ_ONLY_SELECT = """SELECT json_build_object(
  'transaction_read_only', current_setting('transaction_read_only')::boolean
)::text"""

MINIMAL_SELECT = "SELECT json_build_object('minimal_query_ok', 1 = 1)::text"

CONTRACT_0003_SELECT = r"""SELECT json_build_object(
    'friend_collection_snapshots_exists',
      to_regclass('public.friend_collection_snapshots') IS NOT NULL,
    'collection_state_contract_ok', EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'friend_collection_snapshots'
        AND column_name = 'collection_state'
        AND data_type = 'jsonb'
        AND is_nullable = 'NO'
        AND column_default = '''{}''::jsonb'
    ),
    'tcg_collection_cards_v3_function_contract_ok', EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_language l ON l.oid = p.prolang
      WHERE p.oid = to_regprocedure('public.tcg_collection_cards_v3(jsonb)')
        AND p.prorettype = 'pg_catalog.jsonb'::regtype
        AND p.proargnames = ARRAY['p_cards']::text[]
        AND l.lanname = 'sql'
        AND p.provolatile = 'i'
        AND NOT p.prosecdef
        AND md5(regexp_replace(p.prosrc,
          '^[[:space:]]+|[[:space:]]+$', '', 'g'))
          = '356e984878b86636e13d97c0a09483a8'
        AND EXISTS (
          SELECT 1 FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) AS cfg(setting)
          WHERE regexp_replace(lower(cfg.setting), '[[:space:]]', '', 'g')
            = 'search_path=pg_catalog,public'
        )
    ),
    'physical_tcg_collection_state_count_function_contract_ok', EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_language l ON l.oid = p.prolang
      WHERE p.oid = to_regprocedure('public.physical_tcg_collection_state_count(jsonb)')
        AND p.prorettype = 'pg_catalog.int4'::regtype
        AND p.proargnames = ARRAY['p_state']::text[]
        AND l.lanname = 'sql'
        AND p.provolatile = 'i'
        AND NOT p.prosecdef
        AND md5(regexp_replace(p.prosrc,
          '^[[:space:]]+|[[:space:]]+$', '', 'g'))
          = '5754aa62b2539ea93b379fff59a4b8f5'
        AND EXISTS (
          SELECT 1 FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) AS cfg(setting)
          WHERE regexp_replace(lower(cfg.setting), '[[:space:]]', '', 'g')
            = 'search_path=pg_catalog,public'
        )
    ),
    'physical_tcg_owned_count_function_contract_ok', EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_language l ON l.oid = p.prolang
      WHERE p.oid = to_regprocedure('public.physical_tcg_owned_count(jsonb)')
        AND p.prorettype = 'pg_catalog.int4'::regtype
        AND p.proargnames = ARRAY['p_data']::text[]
        AND l.lanname = 'plpgsql'
        AND p.provolatile = 'i'
        AND NOT p.prosecdef
        AND md5(regexp_replace(p.prosrc,
          '^[[:space:]]+|[[:space:]]+$', '', 'g'))
          = '9968042c94e66f529141794d0963c4e3'
        AND EXISTS (
          SELECT 1 FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) AS cfg(setting)
          WHERE regexp_replace(lower(cfg.setting), '[[:space:]]', '', 'g')
            = 'search_path=pg_catalog,public'
        )
    ),
    'distinct_tcg_owned_count_v1_fallback_contract_ok', EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_language l ON l.oid = p.prolang
      WHERE p.oid = to_regprocedure('public.distinct_tcg_owned_count(jsonb)')
        AND p.prorettype = 'pg_catalog.int4'::regtype
        AND p.proargnames = ARRAY['p_cards']::text[]
        AND l.lanname = 'sql'
        AND p.provolatile = 'i'
        AND NOT p.prosecdef
        AND md5(regexp_replace(p.prosrc,
          '^[[:space:]]+|[[:space:]]+$', '', 'g'))
          = '20cffbbdac5cb955314aa2098ebb6a30'
        AND EXISTS (
          SELECT 1 FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) AS cfg(setting)
          WHERE regexp_replace(lower(cfg.setting), '[[:space:]]', '', 'g')
            = 'search_path=pg_catalog,public'
        )
    ),
    'sync_public_profile_function_contract_ok', EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_language l ON l.oid = p.prolang
      WHERE p.oid = to_regprocedure('public.sync_public_profile_from_user_state()')
        AND p.prorettype = 'pg_catalog.trigger'::regtype
        AND l.lanname = 'plpgsql'
        AND p.prosecdef
        AND EXISTS (
          SELECT 1 FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) AS cfg(setting)
          WHERE regexp_replace(lower(cfg.setting), '[[:space:]]', '', 'g')
            = 'search_path=pg_catalog,public'
        )
    ),
    'sync_friend_snapshots_function_contract_ok', EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_language l ON l.oid = p.prolang
      WHERE p.oid = to_regprocedure('public.sync_friend_snapshots()')
        AND p.prorettype = 'pg_catalog.trigger'::regtype
        AND l.lanname = 'plpgsql'
        AND p.prosecdef
        AND md5(regexp_replace(p.prosrc,
          '^[[:space:]]+|[[:space:]]+$', '', 'g'))
          = '2ed35a52e91e6f0b0cdbcbeac4f07bb7'
        AND EXISTS (
          SELECT 1 FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) AS cfg(setting)
          WHERE regexp_replace(lower(cfg.setting), '[[:space:]]', '', 'g')
            = 'search_path=pg_catalog,public'
        )
    ),
    'sync_friend_snapshots_trigger_contract_ok', (
      EXISTS (
        SELECT 1
        FROM pg_catalog.pg_trigger t
        WHERE t.tgrelid = to_regclass('public.user_state')
          AND t.tgname = 'sync_friend_snapshots_on_user_state'
          AND t.tgfoid = to_regprocedure('public.sync_friend_snapshots()')
          AND NOT t.tgisinternal
          AND t.tgenabled = 'O'
          AND t.tgtype = 29
          AND t.tgattr::text = (
            SELECT a.attnum::text
            FROM pg_catalog.pg_attribute a
            WHERE a.attrelid = to_regclass('public.user_state')
              AND a.attname = 'data'
              AND a.attnum > 0
              AND NOT a.attisdropped
          )
          AND t.tgqual IS NULL
      )
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_trigger t
        WHERE t.tgrelid = to_regclass('public.user_state')
          AND t.tgfoid = to_regprocedure('public.sync_friend_snapshots()')
          AND t.tgname <> 'sync_friend_snapshots_on_user_state'
          AND NOT t.tgisinternal
      )
    )
  )::text"""

CONTRACT_0003_FLAG_ALLOWLIST = (
    'friend_collection_snapshots_exists',
    'collection_state_contract_ok',
    'tcg_collection_cards_v3_function_contract_ok',
    'physical_tcg_collection_state_count_function_contract_ok',
    'physical_tcg_owned_count_function_contract_ok',
    'distinct_tcg_owned_count_v1_fallback_contract_ok',
    'sync_public_profile_function_contract_ok',
    'sync_friend_snapshots_function_contract_ok',
    'sync_friend_snapshots_trigger_contract_ok'
)

CONTRACT_0007_SELECT = r"""SELECT json_build_object(
    'sealed_revision_last_mutation_id_contract_ok', EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'tcg_sealed_user_revisions'
        AND column_name = 'last_mutation_id'
        AND data_type = 'uuid'
        AND is_nullable = 'YES'
        AND column_default IS NULL
    ),
    'api_keys_columns_contract_ok', (
      SELECT count(*) = 9
      FROM (VALUES
        ('id', 'uuid', 'NO', 'gen_random_uuid()', NULL::integer),
        ('user_id', 'uuid', 'NO', NULL, NULL),
        ('name', 'text', 'NO', NULL, NULL),
        ('key_prefix', 'text', 'NO', NULL, NULL),
        ('key_hash', 'character', 'NO', NULL, 64),
        ('permission', 'text', 'NO', NULL, NULL),
        ('created_at', 'timestamp with time zone', 'NO', 'now()', NULL),
        ('last_used_at', 'timestamp with time zone', 'YES', NULL, NULL),
        ('revoked_at', 'timestamp with time zone', 'YES', NULL, NULL)
      ) AS expected(column_name, data_type, is_nullable, column_default, max_length)
      JOIN information_schema.columns actual
        ON actual.table_schema = 'public'
       AND actual.table_name = 'api_keys'
       AND actual.column_name = expected.column_name
       AND actual.data_type = expected.data_type
       AND actual.is_nullable = expected.is_nullable
       AND actual.column_default IS NOT DISTINCT FROM expected.column_default
       AND actual.character_maximum_length IS NOT DISTINCT FROM expected.max_length
    ),
    'api_keys_constraints_contract_ok', (
      SELECT count(*) = 7 AND coalesce(bool_and(
        c.convalidated AND NOT c.condeferrable AND NOT c.condeferred
        AND CASE c.conname
          WHEN 'api_keys_pkey' THEN ARRAY(
            SELECT a.attname::text
            FROM unnest(c.conkey) WITH ORDINALITY AS key(attnum, ordinality)
            JOIN pg_catalog.pg_attribute a
              ON a.attrelid = c.conrelid AND a.attnum = key.attnum
            ORDER BY key.ordinality
          ) = ARRAY['id']::text[]
          WHEN 'api_keys_user_id_fkey' THEN
            c.confrelid = to_regclass('app.users')
            AND c.confdeltype = 'c'
            AND c.confupdtype = 'a'
            AND c.confmatchtype = 's'
            AND ARRAY(
              SELECT a.attname::text
              FROM unnest(c.conkey) WITH ORDINALITY AS key(attnum, ordinality)
              JOIN pg_catalog.pg_attribute a
                ON a.attrelid = c.conrelid AND a.attnum = key.attnum
              ORDER BY key.ordinality
            ) = ARRAY['user_id']::text[]
            AND ARRAY(
              SELECT a.attname::text
              FROM unnest(c.confkey) WITH ORDINALITY AS key(attnum, ordinality)
              JOIN pg_catalog.pg_attribute a
                ON a.attrelid = c.confrelid AND a.attnum = key.attnum
              ORDER BY key.ordinality
            ) = ARRAY['id']::text[]
          WHEN 'api_keys_name_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checkchar_lengthname>=1andchar_lengthname<=80'
          WHEN 'api_keys_key_prefix_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checkchar_lengthkey_prefix>=1andchar_lengthkey_prefix<=48'
          WHEN 'api_keys_key_hash_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checkkey_hash~''^[0-9a-f]{64}$'''
          WHEN 'api_keys_key_hash_key' THEN ARRAY(
            SELECT a.attname::text
            FROM unnest(c.conkey) WITH ORDINALITY AS key(attnum, ordinality)
            JOIN pg_catalog.pg_attribute a
              ON a.attrelid = c.conrelid AND a.attnum = key.attnum
            ORDER BY key.ordinality
          ) = ARRAY['key_hash']::text[]
          WHEN 'api_keys_permission_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checkpermission=anyarray[''read'',''read_write'']'
          ELSE false
        END
      ), false)
      FROM pg_catalog.pg_constraint c
      JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public' AND t.relname = 'api_keys'
        AND (c.conname, c.contype) IN (
          ('api_keys_pkey', 'p'),
          ('api_keys_user_id_fkey', 'f'),
          ('api_keys_name_check', 'c'),
          ('api_keys_key_prefix_check', 'c'),
          ('api_keys_key_hash_check', 'c'),
          ('api_keys_key_hash_key', 'u'),
          ('api_keys_permission_check', 'c')
        )
    ),
    'api_keys_active_index_contract_ok', EXISTS (
      SELECT 1 FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class ix ON ix.oid = i.indexrelid
      JOIN pg_catalog.pg_class t ON t.oid = i.indrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_catalog.pg_am am ON am.oid = ix.relam
      WHERE n.nspname = 'public' AND t.relname = 'api_keys'
        AND ix.relname = 'api_keys_user_active_idx'
        AND am.amname = 'btree' AND i.indisvalid AND i.indisready
        AND NOT i.indisunique AND i.indnatts = 2 AND i.indnkeyatts = 2
        AND regexp_replace(lower(pg_get_expr(i.indpred, i.indrelid)),
          '[[:space:]()]', '', 'g') = 'revoked_atisnull'
        AND lower(pg_get_indexdef(i.indexrelid)) ~
          'using btree \(user_id, created_at desc\).*where \(revoked_at is null\)'
    ),
    'api_keys_active_account_trigger_ok', EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger tr
      JOIN pg_catalog.pg_class t ON t.oid = tr.tgrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public' AND t.relname = 'api_keys'
        AND tr.tgname = 'require_active_account_api_keys'
        AND NOT tr.tgisinternal AND tr.tgenabled <> 'D'
    ),
    'api_quota_buckets_columns_contract_ok', (
      SELECT count(*) = 5
      FROM (VALUES
        ('subject_key', 'text', 'NO', NULL),
        ('bucket_type', 'text', 'NO', NULL),
        ('window_start', 'timestamp with time zone', 'NO', NULL),
        ('request_count', 'integer', 'NO', NULL),
        ('limit_count', 'integer', 'NO', NULL)
      ) AS expected(column_name, data_type, is_nullable, column_default)
      JOIN information_schema.columns actual
        ON actual.table_schema = 'public'
       AND actual.table_name = 'api_quota_buckets'
       AND actual.column_name = expected.column_name
       AND actual.data_type = expected.data_type
       AND actual.is_nullable = expected.is_nullable
       AND actual.column_default IS NOT DISTINCT FROM expected.column_default
    ),
    'api_quota_buckets_constraints_contract_ok', (
      SELECT count(*) = 4 AND coalesce(bool_and(
        c.convalidated AND NOT c.condeferrable AND NOT c.condeferred
        AND CASE c.conname
          WHEN 'api_quota_buckets_pkey' THEN ARRAY(
            SELECT a.attname::text
            FROM unnest(c.conkey) WITH ORDINALITY AS key(attnum, ordinality)
            JOIN pg_catalog.pg_attribute a
              ON a.attrelid = c.conrelid AND a.attnum = key.attnum
            ORDER BY key.ordinality
          ) = ARRAY['subject_key', 'bucket_type', 'window_start']::text[]
          WHEN 'api_quota_buckets_bucket_type_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checkbucket_type=anyarray[''read_minute'',''write_minute'',''read_day'',''write_day'',''cards_day'',''cards_global_day'',''sealed_day'',''sealed_global_day'']'
          WHEN 'api_quota_buckets_request_count_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checkrequest_count>=0'
          WHEN 'api_quota_buckets_limit_count_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checklimit_count>0'
          ELSE false
        END
      ), false)
      FROM pg_catalog.pg_constraint c
      JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public' AND t.relname = 'api_quota_buckets'
        AND (c.conname, c.contype) IN (
          ('api_quota_buckets_pkey', 'p'),
          ('api_quota_buckets_bucket_type_check', 'c'),
          ('api_quota_buckets_request_count_check', 'c'),
          ('api_quota_buckets_limit_count_check', 'c')
        )
    ),
    'api_quota_buckets_window_index_contract_ok', EXISTS (
      SELECT 1 FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class ix ON ix.oid = i.indexrelid
      JOIN pg_catalog.pg_class t ON t.oid = i.indrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_catalog.pg_am am ON am.oid = ix.relam
      WHERE n.nspname = 'public' AND t.relname = 'api_quota_buckets'
        AND ix.relname = 'api_quota_buckets_window_idx'
        AND am.amname = 'btree' AND i.indisvalid AND i.indisready
        AND NOT i.indisunique AND i.indnatts = 1 AND i.indnkeyatts = 1
        AND i.indpred IS NULL
        AND lower(pg_get_indexdef(i.indexrelid)) ~ 'using btree \(window_start\)'
    ),
    'api_usage_daily_columns_contract_ok', (
      SELECT count(*) = 6
      FROM (VALUES
        ('day', 'date', 'NO', NULL),
        ('api_key_id', 'uuid', 'NO', NULL),
        ('endpoint', 'text', 'NO', NULL),
        ('status_family', 'smallint', 'NO', NULL),
        ('request_count', 'integer', 'NO', '0'),
        ('last_at', 'timestamp with time zone', 'NO', 'now()')
      ) AS expected(column_name, data_type, is_nullable, column_default)
      JOIN information_schema.columns actual
        ON actual.table_schema = 'public'
       AND actual.table_name = 'api_usage_daily'
       AND actual.column_name = expected.column_name
       AND actual.data_type = expected.data_type
       AND actual.is_nullable = expected.is_nullable
       AND actual.column_default IS NOT DISTINCT FROM expected.column_default
    ),
    'api_usage_daily_constraints_contract_ok', (
      SELECT count(*) = 5 AND coalesce(bool_and(
        c.convalidated AND NOT c.condeferrable AND NOT c.condeferred
        AND CASE c.conname
          WHEN 'api_usage_daily_pkey' THEN ARRAY(
            SELECT a.attname::text
            FROM unnest(c.conkey) WITH ORDINALITY AS key(attnum, ordinality)
            JOIN pg_catalog.pg_attribute a
              ON a.attrelid = c.conrelid AND a.attnum = key.attnum
            ORDER BY key.ordinality
          ) = ARRAY['day', 'api_key_id', 'endpoint', 'status_family']::text[]
          WHEN 'api_usage_daily_api_key_id_fkey' THEN
            c.confrelid = to_regclass('public.api_keys')
            AND c.confdeltype = 'c'
            AND c.confupdtype = 'a'
            AND c.confmatchtype = 's'
            AND ARRAY(
              SELECT a.attname::text
              FROM unnest(c.conkey) WITH ORDINALITY AS key(attnum, ordinality)
              JOIN pg_catalog.pg_attribute a
                ON a.attrelid = c.conrelid AND a.attnum = key.attnum
              ORDER BY key.ordinality
            ) = ARRAY['api_key_id']::text[]
            AND ARRAY(
              SELECT a.attname::text
              FROM unnest(c.confkey) WITH ORDINALITY AS key(attnum, ordinality)
              JOIN pg_catalog.pg_attribute a
                ON a.attrelid = c.confrelid AND a.attnum = key.attnum
              ORDER BY key.ordinality
            ) = ARRAY['id']::text[]
          WHEN 'api_usage_daily_endpoint_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checkchar_lengthendpoint>=1andchar_lengthendpoint<=100'
          WHEN 'api_usage_daily_status_family_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checkstatus_family>=1andstatus_family<=5'
          WHEN 'api_usage_daily_request_count_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checkrequest_count>=0'
          ELSE false
        END
      ), false)
      FROM pg_catalog.pg_constraint c
      JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public' AND t.relname = 'api_usage_daily'
        AND (c.conname, c.contype) IN (
          ('api_usage_daily_pkey', 'p'),
          ('api_usage_daily_api_key_id_fkey', 'f'),
          ('api_usage_daily_endpoint_check', 'c'),
          ('api_usage_daily_status_family_check', 'c'),
          ('api_usage_daily_request_count_check', 'c')
        )
    ),
    'api_usage_daily_index_contract_ok', EXISTS (
      SELECT 1 FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class ix ON ix.oid = i.indexrelid
      JOIN pg_catalog.pg_class t ON t.oid = i.indrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_catalog.pg_am am ON am.oid = ix.relam
      WHERE n.nspname = 'public' AND t.relname = 'api_usage_daily'
        AND ix.relname = 'api_usage_daily_key_day_idx'
        AND am.amname = 'btree' AND i.indisvalid AND i.indisready
        AND NOT i.indisunique AND i.indnatts = 2 AND i.indnkeyatts = 2
        AND i.indpred IS NULL
        AND lower(pg_get_indexdef(i.indexrelid)) ~
          'using btree \(api_key_id, day desc\)'
    ),
    'api_idempotency_columns_contract_ok', (
      SELECT count(*) = 6
      FROM (VALUES
        ('user_id', 'uuid', 'NO', NULL, NULL::integer),
        ('key_hash', 'character', 'NO', NULL, 64),
        ('request_hash', 'character', 'NO', NULL, 64),
        ('response', 'jsonb', 'NO', NULL, NULL),
        ('created_at', 'timestamp with time zone', 'NO', 'now()', NULL),
        ('expires_at', 'timestamp with time zone', 'NO', NULL, NULL)
      ) AS expected(column_name, data_type, is_nullable, column_default, max_length)
      JOIN information_schema.columns actual
        ON actual.table_schema = 'public'
       AND actual.table_name = 'api_idempotency'
       AND actual.column_name = expected.column_name
       AND actual.data_type = expected.data_type
       AND actual.is_nullable = expected.is_nullable
       AND actual.column_default IS NOT DISTINCT FROM expected.column_default
       AND actual.character_maximum_length IS NOT DISTINCT FROM expected.max_length
    ),
    'api_idempotency_constraints_contract_ok', (
      SELECT count(*) = 5 AND coalesce(bool_and(
        c.convalidated AND NOT c.condeferrable AND NOT c.condeferred
        AND CASE c.conname
          WHEN 'api_idempotency_pkey' THEN ARRAY(
            SELECT a.attname::text
            FROM unnest(c.conkey) WITH ORDINALITY AS key(attnum, ordinality)
            JOIN pg_catalog.pg_attribute a
              ON a.attrelid = c.conrelid AND a.attnum = key.attnum
            ORDER BY key.ordinality
          ) = ARRAY['user_id', 'key_hash']::text[]
          WHEN 'api_idempotency_user_id_fkey' THEN
            c.confrelid = to_regclass('app.users')
            AND c.confdeltype = 'c'
            AND c.confupdtype = 'a'
            AND c.confmatchtype = 's'
            AND ARRAY(
              SELECT a.attname::text
              FROM unnest(c.conkey) WITH ORDINALITY AS key(attnum, ordinality)
              JOIN pg_catalog.pg_attribute a
                ON a.attrelid = c.conrelid AND a.attnum = key.attnum
              ORDER BY key.ordinality
            ) = ARRAY['user_id']::text[]
            AND ARRAY(
              SELECT a.attname::text
              FROM unnest(c.confkey) WITH ORDINALITY AS key(attnum, ordinality)
              JOIN pg_catalog.pg_attribute a
                ON a.attrelid = c.confrelid AND a.attnum = key.attnum
              ORDER BY key.ordinality
            ) = ARRAY['id']::text[]
          WHEN 'api_idempotency_key_hash_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checkkey_hash~''^[0-9a-f]{64}$'''
          WHEN 'api_idempotency_request_hash_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checkrequest_hash~''^[0-9a-f]{64}$'''
          WHEN 'api_idempotency_response_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checkjsonb_typeofresponse=''object'''
          ELSE false
        END
      ), false)
      FROM pg_catalog.pg_constraint c
      JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public' AND t.relname = 'api_idempotency'
        AND (c.conname, c.contype) IN (
          ('api_idempotency_pkey', 'p'),
          ('api_idempotency_user_id_fkey', 'f'),
          ('api_idempotency_key_hash_check', 'c'),
          ('api_idempotency_request_hash_check', 'c'),
          ('api_idempotency_response_check', 'c')
        )
    ),
    'api_idempotency_expiry_index_contract_ok', EXISTS (
      SELECT 1 FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class ix ON ix.oid = i.indexrelid
      JOIN pg_catalog.pg_class t ON t.oid = i.indrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_catalog.pg_am am ON am.oid = ix.relam
      WHERE n.nspname = 'public' AND t.relname = 'api_idempotency'
        AND ix.relname = 'api_idempotency_expiry_idx'
        AND am.amname = 'btree' AND i.indisvalid AND i.indisready
        AND NOT i.indisunique AND i.indnatts = 1 AND i.indnkeyatts = 1
        AND i.indpred IS NULL
        AND lower(pg_get_indexdef(i.indexrelid)) ~ 'using btree \(expires_at\)'
    ),
    'api_idempotency_active_account_trigger_ok', EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger tr
      JOIN pg_catalog.pg_class t ON t.oid = tr.tgrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public' AND t.relname = 'api_idempotency'
        AND tr.tgname = 'require_active_account_api_idempotency'
        AND NOT tr.tgisinternal AND tr.tgenabled <> 'D'
    ),
    'exchange_gives_column_contract_ok', EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'tcg_sealed_transactions'
        AND column_name = 'exchange_gives'
        AND data_type = 'jsonb'
        AND is_nullable = 'YES'
        AND column_default IS NULL
    ),
    'exchange_gives_constraint_contract_ok', EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint c
      JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public' AND t.relname = 'tcg_sealed_transactions'
        AND c.conname = 'tcg_sealed_transactions_exchange_gives_shape_check'
        AND c.contype = 'c' AND c.convalidated
        AND NOT c.condeferrable AND NOT c.condeferred
        AND replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
          '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
          = 'checkexchange_givesisnullorkind=''exchange''andcasewhenjsonb_typeofexchange_gives=''array''thenjsonb_array_lengthexchange_gives>=1andjsonb_array_lengthexchange_gives<=100elsefalseend'
    ),
    'exchange_gives_index_contract_ok', EXISTS (
      SELECT 1 FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class ix ON ix.oid = i.indexrelid
      JOIN pg_catalog.pg_class t ON t.oid = i.indrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_catalog.pg_am am ON am.oid = ix.relam
      WHERE n.nspname = 'public' AND t.relname = 'tcg_sealed_transactions'
        AND ix.relname = 'tcg_sealed_transactions_user_exchange_gives_idx'
        AND am.amname = 'gin' AND i.indisvalid AND i.indisready
        AND NOT i.indisunique AND i.indnatts = 1 AND i.indnkeyatts = 1
        AND i.indpred IS NULL
        AND lower(pg_get_indexdef(i.indexrelid)) ~
          'using gin \(exchange_gives jsonb_path_ops\)'
    ),
    'exchange_give_index_column_contract_ok', EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'tcg_sealed_allocations'
        AND column_name = 'exchange_give_index'
        AND data_type = 'smallint'
        AND is_nullable = 'YES'
        AND column_default IS NULL
    ),
    'exchange_give_index_constraint_contract_ok', EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint c
      JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public' AND t.relname = 'tcg_sealed_allocations'
        AND c.conname = 'tcg_sealed_allocations_exchange_give_index_check'
        AND c.contype = 'c' AND c.convalidated
        AND NOT c.condeferrable AND NOT c.condeferred
        AND replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
          '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
          = 'checkexchange_give_indexisnullorexchange_give_index>=0'
    ),
    'exchange_give_index_contract_ok', EXISTS (
      SELECT 1 FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class ix ON ix.oid = i.indexrelid
      JOIN pg_catalog.pg_class t ON t.oid = i.indrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_catalog.pg_am am ON am.oid = ix.relam
      WHERE n.nspname = 'public' AND t.relname = 'tcg_sealed_allocations'
        AND ix.relname = 'tcg_sealed_allocations_exchange_give_idx'
        AND am.amname = 'btree' AND i.indisvalid AND i.indisready
        AND NOT i.indisunique AND i.indnatts = 2 AND i.indnkeyatts = 2
        AND regexp_replace(lower(pg_get_expr(i.indpred, i.indrelid)),
          '[[:space:]()]', '', 'g') = 'exchange_give_indexisnotnull'
        AND lower(pg_get_indexdef(i.indexrelid)) ~
          'using btree \(sale_id, exchange_give_index\).*where \(exchange_give_index is not null\)'
    )
  )::text"""

CONTRACT_0007_FLAG_ALLOWLIST = (
    'sealed_revision_last_mutation_id_contract_ok',
    'api_keys_columns_contract_ok',
    'api_keys_constraints_contract_ok',
    'api_keys_active_index_contract_ok',
    'api_keys_active_account_trigger_ok',
    'api_quota_buckets_columns_contract_ok',
    'api_quota_buckets_constraints_contract_ok',
    'api_quota_buckets_window_index_contract_ok',
    'api_usage_daily_columns_contract_ok',
    'api_usage_daily_constraints_contract_ok',
    'api_usage_daily_index_contract_ok',
    'api_idempotency_columns_contract_ok',
    'api_idempotency_constraints_contract_ok',
    'api_idempotency_expiry_index_contract_ok',
    'api_idempotency_active_account_trigger_ok',
    'exchange_gives_column_contract_ok',
    'exchange_gives_constraint_contract_ok',
    'exchange_gives_index_contract_ok',
    'exchange_give_index_column_contract_ok',
    'exchange_give_index_constraint_contract_ok',
    'exchange_give_index_contract_ok'
)

CONTRACT_0009_SELECT = r"""SELECT json_build_object(
    'refresh_targets_table_exists',
      to_regclass('public.tcg_price_history_refresh_targets') IS NOT NULL,
    'refresh_targets_relation_contract_ok', coalesce((
      SELECT c.relkind = 'r' AND c.relpersistence = 'p'
        AND NOT c.relrowsecurity AND NOT c.relforcerowsecurity AND NOT c.relispartition
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
          WHERE t.tgrelid = c.oid AND NOT t.tgisinternal)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_rewrite r
          WHERE r.ev_class = c.oid AND r.rulename <> '_RETURN')
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i
          WHERE i.inhrelid = c.oid OR i.inhparent = c.oid)
      FROM pg_catalog.pg_class c
      WHERE c.oid = to_regclass('public.tcg_price_history_refresh_targets')
    ), false),
    'refresh_targets_columns_contract_ok', (
      SELECT count(*) = 4 AND coalesce(bool_and(
        CASE column_name
          WHEN 'card_id' THEN data_type = 'text'
            AND is_nullable = 'NO' AND column_default IS NULL
          WHEN 'card_language' THEN data_type = 'text'
            AND is_nullable = 'NO' AND column_default IS NULL
          WHEN 'last_seen_at' THEN data_type = 'timestamp with time zone'
            AND is_nullable = 'NO' AND column_default = 'now()'
          WHEN 'last_checked_at' THEN data_type = 'timestamp with time zone'
            AND is_nullable = 'YES' AND column_default IS NULL
          ELSE false
        END
      ), false)
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'tcg_price_history_refresh_targets'
    ),
    'refresh_targets_primary_key_contract_ok', EXISTS (
      SELECT 1
      FROM pg_catalog.pg_constraint c
      WHERE c.conrelid = to_regclass('public.tcg_price_history_refresh_targets')
        AND c.contype = 'p'
        AND ARRAY(
          SELECT a.attname::text
          FROM unnest(c.conkey) WITH ORDINALITY AS key(attnum, ordinality)
          JOIN pg_catalog.pg_attribute a
            ON a.attrelid = c.conrelid AND a.attnum = key.attnum
          ORDER BY key.ordinality
        ) = ARRAY['card_id', 'card_language']::text[]
    ),
    'refresh_targets_check_constraints_present_and_valid', (
      SELECT count(*) = 2 AND coalesce(bool_and(
        c.convalidated AND NOT c.condeferrable AND NOT c.condeferred
        AND CASE c.conname
          WHEN 'tcg_price_history_refresh_targets_card_id_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checkchar_lengthcard_id>=1andchar_lengthcard_id<=128'
          WHEN 'tcg_price_history_refresh_targets_card_language_check' THEN
            replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
              '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', '')
              = 'checkcard_language=anyarray[''en'',''fr'',''es'',''it'',''pt'',''pt-br'',''pt-pt'',''de'',''nl'',''pl'',''ru'',''ja'',''ko'',''zh-tw'',''id'',''th'',''zh-cn'']'
          ELSE false
        END
      ), false)
      FROM pg_catalog.pg_constraint c
      WHERE c.conrelid = to_regclass('public.tcg_price_history_refresh_targets')
        AND c.contype = 'c'
        AND c.conname IN (
          'tcg_price_history_refresh_targets_card_id_check',
          'tcg_price_history_refresh_targets_card_language_check'
        )
    ),
    'refresh_targets_indexes_contract_ok', (
      SELECT count(*) = 2 AND coalesce(bool_and(
        i.indisvalid AND i.indisready
        AND am.amname = 'btree'
        AND NOT i.indisunique
        AND i.indpred IS NULL
        AND CASE index_relation.relname
          WHEN 'tcg_price_history_refresh_targets_due_idx' THEN
            i.indnatts = 4 AND i.indnkeyatts = 4
            AND
            lower(pg_get_indexdef(i.indexrelid)) ~
              'using btree \(last_checked_at( asc)? nulls first, last_seen_at desc, card_id, card_language\)'
          WHEN 'tcg_price_history_refresh_targets_seen_idx' THEN
            i.indnatts = 1 AND i.indnkeyatts = 1
            AND
            lower(pg_get_indexdef(i.indexrelid)) ~
              'using btree \(last_seen_at\)'
          ELSE false
        END
      ), false)
      FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class index_relation ON index_relation.oid = i.indexrelid
      JOIN pg_catalog.pg_class table_relation ON table_relation.oid = i.indrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = table_relation.relnamespace
      JOIN pg_catalog.pg_am am ON am.oid = index_relation.relam
      WHERE n.nspname = 'public'
        AND table_relation.relname = 'tcg_price_history_refresh_targets'
        AND index_relation.relname IN (
          'tcg_price_history_refresh_targets_due_idx',
          'tcg_price_history_refresh_targets_seen_idx'
        )
    )
  )::text"""

CONTRACT_0009_FLAG_ALLOWLIST = (
    'refresh_targets_table_exists',
    'refresh_targets_relation_contract_ok',
    'refresh_targets_columns_contract_ok',
    'refresh_targets_primary_key_contract_ok',
    'refresh_targets_check_constraints_present_and_valid',
    'refresh_targets_indexes_contract_ok'
)

CONTRACT_0013_SELECT = r"""SELECT json_build_object(
    'qualified_table_exists', to_regclass('public.tcg_price_history_qualified') IS NOT NULL,
    'qualified_relation_contract_ok', (
      coalesce((SELECT c.relkind = 'r' AND c.relpersistence = 'p'
        AND NOT c.relrowsecurity AND NOT c.relforcerowsecurity AND NOT c.relispartition
        AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_attribute a
          JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
          WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
            AND a.attcollation <> 0 AND a.attcollation <> t.typcollation
        )
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_description d
          WHERE d.classoid = 'pg_catalog.pg_class'::regclass AND d.objoid = c.oid AND d.objsubid > 0)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
          WHERE t.tgrelid = c.oid AND NOT t.tgisinternal)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_rewrite r
          WHERE r.ev_class = c.oid AND r.rulename <> '_RETURN')
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i
          WHERE i.inhrelid = c.oid OR i.inhparent = c.oid)
      FROM pg_catalog.pg_class c WHERE c.oid = to_regclass('public.tcg_price_history_qualified')), false)
    ),
    'qualified_columns_contract_ok', (
      SELECT count(*) = 15 AND coalesce(bool_and(CASE column_name
        WHEN 'id' THEN ordinal_position = 1 AND data_type = 'bigint' AND is_nullable = 'NO'
          AND column_default = 'nextval(''tcg_price_history_qualified_id_seq''::regclass)' AND is_generated = 'NEVER'
        WHEN 'card_id' THEN ordinal_position = 2 AND data_type = 'text' AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER'
        WHEN 'set_id' THEN ordinal_position = 3 AND data_type = 'text' AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER'
        WHEN 'card_language' THEN ordinal_position = 4 AND data_type = 'text' AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER'
        WHEN 'cardmarket_product_id' THEN ordinal_position = 5 AND data_type = 'integer' AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER'
        WHEN 'variant' THEN ordinal_position = 6 AND data_type = 'text' AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER'
        WHEN 'market_language_scope' THEN ordinal_position = 7 AND data_type = 'text' AND is_nullable = 'NO' AND column_default = '''aggregate''::text' AND is_generated = 'NEVER'
        WHEN 'condition_scope' THEN ordinal_position = 8 AND data_type = 'text' AND is_nullable = 'NO' AND column_default = '''aggregate''::text' AND is_generated = 'NEVER'
        WHEN 'source' THEN ordinal_position = 9 AND data_type = 'text' AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER'
        WHEN 'metric' THEN ordinal_position = 10 AND data_type = 'text' AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER'
        WHEN 'currency' THEN ordinal_position = 11 AND data_type = 'character' AND character_maximum_length = 3 AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER'
        WHEN 'value' THEN ordinal_position = 12 AND data_type = 'numeric' AND numeric_precision = 12 AND numeric_scale = 4 AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER'
        WHEN 'source_observed_at' THEN ordinal_position = 13 AND data_type = 'timestamp with time zone' AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER'
        WHEN 'source_day' THEN ordinal_position = 14 AND data_type = 'date' AND is_nullable = 'YES' AND column_default IS NULL
          AND is_generated = 'ALWAYS' AND generation_expression = '((source_observed_at AT TIME ZONE ''UTC''::text))::date'
        WHEN 'collected_at' THEN ordinal_position = 15 AND data_type = 'timestamp with time zone' AND is_nullable = 'NO' AND column_default = 'now()' AND is_generated = 'NEVER'
        ELSE false END), false)
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'tcg_price_history_qualified'
    ),
    'qualified_constraints_contract_ok', (
      SELECT count(*) = 13 AND coalesce(bool_and(c.convalidated AND NOT c.condeferrable AND NOT c.condeferred AND CASE c.conname
        WHEN 'tcg_price_history_qualified_card_id_card_language_cardmarke_key' THEN c.contype = 'u' AND pg_get_constraintdef(c.oid, true) = 'UNIQUE (card_id, card_language, cardmarket_product_id, set_id, variant, source, metric, currency, source_day)'
        WHEN 'tcg_price_history_qualified_card_id_check' THEN c.contype = 'c' AND pg_get_constraintdef(c.oid, true) = 'CHECK (char_length(card_id) >= 1 AND char_length(card_id) <= 128)'
        WHEN 'tcg_price_history_qualified_card_language_check' THEN c.contype = 'c' AND pg_get_constraintdef(c.oid, true) = 'CHECK (card_language = ANY (ARRAY[''en''::text, ''fr''::text, ''es''::text, ''it''::text, ''pt''::text, ''pt-br''::text, ''pt-pt''::text, ''de''::text, ''nl''::text, ''pl''::text, ''ru''::text, ''ja''::text, ''ko''::text, ''zh-tw''::text, ''id''::text, ''th''::text, ''zh-cn''::text]))'
        WHEN 'tcg_price_history_qualified_cardmarket_product_id_check' THEN c.contype = 'c' AND pg_get_constraintdef(c.oid, true) = 'CHECK (cardmarket_product_id > 0)'
        WHEN 'tcg_price_history_qualified_condition_scope_check' THEN c.contype = 'c' AND pg_get_constraintdef(c.oid, true) = 'CHECK (condition_scope = ''aggregate''::text)'
        WHEN 'tcg_price_history_qualified_currency_check' THEN c.contype = 'c' AND pg_get_constraintdef(c.oid, true) = 'CHECK (currency = ''EUR''::bpchar)'
        WHEN 'tcg_price_history_qualified_market_language_scope_check' THEN c.contype = 'c' AND pg_get_constraintdef(c.oid, true) = 'CHECK (market_language_scope = ''aggregate''::text)'
        WHEN 'tcg_price_history_qualified_metric_check' THEN c.contype = 'c' AND pg_get_constraintdef(c.oid, true) = 'CHECK (metric = ''trend''::text)'
        WHEN 'tcg_price_history_qualified_pkey' THEN c.contype = 'p' AND pg_get_constraintdef(c.oid, true) = 'PRIMARY KEY (id)'
        WHEN 'tcg_price_history_qualified_set_id_check' THEN c.contype = 'c' AND pg_get_constraintdef(c.oid, true) = 'CHECK (char_length(set_id) >= 1 AND char_length(set_id) <= 80)'
        WHEN 'tcg_price_history_qualified_source_check' THEN c.contype = 'c' AND pg_get_constraintdef(c.oid, true) = 'CHECK (source = ''tcgdex-cardmarket''::text)'
        WHEN 'tcg_price_history_qualified_value_check' THEN c.contype = 'c' AND pg_get_constraintdef(c.oid, true) = 'CHECK (value > 0::numeric)'
        WHEN 'tcg_price_history_qualified_variant_check' THEN c.contype = 'c' AND pg_get_constraintdef(c.oid, true) = 'CHECK (variant = ANY (ARRAY[''normal''::text, ''holo''::text, ''reverse''::text]))'
        ELSE false END), false)
      FROM pg_catalog.pg_constraint c WHERE c.conrelid = to_regclass('public.tcg_price_history_qualified')
    ),
    'qualified_indexes_contract_ok', (
      SELECT count(*) = 4 AND coalesce(bool_and(i.indisvalid AND i.indisready AND i.indislive AND CASE ix.relname
        WHEN 'tcg_price_history_qualified_card_id_card_language_cardmarke_key' THEN pg_get_indexdef(i.indexrelid) = 'CREATE UNIQUE INDEX tcg_price_history_qualified_card_id_card_language_cardmarke_key ON public.tcg_price_history_qualified USING btree (card_id, card_language, cardmarket_product_id, set_id, variant, source, metric, currency, source_day)'
        WHEN 'tcg_price_history_qualified_collected_at_idx' THEN pg_get_indexdef(i.indexrelid) = 'CREATE INDEX tcg_price_history_qualified_collected_at_idx ON public.tcg_price_history_qualified USING btree (collected_at)'
        WHEN 'tcg_price_history_qualified_pkey' THEN pg_get_indexdef(i.indexrelid) = 'CREATE UNIQUE INDEX tcg_price_history_qualified_pkey ON public.tcg_price_history_qualified USING btree (id)'
        WHEN 'tcg_price_history_qualified_series_idx' THEN pg_get_indexdef(i.indexrelid) = 'CREATE INDEX tcg_price_history_qualified_series_idx ON public.tcg_price_history_qualified USING btree (card_id, card_language, variant, source_day DESC)'
        ELSE false END), false)
      FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class ix ON ix.oid = i.indexrelid
      WHERE i.indrelid = to_regclass('public.tcg_price_history_qualified')
    ),
    'qualified_comment_contract_ok', coalesce(obj_description(to_regclass('public.tcg_price_history_qualified'), 'pg_class') =
      'Qualified daily TCGdex/Cardmarket trend observations' || chr(59) || ' source quotes aggregate market language and card condition.', false),
    'qualified_sequence_contract_ok', (
      CASE WHEN NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c
        WHERE c.oid = to_regclass('public.tcg_price_history_qualified') AND c.relkind = 'r') THEN false
      WHEN NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
        WHERE a.attrelid = to_regclass('public.tcg_price_history_qualified')
          AND a.attname = 'id' AND a.attnum > 0 AND NOT a.attisdropped) THEN false
      ELSE pg_get_serial_sequence('public.tcg_price_history_qualified', 'id') = 'public.tcg_price_history_qualified_id_seq'
        AND EXISTS (
          SELECT 1 FROM pg_catalog.pg_class s
          JOIN pg_catalog.pg_sequence q ON q.seqrelid = s.oid
          WHERE s.oid = to_regclass('public.tcg_price_history_qualified_id_seq')
            AND q.seqtypid = 'pg_catalog.int8'::regtype AND q.seqstart = 1 AND q.seqincrement = 1
            AND q.seqmin = 1 AND q.seqmax = 9223372036854775807 AND q.seqcache = 1 AND NOT q.seqcycle
        ) END
    ),
    'share_table_exists', to_regclass('public.tcg_collection_shares') IS NOT NULL,
    'share_relation_contract_ok', (
      coalesce((SELECT c.relkind = 'r' AND c.relpersistence = 'p'
        AND NOT c.relrowsecurity AND NOT c.relforcerowsecurity AND NOT c.relispartition
        AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_attribute a
          JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
          WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
            AND a.attcollation <> 0 AND a.attcollation <> t.typcollation
        )
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_description d
          WHERE d.classoid = 'pg_catalog.pg_class'::regclass AND d.objoid = c.oid AND d.objsubid > 0)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t WHERE t.tgrelid = c.oid AND NOT t.tgisinternal)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_rewrite r WHERE r.ev_class = c.oid AND r.rulename <> '_RETURN')
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhrelid = c.oid OR i.inhparent = c.oid)
      FROM pg_catalog.pg_class c WHERE c.oid = to_regclass('public.tcg_collection_shares')), false)
    ),
    'share_columns_contract_ok', (
      SELECT count(*) = 7 AND coalesce(bool_and(CASE column_name
        WHEN 'user_id' THEN ordinal_position = 1 AND data_type = 'uuid' AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER'
        WHEN 'collection_id' THEN ordinal_position = 2 AND data_type = 'uuid' AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER'
        WHEN 'token_hash' THEN ordinal_position = 3 AND data_type = 'text' AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER'
        WHEN 'show_quantities' THEN ordinal_position = 4 AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false' AND is_generated = 'NEVER'
        WHEN 'show_prices' THEN ordinal_position = 5 AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false' AND is_generated = 'NEVER'
        WHEN 'created_at' THEN ordinal_position = 6 AND data_type = 'timestamp with time zone' AND is_nullable = 'NO' AND column_default = 'now()' AND is_generated = 'NEVER'
        WHEN 'updated_at' THEN ordinal_position = 7 AND data_type = 'timestamp with time zone' AND is_nullable = 'NO' AND column_default = 'now()' AND is_generated = 'NEVER'
        ELSE false END), false)
      FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'tcg_collection_shares'
    ),
    'share_constraints_contract_ok', (
      SELECT count(*) = 4 AND coalesce(bool_and(c.convalidated AND NOT c.condeferrable AND NOT c.condeferred AND CASE c.conname
        WHEN 'tcg_collection_shares_pkey' THEN c.contype = 'p' AND pg_get_constraintdef(c.oid, true) = 'PRIMARY KEY (user_id, collection_id)'
        WHEN 'tcg_collection_shares_token_hash_check' THEN c.contype = 'c' AND pg_get_constraintdef(c.oid, true) = 'CHECK (token_hash ~ ''^[0-9a-f]{64}$''::text)'
        WHEN 'tcg_collection_shares_token_hash_key' THEN c.contype = 'u' AND pg_get_constraintdef(c.oid, true) = 'UNIQUE (token_hash)'
        WHEN 'tcg_collection_shares_user_id_fkey' THEN c.contype = 'f' AND pg_get_constraintdef(c.oid, true) = 'FOREIGN KEY (user_id) REFERENCES app.users(id) ON DELETE CASCADE'
        ELSE false END), false)
      FROM pg_catalog.pg_constraint c WHERE c.conrelid = to_regclass('public.tcg_collection_shares')
    ),
    'share_indexes_contract_ok', (
      SELECT count(*) = 2 AND coalesce(bool_and(i.indisvalid AND i.indisready AND i.indislive AND CASE ix.relname
        WHEN 'tcg_collection_shares_pkey' THEN pg_get_indexdef(i.indexrelid) = 'CREATE UNIQUE INDEX tcg_collection_shares_pkey ON public.tcg_collection_shares USING btree (user_id, collection_id)'
        WHEN 'tcg_collection_shares_token_hash_key' THEN pg_get_indexdef(i.indexrelid) = 'CREATE UNIQUE INDEX tcg_collection_shares_token_hash_key ON public.tcg_collection_shares USING btree (token_hash)'
        ELSE false END), false)
      FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class ix ON ix.oid = i.indexrelid
      WHERE i.indrelid = to_regclass('public.tcg_collection_shares')
    ),
    'share_comment_contract_ok', coalesce(obj_description(to_regclass('public.tcg_collection_shares'), 'pg_class') =
      'Owner-controlled unlisted read-only links for one custom TCG binder' || chr(59) || ' stores only token hashes and opt-in fields.', false)
  )::text"""

CONTRACT_0013_FLAG_ALLOWLIST = (
    'qualified_table_exists', 'qualified_relation_contract_ok',
    'qualified_columns_contract_ok', 'qualified_constraints_contract_ok',
    'qualified_indexes_contract_ok', 'qualified_comment_contract_ok',
    'qualified_sequence_contract_ok', 'share_table_exists',
    'share_relation_contract_ok', 'share_columns_contract_ok',
    'share_constraints_contract_ok', 'share_indexes_contract_ok',
    'share_comment_contract_ok',
)

CONTRACT_FLAG_ALLOWLIST = {

    'migration_0003': CONTRACT_0003_FLAG_ALLOWLIST,

    'migration_0007': CONTRACT_0007_FLAG_ALLOWLIST,

    'migration_0009': CONTRACT_0009_FLAG_ALLOWLIST,

    'migration_0013': CONTRACT_0013_FLAG_ALLOWLIST,

}

CONTRACT_QUERY_PLAN = (
    ("migration_0003", "contract_0003", CONTRACT_0003_SELECT),
    ("migration_0007", "contract_0007", CONTRACT_0007_SELECT),
    ("migration_0009", "contract_0009", CONTRACT_0009_SELECT),
    ("migration_0013", "contract_0013", CONTRACT_0013_SELECT),
)

REGISTRY_SELECT = r"""SELECT json_build_object('candidates', json_build_array(
    json_build_object(
      'registry', 'supabase_migrations.schema_migrations',
      'exists', to_regclass('supabase_migrations.schema_migrations') IS NOT NULL,
      'is_table', EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class c
        WHERE c.oid = to_regclass('supabase_migrations.schema_migrations')
          AND c.relkind IN ('r', 'p')
      ),
      'has_version', EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = to_regclass('supabase_migrations.schema_migrations')
          AND attname = 'version' AND attnum > 0 AND NOT attisdropped
      ),
      'has_name', EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = to_regclass('supabase_migrations.schema_migrations')
          AND attname = 'name' AND attnum > 0 AND NOT attisdropped
      ),
      'has_statements', EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = to_regclass('supabase_migrations.schema_migrations')
          AND attname = 'statements' AND attnum > 0 AND NOT attisdropped
      ),
      'version_type_ok', EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'supabase_migrations'
          AND table_name = 'schema_migrations'
          AND column_name = 'version'
          AND data_type = 'text'
          AND is_nullable = 'NO'
      ),
      'name_type_ok', EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'supabase_migrations'
          AND table_name = 'schema_migrations'
          AND column_name = 'name'
          AND data_type = 'text'
      ),
      'statements_type_ok', EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'supabase_migrations'
          AND table_name = 'schema_migrations'
          AND column_name = 'statements'
          AND data_type = 'ARRAY'
          AND udt_name = '_text'
      ),
      'version_primary_key_ok', EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint c
        WHERE c.conrelid = to_regclass('supabase_migrations.schema_migrations')
          AND c.contype = 'p'
          AND ARRAY(
            SELECT a.attname::text
            FROM unnest(c.conkey) WITH ORDINALITY AS key(attnum, ordinality)
            JOIN pg_catalog.pg_attribute a
              ON a.attrelid = c.conrelid AND a.attnum = key.attnum
            ORDER BY key.ordinality
          ) = ARRAY['version']::text[]
      ),
      'exact_columns_ok', (
        SELECT count(*) = 3
          AND coalesce(bool_and(column_name IN ('version', 'name', 'statements')), false)
        FROM information_schema.columns
        WHERE table_schema = 'supabase_migrations'
          AND table_name = 'schema_migrations'
      )
    ),
    json_build_object(
      'registry', 'drizzle.__drizzle_migrations',
      'exists', to_regclass('drizzle.__drizzle_migrations') IS NOT NULL,
      'is_table', EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        WHERE c.oid = to_regclass('drizzle.__drizzle_migrations')
          AND c.relkind IN ('r', 'p')
      ),
      'has_created_at', EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = to_regclass('drizzle.__drizzle_migrations')
          AND attname = 'created_at' AND attnum > 0 AND NOT attisdropped
      ),
      'has_id', EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = to_regclass('drizzle.__drizzle_migrations')
          AND attname = 'id' AND attnum > 0 AND NOT attisdropped
      ),
      'has_hash', EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = to_regclass('drizzle.__drizzle_migrations')
          AND attname = 'hash' AND attnum > 0 AND NOT attisdropped
      ),
      'id_type_ok', EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'drizzle'
          AND table_name = '__drizzle_migrations'
          AND column_name = 'id'
          AND data_type = 'integer'
          AND is_nullable = 'NO'
      ),
      'hash_type_ok', EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'drizzle'
          AND table_name = '__drizzle_migrations'
          AND column_name = 'hash'
          AND data_type = 'text'
          AND is_nullable = 'NO'
      ),
      'created_at_type_ok', EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'drizzle'
          AND table_name = '__drizzle_migrations'
          AND column_name = 'created_at'
          AND data_type = 'bigint'
      ),
      'id_primary_key_ok', EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint c
        WHERE c.conrelid = to_regclass('drizzle.__drizzle_migrations')
          AND c.contype = 'p'
          AND ARRAY(
            SELECT a.attname::text
            FROM unnest(c.conkey) WITH ORDINALITY AS key(attnum, ordinality)
            JOIN pg_catalog.pg_attribute a
              ON a.attrelid = c.conrelid AND a.attnum = key.attnum
            ORDER BY key.ordinality
          ) = ARRAY['id']::text[]
      ),
      'exact_columns_ok', (
        SELECT count(*) = 3
          AND coalesce(bool_and(column_name IN ('id', 'hash', 'created_at')), false)
        FROM information_schema.columns
        WHERE table_schema = 'drizzle'
          AND table_name = '__drizzle_migrations'
      )
    ),
    json_build_object(
      'registry', 'public.__drizzle_migrations',
      'exists', to_regclass('public.__drizzle_migrations') IS NOT NULL,
      'is_table', EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        WHERE c.oid = to_regclass('public.__drizzle_migrations')
          AND c.relkind IN ('r', 'p')
      ),
      'has_created_at', EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = to_regclass('public.__drizzle_migrations')
          AND attname = 'created_at' AND attnum > 0 AND NOT attisdropped
      ),
      'has_id', EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = to_regclass('public.__drizzle_migrations')
          AND attname = 'id' AND attnum > 0 AND NOT attisdropped
      ),
      'has_hash', EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = to_regclass('public.__drizzle_migrations')
          AND attname = 'hash' AND attnum > 0 AND NOT attisdropped
      ),
      'id_type_ok', EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = '__drizzle_migrations'
          AND column_name = 'id'
          AND data_type = 'integer'
          AND is_nullable = 'NO'
      ),
      'hash_type_ok', EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = '__drizzle_migrations'
          AND column_name = 'hash'
          AND data_type = 'text'
          AND is_nullable = 'NO'
      ),
      'created_at_type_ok', EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = '__drizzle_migrations'
          AND column_name = 'created_at'
          AND data_type = 'bigint'
      ),
      'id_primary_key_ok', EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint c
        WHERE c.conrelid = to_regclass('public.__drizzle_migrations')
          AND c.contype = 'p'
          AND ARRAY(
            SELECT a.attname::text
            FROM unnest(c.conkey) WITH ORDINALITY AS key(attnum, ordinality)
            JOIN pg_catalog.pg_attribute a
              ON a.attrelid = c.conrelid AND a.attnum = key.attnum
            ORDER BY key.ordinality
          ) = ARRAY['id']::text[]
      ),
      'exact_columns_ok', (
        SELECT count(*) = 3
          AND coalesce(bool_and(column_name IN ('id', 'hash', 'created_at')), false)
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = '__drizzle_migrations'
      )
    )
  ))::text"""

HISTORY_SELECTS = {
    "supabase_migrations.schema_migrations": """SELECT json_build_object(
      'registry', 'supabase_migrations.schema_migrations',
      'row_count', (SELECT count(*)::bigint FROM supabase_migrations.schema_migrations)
    )::text""",
    "drizzle.__drizzle_migrations": """SELECT json_build_object(
      'registry', 'drizzle.__drizzle_migrations',
      'row_count', (SELECT count(*)::bigint FROM drizzle.__drizzle_migrations)
    )::text""",
    "public.__drizzle_migrations": """SELECT json_build_object(
      'registry', 'public.__drizzle_migrations',
      'row_count', (SELECT count(*)::bigint FROM public.__drizzle_migrations)
    )::text""",
}


def pgpass_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace(":", "\\:")


def psql_environment(config: ConnectionConfig, passfile: Path, *, sslmode: str) -> dict[str, str]:
    """Build a small allowlisted libpq environment without startup options."""
    return {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "HOME": os.environ.get("HOME", "/home/runner"),
        "PGHOST": config.host,
        "PGPORT": str(config.port),
        "PGDATABASE": config.database,
        "PGUSER": config.username,
        "PGPASSFILE": str(passfile),
        "PGSSLMODE": sslmode,
        "PGSSLROOTCERT": "/etc/ssl/certs/ca-certificates.crt",
    }


def run_read_only_query(sql: str, stage: str, env: dict[str, str], *, timeout: int = 35) -> dict[str, object]:
    phase = stage if stage in DIAGNOSTIC_PHASES else {
        "tls": "backend_tls_observation",
        "read_only": "read_only_transaction",
        "minimal": "minimal_query",
        "registry": "migration_registry",
    }.get(stage, "unexpected")
    try:
        result = subprocess.run(
            [
                "psql", "--no-psqlrc", "--no-password",
                "--set=ON_ERROR_STOP=1", "--set=VERBOSITY=sqlstate",
                "--tuples-only", "--no-align", "--quiet",
            ],
            input=sql,
            text=True,
            capture_output=True,
            env=env,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired:
        raise DiagnosticFailure("timeout", phase=phase) from None
    except OSError:
        raise DiagnosticFailure("unexpected", phase=phase) from None

    if result.returncode != 0:
        category, safe_state = classify_psql_failure(result.stderr, stage)
        raise DiagnosticFailure(
            category,
            safe_state,
            phase=phase,
            server_responded=safe_state is not None or category in {"startup_parameter", "auth"},
        )

    try:
        lines = [line.strip() for line in result.stdout.splitlines() if line.strip()]
        if len(lines) != 2 or lines[0].lower() not in {"t", "true"}:
            raise ValueError
        response = json.loads(lines[1])
        if not isinstance(response, dict):
            raise ValueError
        return response
    except (TypeError, ValueError, json.JSONDecodeError):
        raise DiagnosticFailure("parsing", phase=phase, server_responded=True) from None


def write_passfile(config: ConnectionConfig, passfile: Path) -> None:
    line = ":".join(pgpass_escape(value) for value in (
        config.host, str(config.port), config.database, config.username, config.password,
    ))
    passfile.write_text(line + "\n", encoding="utf-8")
    passfile.chmod(0o600)


def validated_contract(contract_name: str, value: object) -> dict[str, bool]:
    expected_flags = CONTRACT_FLAG_ALLOWLIST.get(contract_name)
    if expected_flags is None:
        raise DiagnosticFailure("parsing")
    if not isinstance(value, dict):
        raise DiagnosticFailure("parsing")
    if set(value) != set(expected_flags) or not all(type(value[key]) is bool for key in expected_flags):
        raise DiagnosticFailure("parsing")
    return {key: value[key] for key in expected_flags}


def run_contract_steps(
    execute_query: Callable[[str, str], dict[str, object]],
) -> dict[str, ContractStageResult]:
    """Run each migration contract independently and retain per-stage failures."""
    results: dict[str, ContractStageResult] = {}
    for contract_name, stage_name, query in CONTRACT_QUERY_PLAN:
        try:
            response = execute_query(read_only_transaction(query), stage_name)
            flags = validated_contract(contract_name, response)
            results[contract_name] = ContractStageResult(flags=flags)
        except DiagnosticFailure as error:
            category = error.category if error.category in ERROR_CATEGORIES else "unexpected"
            sqlstate = error.sqlstate if error.sqlstate and re.fullmatch(r"[0-9A-Z]{5}", error.sqlstate) else None
            results[contract_name] = ContractStageResult(
                failure_category=category,
                failure_sqlstate=sqlstate,
                failure_phase=stage_name if stage_name in DIAGNOSTIC_PHASES else "unexpected",
            )
        except Exception:
            results[contract_name] = ContractStageResult(
                failure_category="unexpected",
                failure_phase=stage_name if stage_name in DIAGNOSTIC_PHASES else "unexpected",
            )
    return results


def validated_registry_candidates(value: object) -> dict[str, dict[str, bool]]:
    if not isinstance(value, list):
        raise DiagnosticFailure("parsing")
    candidates: dict[str, dict[str, bool]] = {}
    for candidate in value:
        if not isinstance(candidate, dict):
            raise DiagnosticFailure("parsing")
        registry = candidate.get("registry")
        if registry not in ALLOWED_REGISTRIES or registry in candidates:
            raise DiagnosticFailure("parsing")
        required = ("exists", "is_table", *ALLOWED_REGISTRIES[registry])
        if set(candidate) != {"registry", *required} or not all(type(candidate[key]) is bool for key in required):
            raise DiagnosticFailure("parsing")
        candidates[registry] = {key: candidate[key] for key in required}
    if set(candidates) != set(ALLOWED_REGISTRIES):
        raise DiagnosticFailure("parsing")
    return candidates


def _yes_no_unknown(value: Optional[bool], yes: str, no: str, unknown: str) -> str:
    if value is True:
        return yes
    if value is False:
        return no
    return unknown


def render_url_preflight(url: UrlDiagnostics) -> str:
    """Render only non-sensitive URL parsing flags before any connection attempt."""
    return json.dumps({"url_preflight": url.as_dict()}, sort_keys=True)


def render_report(progress: DiagnosticProgress) -> str:
    """Render only allowlisted labels, booleans, counts and SQLSTATE values."""
    lines = [
        "### Diagnostic Neon — lecture seule",
        "",
        "URL valid: " + _yes_no_unknown(progress.url.url_valid, "yes", "no", "unknown"),
        "URL startup options: " + _yes_no_unknown(
            progress.url.startup_options_present, "present", "absent", "unknown"
        ),
        "Pooler endpoint: " + _yes_no_unknown(
            progress.url.pooler_endpoint, "yes", "no", "unknown"
        ),
        "Direct endpoint: " + _yes_no_unknown(
            progress.url.direct_endpoint, "yes", "no", "unknown"
        ),
        "Client TLS verified by sslmode=verify-full: " + _yes_no_unknown(
            progress.client_tls_verified, "yes", "no", "not established"
        ),
        "Backend TLS observed by pg_stat_ssl: " + _yes_no_unknown(
            progress.backend_tls, "yes", "no", "not queried"
        ),
        "Transaction read only: " + _yes_no_unknown(
            progress.transaction_read_only, "yes", "no", "not checked"
        ),
        "Minimal query: " + _yes_no_unknown(
            progress.minimal_query_ok, "passed", "failed", "not run"
        ),
        f"Phase: {progress.phase if progress.phase in DIAGNOSTIC_PHASES else 'unexpected'}",
    ]
    if progress.failure_category:
        category = progress.failure_category if progress.failure_category in ERROR_CATEGORIES else "unexpected"
        suffix = f"; SQLSTATE={progress.sqlstate}" if progress.sqlstate else ""
        lines.append(f"Failure: category={category}{suffix}")
    sections = (
        ("migration_0003", "#### Migration 0003 — collection_state"),
        ("migration_0007", "#### Migrations 0007 — public API and multi-product exchanges"),
        ("migration_0009", "#### Migration 0009 — price history refresh targets"),
        ("migration_0013", "#### Migrations 0008/0010 — qualified prices and collection shares"),
    )
    for migration, heading in sections:
        if migration not in progress.contracts:
            continue
        lines.extend(["", heading])
        outcome = progress.contracts[migration]
        if outcome.flags is None:
            category = outcome.failure_category if outcome.failure_category in ERROR_CATEGORIES else "unexpected"
            sqlstate = outcome.failure_sqlstate
            suffix = f" SQLSTATE={sqlstate}" if sqlstate else ""
            phase = outcome.failure_phase if outcome.failure_phase in DIAGNOSTIC_PHASES else "unexpected"
            lines.append(f"- Contract query failed: phase={phase}; category={category}{suffix}")
            continue
        for key, value in outcome.flags.items():
            lines.append(f"- {key}: {'conformant' if value else 'absent or different'}")
    if progress.registries:
        lines.extend(["", "#### Migration registry"])
        for registry in ALLOWED_REGISTRIES:
            if registry not in progress.registries:
                continue
            info = progress.registries[registry]
            exists = info["exists"] is True
            shape_ok = info["shape_ok"] is True
            row_count = info.get("row_count")
            suffix = f"; entries={row_count}" if type(row_count) is int else ""
            lines.append(
                f"- {registry}: {'compatible' if exists and shape_ok else 'absent or incompatible'}{suffix}"
            )
    lines.extend([
        "",
        "No application records were returned. The report contains only allowlisted checks and aggregate migration counts.",
        "Limit: registry counts do not prove applied migration IDs or order on Neon, or migration idempotence.",
    ])
    return "\n".join(lines) + "\n"


def _apply_stage_failure(progress: DiagnosticProgress, error: DiagnosticFailure, phase: str) -> None:
    safe_phase = phase if phase in DIAGNOSTIC_PHASES else "unexpected"
    server_responded = error.server_responded or error.sqlstate is not None
    if safe_phase == "backend_tls_observation":
        if server_responded:
            progress.client_tls_verified = True
            if error.category in {"startup_parameter", "auth"}:
                safe_phase = "client_connection"
        else:
            if error.category == "tls":
                progress.client_tls_verified = False
                safe_phase = "client_tls_verification"
            else:
                safe_phase = "client_connection"
    progress.apply_failure(DiagnosticFailure(
        error.category,
        error.sqlstate,
        phase=safe_phase,
        server_responded=server_responded,
        url_diagnostics=error.url_diagnostics,
    ))


def _run_diagnostic_queries(
    progress: DiagnosticProgress,
    execute_query: Callable[[str, str], dict[str, object]],
) -> bool:
    def execute(sql: str, phase: str) -> dict[str, object]:
        progress.phase = phase
        try:
            query = sql if sql.lstrip().upper().startswith("BEGIN READ ONLY;") else read_only_transaction(sql)
            return execute_query(query, phase)
        except DiagnosticFailure as error:
            _apply_stage_failure(progress, error, phase)
            raise
        except Exception:
            error = DiagnosticFailure("unexpected", phase=phase)
            _apply_stage_failure(progress, error, phase)
            raise error from None

    try:
        tls = execute(TLS_SELECT, "backend_tls_observation")
        if set(tls) != {"tls_active"} or type(tls["tls_active"]) is not bool:
            raise DiagnosticFailure("parsing", phase="backend_tls_observation", server_responded=True)
        progress.client_tls_verified = True
        progress.backend_tls = tls["tls_active"]

        transaction = execute(READ_ONLY_SELECT, "read_only_transaction")
        if set(transaction) != {"transaction_read_only"} or type(transaction["transaction_read_only"]) is not bool:
            raise DiagnosticFailure("parsing", phase="read_only_transaction", server_responded=True)
        progress.transaction_read_only = transaction["transaction_read_only"]
        if progress.transaction_read_only is not True:
            raise DiagnosticFailure("unexpected", phase="read_only_transaction", server_responded=True)

        minimal = execute(MINIMAL_SELECT, "minimal_query")
        if set(minimal) != {"minimal_query_ok"} or type(minimal["minimal_query_ok"]) is not bool:
            raise DiagnosticFailure("parsing", phase="minimal_query", server_responded=True)
        progress.minimal_query_ok = minimal["minimal_query_ok"]
        if progress.minimal_query_ok is not True:
            raise DiagnosticFailure("unexpected", phase="minimal_query", server_responded=True)

        progress.contracts = run_contract_steps(execute)
        failed_contracts = [
            outcome for outcome in progress.contracts.values() if outcome.flags is None
        ]

        progress.phase = "migration_registry"
        candidates_result = execute(REGISTRY_SELECT, "migration_registry")
        candidates = validated_registry_candidates(candidates_result.get("candidates"))
        for registry, shape in candidates.items():
            compatible = shape["exists"] and shape["is_table"] and all(
                shape[field] for field in ALLOWED_REGISTRIES[registry]
            )
            result: dict[str, object] = {
                "exists": shape["exists"],
                "shape_ok": compatible,
            }
            if compatible:
                count_result = execute(HISTORY_SELECTS[registry], "migration_registry")
                if set(count_result) != {"registry", "row_count"} or count_result["registry"] != registry:
                    raise DiagnosticFailure("parsing", phase="migration_registry", server_responded=True)
                count = count_result["row_count"]
                if type(count) is not int or count < 0:
                    raise DiagnosticFailure("parsing", phase="migration_registry", server_responded=True)
                result["row_count"] = count
            progress.registries[registry] = result

        if failed_contracts:
            first = failed_contracts[0]
            progress.phase = first.failure_phase or "unexpected"
            progress.failure_category = first.failure_category or "unexpected"
            progress.sqlstate = first.failure_sqlstate
            return True
        progress.phase = "complete"
        return False
    except DiagnosticFailure as error:
        _apply_stage_failure(progress, error, progress.phase)
        return True
    except Exception:
        _apply_stage_failure(
            progress,
            DiagnosticFailure("unexpected", phase=progress.phase),
            progress.phase,
        )
        return True


def run_diagnostic(
    raw_url: str,
    *,
    query_runner: Optional[Callable[[str, str], dict[str, object]]] = None,
    on_url_validated: Optional[Callable[[DiagnosticProgress], None]] = None,
) -> tuple[DiagnosticProgress, bool]:
    """Return a safe partial report even when validation or a later query fails."""
    progress = DiagnosticProgress()
    try:
        config, url_status = inspect_connection_url(raw_url)
        progress.url = url_status
    except DiagnosticFailure as error:
        if error.url_diagnostics is not None:
            progress.url = error.url_diagnostics
        progress.apply_failure(error)
        if on_url_validated is not None:
            on_url_validated(progress)
        return progress, True

    if on_url_validated is not None:
        on_url_validated(progress)
    if progress.url.startup_options_present is True:
        progress.apply_failure(DiagnosticFailure(
            "startup_parameter", phase="url_validation", url_diagnostics=progress.url
        ))
        return progress, True

    if query_runner is not None:
        failed = _run_diagnostic_queries(progress, query_runner)
        return progress, failed

    try:
        with tempfile.TemporaryDirectory(prefix="lunidex-neon-diagnostic-") as temp_dir:
            passfile = Path(temp_dir) / "pgpass"
            write_passfile(config, passfile)
            env = psql_environment(config, passfile, sslmode="verify-full")
            failed = _run_diagnostic_queries(
                progress,
                lambda sql, phase: run_read_only_query(sql, phase, env),
            )
    except DiagnosticFailure as error:
        _apply_stage_failure(progress, error, progress.phase)
        failed = True
    except Exception:
        _apply_stage_failure(
            progress, DiagnosticFailure("unexpected", phase=progress.phase), progress.phase
        )
        failed = True
    return progress, failed


def validate_preflight_target(raw_url: str, github_actions: Optional[str]) -> ConnectionConfig:
    """Accept only the fixed GitHub Actions service endpoint for fixture writes."""
    if github_actions != "true":
        raise DiagnosticFailure("parsing")
    config = parse_connection_url(raw_url, allow_localhost=True)
    if (
        config.host != "127.0.0.1"
        or config.port != 5432
        or config.database != "postgres"
        or config.username != "postgres"
        or config.password != "diagnostics-only"
    ):
        raise DiagnosticFailure("parsing")
    return config


def run_preflight(raw_url: str) -> None:
    """Exercise real SQL and the result parser against a disposable test database."""
    config = validate_preflight_target(raw_url, os.environ.get("GITHUB_ACTIONS"))
    with tempfile.TemporaryDirectory(prefix="lunidex-neon-preflight-") as temp_dir:
        passfile = Path(temp_dir) / "pgpass"
        write_passfile(config, passfile)
        env = psql_environment(config, passfile, sslmode="disable")
        # This fixture-only setup is reachable only through the localhost-only preflight path.
        setup = subprocess.run(
            [
                "psql", "--no-psqlrc", "--no-password",
                "--set=ON_ERROR_STOP=1", "--set=VERBOSITY=sqlstate", "--quiet",
            ],
            input="""DROP TABLE IF EXISTS public.__drizzle_migrations;
CREATE TABLE public.__drizzle_migrations (
  id integer PRIMARY KEY,
  hash text NOT NULL,
  created_at bigint NOT NULL
);
INSERT INTO public.__drizzle_migrations (id, hash, created_at)
VALUES (1, 'synthetic-fixture-only', 1);
""",
            text=True,
            capture_output=True,
            env=env,
            timeout=15,
            check=False,
        )
        if setup.returncode != 0:
            raise DiagnosticFailure(*classify_psql_failure(setup.stderr, "connection"))

        tls = run_read_only_query(read_only_transaction(TLS_SELECT), "tls", env)
        transaction = run_read_only_query(read_only_transaction(READ_ONLY_SELECT), "read_only", env)
        minimal = run_read_only_query(read_only_transaction(MINIMAL_SELECT), "minimal", env)
        contracts = run_contract_steps(
            lambda sql, stage: run_read_only_query(sql, stage, env)
        )
        candidates_result = run_read_only_query(
            read_only_transaction(REGISTRY_SELECT), "registry", env
        )
        candidates = validated_registry_candidates(candidates_result.get("candidates"))
        public_registry = candidates["public.__drizzle_migrations"]
        registry_count = run_read_only_query(
            read_only_transaction(HISTORY_SELECTS["public.__drizzle_migrations"]), "registry", env
        )

        if (
            set(tls) != {"tls_active"}
            or type(tls["tls_active"]) is not bool
            or transaction != {"transaction_read_only": True}
            or minimal != {"minimal_query_ok": True}
            or set(contracts) != {"migration_0003", "migration_0007", "migration_0009", "migration_0013"}
            or any(outcome.flags is None for outcome in contracts.values())
            or not public_registry["exists"]
            or not public_registry["is_table"]
            or not all(public_registry[key] for key in ALLOWED_REGISTRIES["public.__drizzle_migrations"])
            or registry_count != {"registry": "public.__drizzle_migrations", "row_count": 1}
        ):
            raise DiagnosticFailure("unexpected")
    print("preflight=passed")


def main() -> int:
    preflight = len(sys.argv) == 2 and sys.argv[1] == "--preflight"
    if len(sys.argv) > 2 or (len(sys.argv) == 2 and not preflight):
        failure = DiagnosticFailure("parsing", phase="url_validation")
    else:
        try:
            if preflight:
                test_url = os.environ.get("DIAGNOSTIC_TEST_DATABASE_URL", "")
                run_preflight(test_url)
                return 0
            raw_url = os.environ.get("MIGRATION_SOURCE_DATABASE_URL", "")
            progress, has_errors = run_diagnostic(
                raw_url,
                on_url_validated=lambda current: print(render_url_preflight(current.url)),
            )
            summary = render_report(progress)
            print(summary, end="")
            summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
            if summary_path:
                with open(summary_path, "a", encoding="utf-8") as output:
                    output.write(summary)
            return 1 if has_errors else 0
        except DiagnosticFailure as error:
            failure = error
        except Exception:
            failure = DiagnosticFailure("unexpected", phase="unexpected")

    safe = {
        "phase": failure.phase if failure.phase in DIAGNOSTIC_PHASES else "unexpected",
        "category": failure.category if failure.category in ERROR_CATEGORIES else "unexpected",
        "sqlstate": failure.sqlstate if failure.sqlstate and re.fullmatch(r"[0-9A-Z]{5}", failure.sqlstate) else None,
    }
    print(json.dumps(safe, sort_keys=True), file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
