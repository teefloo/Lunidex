import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const EXPECTED_PROJECT_ID = 'steep-leaf-93377044';
export const EXPECTED_BRANCH_ID = 'br-rough-breeze-bhn2q3r0';
export const EXPECTED_ENDPOINT_ID = 'ep-billowing-field-bhazf2me';
export const EXPECTED_AUTH_HOST = 'ep-billowing-field-bhazf2me.neonauth.c-10.eu-central-1.aws.neon.tech';
export const MASTER_SCHEMA_SHA = 'c27b24741c586fae9c4a03b244e9ac3bdefb1b40';
export const REPAIR_SCHEMA_SHA = '5c6b9fb493d9a11897ebdaa810f01dbe13855199';

// These expected host identifiers were supplied for the isolated test target.
// The runner compares them at runtime; it does not independently query Neon
// control-plane project/branch metadata.
export const MIGRATION_FILES = [
  '0001_lunidex_app.sql',
  '0002_battle_rooms_cascade.sql',
  '0003_tcg_collection_languages.sql',
  '0004_tcg_collection_variants.sql',
  '0005_tcg_sealed_portfolio.sql',
  '0006_tcg_sealed_exchanges.sql',
  '0007_public_api.sql',
  '0007_tcg_sealed_multi_product_exchanges.sql',
  '0008_tcg_qualified_price_history.sql',
  '0009_tcg_price_history_refresh_targets.sql',
  '0010_tcg_custom_collection_shares.sql',
  '0011_repair_tcg_collection_state_projection.sql',
  '0012_repair_tcg_price_history_refresh_targets.sql',
];

export const READINESS_EXPRESSION = `
  to_regclass('app.users') is not null
  and to_regclass('public.profiles') is not null
  and to_regclass('public.user_state') is not null
  and to_regclass('public.friend_collection_snapshots') is not null
  and to_regclass('public.tcg_price_history_refresh_targets') is not null
  and to_regclass('public.api_keys') is not null
  and to_regclass('public.api_quota_buckets') is not null
  and to_regclass('public.api_usage_daily') is not null
  and to_regclass('public.api_idempotency') is not null
  and to_regclass('public.battle_rooms') is not null
  and to_regclass('public.friendships') is not null
  and to_regclass('public.quiz_scores') is not null
  and to_regclass('public.quiz_attempts') is not null
  and to_regclass('public.tcg_price_alerts') is not null
  and to_regclass('public.tcg_sealed_portfolio_daily') is not null
  and to_regclass('public.tcg_sealed_audit') is not null
  and to_regclass('public.tcg_sealed_aliases') is not null
  and to_regclass('public.tcg_sealed_user_revisions') is not null
  and to_regclass('public.user_push_subscriptions') is not null
  and to_regclass('public.friend_directory') is not null
  and to_regclass('public.friend_deck_snapshots') is not null
  and to_regclass('public.tcg_sealed_transactions') is not null
  and to_regclass('public.tcg_sealed_allocations') is not null
  and to_regprocedure('public.physical_tcg_collection_state_count(jsonb)') is not null
  and to_regprocedure('public.tcg_collection_cards_v3(jsonb)') is not null
  and exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'friend_collection_snapshots'
      and column_name = 'collection_state' and data_type = 'jsonb' and is_nullable = 'NO'
  )
  and exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tcg_price_history_refresh_targets'
      and column_name = 'card_id' and data_type = 'text' and is_nullable = 'NO'
  )
  and exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tcg_price_history_refresh_targets'
      and column_name = 'card_language' and data_type = 'text' and is_nullable = 'NO'
  )
  and exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tcg_price_history_refresh_targets'
      and column_name = 'last_seen_at' and data_type = 'timestamp with time zone' and is_nullable = 'NO'
  )
  and exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tcg_price_history_refresh_targets'
      and column_name = 'last_checked_at' and data_type = 'timestamp with time zone' and is_nullable = 'YES'
  )
  and exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tcg_sealed_transactions'
      and column_name = 'exchange_gives' and data_type = 'jsonb'
  )
  and exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tcg_sealed_allocations'
      and column_name = 'exchange_give_index' and data_type = 'smallint'
  )
  and exists (select 1 from pg_catalog.pg_class where oid = to_regclass('public.tcg_price_history_refresh_targets_due_idx'))
  and exists (select 1 from pg_catalog.pg_class where oid = to_regclass('public.tcg_price_history_refresh_targets_seen_idx'))
`;

