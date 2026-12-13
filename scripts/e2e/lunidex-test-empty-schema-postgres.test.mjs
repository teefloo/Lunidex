import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

const READ_ONLY_EMPTY_SQL = `
begin read only;
set local statement_timeout = '8s';
set local lock_timeout = '2s';
select case when (
  not exists (
    select 1 from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app', 'analytics')
      and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
      and not exists (
        select 1 from pg_catalog.pg_depend d
        where d.classid = 'pg_catalog.pg_class'::regclass
          and d.objid = c.oid and d.objsubid = 0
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
) then 'empty' else 'not-empty' end;
rollback;
`;

function classifyEmptySchemaResult(result) {
  if (!result.ok) return 'metadata-query-failed';
  if (result.output === 'empty') return 'empty';
  if (result.output === 'not-empty') return 'non-extension-schema-objects-present';
  return 'unexpected-metadata-result';
}

const testHost = process.env.LUNIDEX_SCHEMA_TEST_PGHOST;
const allowedTestHosts = new Set(['127.0.0.1', 'localhost']);

function connectionFromTestEnvironment(database) {
  const required = {
    host: process.env.LUNIDEX_SCHEMA_TEST_PGHOST,
    port: process.env.LUNIDEX_SCHEMA_TEST_PGPORT,
    user: process.env.LUNIDEX_SCHEMA_TEST_PGUSER,
    password: process.env.LUNIDEX_SCHEMA_TEST_PGPASSWORD,
  };
  if (!required.host || !allowedTestHosts.has(required.host)
    || !required.port || !required.user || !required.password) {
    throw new Error('Disposable PostgreSQL test requires a complete local-only connection environment.');
  }
  return { ...required, database };
}

function runDisposablePsql(connection, sql) {
  const result = spawnSync('psql', [
    '-X', '--no-password', '--quiet', '--tuples-only', '--no-align',
    '--set=ON_ERROR_STOP=1', '--command', sql,
  ], {
    env: {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      PGHOST: connection.host,
      PGPORT: connection.port,
      PGUSER: connection.user,
      PGPASSWORD: connection.password,
      PGDATABASE: connection.database,
      PGSSLMODE: 'disable',
      PGCONNECT_TIMEOUT: '2',
      PGAPPNAME: 'lunidex-disposable-schema-test',
    },
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  });
  return {
    ok: result.status === 0 && !result.error,
    output: typeof result.stdout === 'string' ? result.stdout.trim() : '',
  };
}

test('classifies extension-only and non-empty schemas on a disposable local PostgreSQL database', {
  skip: !testHost,
}, () => {
  const adminConnection = connectionFromTestEnvironment('postgres');
  const database = `lunidex_schema_probe_${randomUUID().replaceAll('-', '')}`;
  const testConnection = connectionFromTestEnvironment(database);
  const createDatabase = runDisposablePsql(adminConnection, `create database "${database}"`);
  assert.equal(createDatabase.ok, true);

  try {
    assert.equal(classifyEmptySchemaResult(runDisposablePsql(testConnection, READ_ONLY_EMPTY_SQL)), 'empty');
    const createExtension = runDisposablePsql(testConnection, 'create extension pgcrypto with schema public');
    assert.equal(createExtension.ok, true);
    assert.equal(classifyEmptySchemaResult(runDisposablePsql(testConnection, READ_ONLY_EMPTY_SQL)), 'empty');

    const createApplicationTable = runDisposablePsql(
      testConnection,
      'create table public.lunidex_non_extension_probe (id integer primary key)',
    );
    assert.equal(createApplicationTable.ok, true);
    assert.equal(
      classifyEmptySchemaResult(runDisposablePsql(testConnection, READ_ONLY_EMPTY_SQL)),
      'non-extension-schema-objects-present',
    );

    assert.equal(
      classifyEmptySchemaResult(runDisposablePsql(testConnection, 'select * from public.lunidex_missing_probe_relation')),
      'metadata-query-failed',
    );
    assert.equal(
      classifyEmptySchemaResult(runDisposablePsql({ ...testConnection, port: '1' }, READ_ONLY_EMPTY_SQL)),
      'metadata-query-failed',
    );
  } finally {
    const dropDatabase = runDisposablePsql(adminConnection, `drop database if exists "${database}"`);
    assert.equal(dropDatabase.ok, true);
  }
});

test('classifies only the three bounded metadata outcomes', () => {
  assert.equal(classifyEmptySchemaResult({ ok: true, output: 'empty' }), 'empty');
  assert.equal(classifyEmptySchemaResult({ ok: true, output: 'not-empty' }), 'non-extension-schema-objects-present');
  assert.equal(classifyEmptySchemaResult({ ok: false, output: '' }), 'metadata-query-failed');
  assert.equal(classifyEmptySchemaResult({ ok: true, output: 'unexpected' }), 'unexpected-metadata-result');
});