export function parseAndValidateTestTargets(databaseUrl, authBaseUrl, authJwksUrl) {
  let database;
  let authBase;
  let authJwks;
  try {
    database = new URL(databaseUrl);
    authBase = new URL(authBaseUrl);
    authJwks = new URL(authJwksUrl);
  } catch {
    throw new Error('test target metadata is invalid');
  }

  const endpointHost = database.hostname.split('.')[0];
  const validDatabaseHost = endpointHost === EXPECTED_ENDPOINT_ID
    || endpointHost === `${EXPECTED_ENDPOINT_ID}-pooler`;
  const validDatabaseUrl = ['postgres:', 'postgresql:'].includes(database.protocol)
    && database.hostname.endsWith('.neon.tech')
    && validDatabaseHost
    && database.username.length > 0
    && database.password.length > 0
    && database.pathname.length > 1
    && [...database.searchParams.keys()].every((key) => key === 'sslmode' || key === 'channel_binding')
    && database.searchParams.getAll('sslmode').every((mode) => mode === 'require' || mode === 'verify-full')
    && database.searchParams.getAll('channel_binding').every((mode) => mode === 'require');
  const validAuthUrl = (url) => url.protocol === 'https:'
    && url.hostname === EXPECTED_AUTH_HOST
    && !url.username
    && !url.password;

  if (!validDatabaseUrl || !validAuthUrl(authBase) || !validAuthUrl(authJwks)) {
    throw new Error('test endpoint identity check failed');
  }

  const databaseName = decodeURIComponent(database.pathname.slice(1));
  if (!databaseName) throw new Error('test database metadata is invalid');
  return {
    host: database.hostname,
    port: database.port || '5432',
    user: decodeURIComponent(database.username),
    password: decodeURIComponent(database.password),
    database: databaseName,
    ...(database.searchParams.has('channel_binding')
      ? { channelBinding: database.searchParams.get('channel_binding') }
      : {}),
  };
}

export function postgresClientEnvironment(connection) {
  return {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
    PGHOST: connection.host,
    PGPORT: connection.port,
    PGUSER: connection.user,
    PGPASSWORD: connection.password,
    PGDATABASE: connection.database,
    PGSSLMODE: 'verify-full',
    ...(connection.channelBinding ? { PGCHANNELBINDING: connection.channelBinding } : {}),
    PGCONNECT_TIMEOUT: '10',
    PGAPPNAME: 'lunidex-test-schema-check',
    ...(existsSync('/etc/ssl/certs/ca-certificates.crt')
      ? { PGSSLROOTCERT: '/etc/ssl/certs/ca-certificates.crt' }
      : {}),
  };
}

export function runPsql(connection, sql, options = {}) {
  const result = spawnSync('psql', [
    '-X', '--no-password', '--quiet', '--set=ON_ERROR_STOP=1',
    '--tuples-only', '--no-align',
    ...(options.singleTransaction ? ['--single-transaction'] : []),
    '--command', sql,
  ], {
    env: postgresClientEnvironment(connection),
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  });
  return {
    ok: result.status === 0 && !result.error,
    output: typeof result.stdout === 'string' ? result.stdout.trim() : '',
    errorCategory: result.status === 0 && !result.error
      ? 'none'
      : classifyPsqlErrorCategory(result.stderr, result.error?.code),
  };
}

const psqlErrorCategories = new Set([
  'none',
  'auth_contract_unverified',
  'auth_relation_missing',
  'auth_relation_kind_mismatch',
  'auth_id_column_missing',
  'auth_id_column_contract_mismatch',
  'auth_email_column_missing',
  'auth_email_column_type_mismatch',
  'auth_primary_key_mismatch',
  'auth_cascade_contract_mismatch',
  'tls',
  'connection',
  'timeout',
  'sql_error',
  'authentication',
  'permissions',
  'parsing',
  'residual_synthetic_accounts',
  'unknown',
]);

const authUserContractStatuses = new Set([
  'auth_relation_missing',
  'auth_relation_kind_mismatch',
  'auth_id_column_missing',
  'auth_id_column_contract_mismatch',
  'auth_email_column_missing',
  'auth_email_column_type_mismatch',
  'auth_primary_key_mismatch',
  'auth_cascade_contract_mismatch',
]);
const authUserContractOutputStatuses = new Set([
  'ready',
  'unavailable',
  'parsing',
  'not-run',
  ...authUserContractStatuses,
]);

export function classifyPsqlErrorCategory(stderr, spawnErrorCode) {
  if (typeof stderr !== 'string' && typeof spawnErrorCode !== 'string') return 'unknown';
  const message = (typeof stderr === 'string' ? stderr : '').toLowerCase();
  if (/permission denied|insufficient privilege|must be owner|not authorized/.test(message)) return 'permissions';
  if (/ssl|tls|certificate|handshake|hostname mismatch|root certificate/.test(message)) return 'tls';
  if (/statement timeout|lock timeout|canceling statement due to statement|canceling statement due to lock|timed out|timeout expired/.test(message)) return 'timeout';
  if (/could not connect|connection refused|no route to host|network is unreachable|server closed the connection/.test(message)) return 'connection';
  if (/password authentication failed|authentication failed|invalid authorization specification|no pg_hba\.conf entry|role .* does not exist|database .* does not exist/.test(message)) return 'authentication';
  if (/syntax error|relation .* does not exist|column .* does not exist|function .* does not exist|invalid input syntax|sqlstate|^(error|fatal):/.test(message)) return 'sql_error';
  if (spawnErrorCode === 'ENOENT' || spawnErrorCode === 'EACCES') return 'unknown';
  return 'unknown';
}

export function classifySyntheticAuthUserContract(result) {
  if (!result.ok) {
    const errorCategory = psqlErrorCategories.has(result.errorCategory) && result.errorCategory !== 'none'
      ? result.errorCategory
      : 'unknown';
    return { contractStatus: 'unavailable', errorCategory };
  }
  if (result.output === 'ready') return { contractStatus: 'ready', errorCategory: 'none' };
  if (authUserContractStatuses.has(result.output)) {
    return { contractStatus: result.output, errorCategory: result.output };
  }
  return { contractStatus: 'parsing', errorCategory: 'parsing' };
}

export function isSyntheticAuthContractStatus(value) {
  return authUserContractOutputStatuses.has(value);
}

export const READ_ONLY_READINESS_SQL = `
begin read only;
set local statement_timeout = '8s';
set local lock_timeout = '2s';
select case when (${READINESS_EXPRESSION}) then 'ready' else 'not-ready' end;
rollback;
`;

// First inspect only PostgreSQL catalog metadata. The account count query is
// allowed only after this exact relation/column/key contract is confirmed.
export const READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL = `
begin read only;
set local statement_timeout = '8s';
set local lock_timeout = '2s';
select case
  when not exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'neon_auth' and c.relname = 'user'
  ) then 'auth_relation_missing'
  when not exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'neon_auth' and c.relname = 'user' and c.relkind = 'r'
  ) then 'auth_relation_kind_mismatch'
  when not exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid = c.oid
    where n.nspname = 'neon_auth' and c.relname = 'user'
      and a.attname = 'id' and not a.attisdropped
  ) then 'auth_id_column_missing'
  when not exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid = c.oid
    join pg_catalog.pg_type t on t.oid = a.atttypid
    where n.nspname = 'neon_auth' and c.relname = 'user'
      and a.attname = 'id' and not a.attisdropped
      and a.attnotnull and t.typname in ('text', 'uuid')
      and t.typnamespace = 'pg_catalog'::regnamespace
  ) then 'auth_id_column_contract_mismatch'
  when not exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid = c.oid
    where n.nspname = 'neon_auth' and c.relname = 'user'
      and a.attname = 'email' and not a.attisdropped
  ) then 'auth_email_column_missing'
  when not exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid = c.oid
    join pg_catalog.pg_type t on t.oid = a.atttypid
    where n.nspname = 'neon_auth' and c.relname = 'user'
      and a.attname = 'email' and not a.attisdropped
      and t.typname = 'text' and t.typnamespace = 'pg_catalog'::regnamespace
  ) then 'auth_email_column_type_mismatch'
  when not exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'id'
    join pg_catalog.pg_index i on i.indrelid = c.oid
    where n.nspname = 'neon_auth' and c.relname = 'user'
      and not a.attisdropped and i.indisprimary and i.indisvalid and i.indisready
      and i.indnkeyatts = 1 and i.indnatts = 1 and a.attnum = i.indkey[0]
  ) then 'auth_primary_key_mismatch'
  else 'ready'
end;
rollback;
`;

export const READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL = `
begin read only;
set local statement_timeout = '8s';
set local lock_timeout = '2s';
select count(*)::text
from neon_auth."user"
where email ~ '^lunidex-e2e[+][0-9a-f]{32}@example[.]test$';
rollback;
`;

export const READ_ONLY_SYNTHETIC_AUTH_CASCADE_CONTRACT_SQL = `
begin read only;
set local statement_timeout = '8s';
set local lock_timeout = '2s';
select case when coalesce((
  select count(*) = 4 and bool_and(c.confdeltype = 'c' and c.convalidated)
  from pg_catalog.pg_constraint c
  where c.contype = 'f'
    and c.confrelid = to_regclass('neon_auth."user"')
), false) then 'ready' else 'auth_cascade_contract_mismatch' end;
rollback;
`;

export const SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL = `
begin;
set local statement_timeout = '8s';
set local lock_timeout = '2s';
with deleted as (
  delete from neon_auth."user"
  where email ~ '^lunidex-e2e[+][0-9a-f]{32}@example[.]test$'
  returning 1
)
select count(*)::text from deleted;
commit;
`;

export function classifySyntheticAuthCascadeContract(result) {
  if (!result.ok) {
    const errorCategory = psqlErrorCategories.has(result.errorCategory) && result.errorCategory !== 'none'
      ? result.errorCategory
      : 'unknown';
    return { contractStatus: 'unavailable', errorCategory };
  }
  if (result.output === 'ready') return { contractStatus: 'ready', errorCategory: 'none' };
  if (result.output === 'auth_cascade_contract_mismatch') {
    return { contractStatus: result.output, errorCategory: result.output };
  }
  return { contractStatus: 'parsing', errorCategory: 'parsing' };
}

export function classifySyntheticAuthAccountCount(contractResult, countResult) {
  if (!contractResult.ok || contractResult.output !== 'ready') return { status: 'unverified' };
  if (!countResult.ok || !/^(?:0|[1-9]\d*)$/.test(countResult.output)) return { status: 'unverified' };
  return { status: 'verified', count: countResult.output };
}

export function syntheticAuthCountIsZero(result) {
  return result.status === 'verified' && result.count === '0';
}

export function syntheticAuthAccountCountStatus(result) {
  if (result.status !== 'verified' || !/^\d+$/.test(result.count)) return 'verification_unavailable';
  return result.count === '0' ? 'verified_zero' : 'residual_synthetic_accounts';
}

export function isSyntheticAuthErrorCategory(value) {
  return psqlErrorCategories.has(value);
}

export const APPLICATION_SCHEMAS_ARE_EMPTY_EXPRESSION = `
  not exists (
    select 1 from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app', 'analytics')
      and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
      and not exists (
        select 1 from pg_catalog.pg_depend d
        where d.classid = 'pg_catalog.pg_class'::regclass
          and d.objid = c.oid
          and d.objsubid = 0
          and d.refclassid = 'pg_catalog.pg_extension'::regclass
          and d.deptype = 'e'
      )
  )
  and not exists (
    select 1 from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app', 'analytics')
      and not exists (
        select 1 from pg_catalog.pg_depend d
        where d.classid = 'pg_catalog.pg_proc'::regclass
          and d.objid = p.oid
          and d.refclassid = 'pg_catalog.pg_extension'::regclass
          and d.deptype = 'e'
      )
  )
  and not exists (
    select 1 from pg_catalog.pg_type t
    join pg_catalog.pg_namespace n on n.oid = t.typnamespace
    where n.nspname in ('public', 'app', 'analytics')
      and t.typtype <> 'p'
      and not exists (
        select 1 from pg_catalog.pg_depend d
        where d.classid = 'pg_catalog.pg_type'::regclass
          and d.objid = t.oid
          and d.refclassid = 'pg_catalog.pg_extension'::regclass
          and d.deptype = 'e'
      )
  )
`;

export const READ_ONLY_EMPTY_SQL = `
begin read only;
set local statement_timeout = '8s';
set local lock_timeout = '2s';
select case when (${APPLICATION_SCHEMAS_ARE_EMPTY_EXPRESSION}) then 'empty' else 'not-empty' end;
rollback;
`;

export function classifyEmptySchemaResult(result) {
  if (!result.ok) return 'metadata-query-failed';
  if (result.output === 'empty') return 'empty';
  if (result.output === 'not-empty') return 'non-extension-schema-objects-present';
  return 'unexpected-metadata-result';
}

export function assertMigrationSetAndBuildSql(masterRoot, repairRoot) {
  const contents = [];
  for (const filename of MIGRATION_FILES) {
    const sourceRoot = filename.startsWith('0011_') || filename.startsWith('0012_') ? repairRoot : masterRoot;
    const filePath = path.join(sourceRoot, 'neon', 'migrations', filename);
    if (!existsSync(filePath)) throw new Error(`required reviewed migration is unavailable: ${filename}`);
    const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
    const beginIndexes = [];
    const commitIndexes = [];
    lines.forEach((line, index) => {
      if (/^\s*begin\s*;\s*(?:--.*)?$/i.test(line)) beginIndexes.push(index);
      if (/^\s*commit\s*;\s*(?:--.*)?$/i.test(line)) commitIndexes.push(index);
    });
    const hasNoWrappers = beginIndexes.length === 0 && commitIndexes.length === 0;
    const hasOnePair = beginIndexes.length === 1 && commitIndexes.length === 1 && beginIndexes[0] < commitIndexes[0];
    if (!hasNoWrappers && !hasOnePair) {
      throw new Error(`migration transaction statements are not a supported outer pair: ${filename}`);
    }
    if (hasOnePair) {
      lines.splice(commitIndexes[0], 1);
      lines.splice(beginIndexes[0], 1);
    }
    const remainingLines = lines.filter((line) => !/^\s*(?:begin|commit|rollback)(?:\s+transaction)?\s*;\s*(?:--.*)?$/i.test(line)
      && !/^\s*(?:savepoint|release)\s+\S+\s*;\s*(?:--.*)?$/i.test(line)
      && !/^\s*(?:create|drop)\s+index\s+concurrently\b/i.test(line)
      && !/^\s*(?:vacuum|alter\s+system|create\s+database|refresh\s+materialized\s+view\s+concurrently)\b/i.test(line)
      && !/^\s*\\connect\b/i.test(line));
    if (remainingLines.length !== lines.length) {
      throw new Error(`migration contains an operation that cannot run atomically: ${filename}`);
    }
    contents.push(`-- Reviewed migration: ${filename}\n${lines.join('\n')}`);
  }

  const sql = [
    "set local statement_timeout = '5min';",
    "set local lock_timeout = '5s';",
    "set local idle_in_transaction_session_timeout = '60s';",
    `do $$ begin
      if not (${APPLICATION_SCHEMAS_ARE_EMPTY_EXPRESSION}) then
        raise exception 'non-extension application schema objects are present';
      end if;
    end $$;`,
    ...contents,
    `do $$ begin
      if not (${READINESS_EXPRESSION}) then
        raise exception 'expected application schema contract is incomplete';
      end if;
    end $$;`,
  ].join('\n\n');
  return sql;
}

export function runAtomicMigrationSet(connection, sql) {
  const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'lunidex-test-bootstrap-'));
  const sqlPath = path.join(temporaryDirectory, 'ordered-migrations.sql');
  try {
    writeFileSync(sqlPath, sql, { mode: 0o600 });
    const result = spawnSync('psql', [
      '-X', '--no-password', '--quiet', '--set=ON_ERROR_STOP=1',
      '--single-transaction', '--file', sqlPath,
    ], {
      env: postgresClientEnvironment(connection),
      encoding: 'utf8',
      maxBuffer: 2 * 1024 * 1024,
    });
    return result.status === 0 && !result.error;
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

export function writeSchemaReadyMarker() {
  if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, 'E2E_AUTH_TEST_SCHEMA_READY=1\n', { mode: 0o600 });
}
