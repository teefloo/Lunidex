import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  classifyEmptySchemaResult,
  classifySyntheticAuthUserContract,
  READ_ONLY_EMPTY_SQL,
  READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL,
} from './lunidex-test-neon.mjs';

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

test('classifies extension-only and non-empty schemas on a disposable PostgreSQL database', {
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

    const sqlFailure = runDisposablePsql(testConnection, 'select * from public.lunidex_missing_probe_relation');
    assert.equal(classifyEmptySchemaResult(sqlFailure), 'metadata-query-failed');

    const connectionFailure = runDisposablePsql({ ...testConnection, port: '1' }, READ_ONLY_EMPTY_SQL);
    assert.equal(classifyEmptySchemaResult(connectionFailure), 'metadata-query-failed');
  } finally {
    const dropDatabase = runDisposablePsql(adminConnection, `drop database if exists "${database}"`);
    assert.equal(dropDatabase.ok, true);
  }
});

test('diagnoses synthetic Auth user contract states on disposable PostgreSQL without reading rows', {
  skip: !testHost,
}, () => {
  const adminConnection = connectionFromTestEnvironment('postgres');
  const database = `lunidex_auth_contract_${randomUUID().replaceAll('-', '')}`;
  const testConnection = connectionFromTestEnvironment(database);

  try {
    const createDatabase = runDisposablePsql(adminConnection, `create database "${database}"`);
    assert.equal(createDatabase.ok, true);

    const readContract = () => {
      const result = runDisposablePsql(testConnection, READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL);
      assert.equal(result.ok, true);
      return classifySyntheticAuthUserContract({ ...result, errorCategory: 'none' });
    };

    assert.deepEqual(readContract(), {
      contractStatus: 'auth_relation_missing',
      errorCategory: 'auth_relation_missing',
    });

    assert.equal(runDisposablePsql(testConnection, 'create schema neon_auth').ok, true);
    assert.equal(
      runDisposablePsql(
        testConnection,
        'create view neon_auth."user" as select null::text as id, null::text as email',
      ).ok,
      true,
    );
    assert.deepEqual(readContract(), {
      contractStatus: 'auth_relation_kind_mismatch',
      errorCategory: 'auth_relation_kind_mismatch',
    });

    assert.equal(runDisposablePsql(testConnection, 'drop view neon_auth."user"').ok, true);
    assert.equal(
      runDisposablePsql(testConnection, 'create table neon_auth."user" (id text primary key)').ok,
      true,
    );
    assert.deepEqual(readContract(), {
      contractStatus: 'auth_email_column_missing',
      errorCategory: 'auth_email_column_missing',
    });

    assert.equal(runDisposablePsql(testConnection, 'drop table neon_auth."user"').ok, true);
    assert.equal(
      runDisposablePsql(
        testConnection,
        'create table neon_auth."user" (id text primary key, email text)',
      ).ok,
      true,
    );
    assert.deepEqual(readContract(), { contractStatus: 'ready', errorCategory: 'none' });
    assert.equal(runDisposablePsql(testConnection, 'drop table neon_auth."user"').ok, true);
    assert.equal(
      runDisposablePsql(
        testConnection,
        'create table neon_auth."user" (id uuid primary key, email text not null)',
      ).ok,
      true,
    );
    assert.deepEqual(readContract(), { contractStatus: 'ready', errorCategory: 'none' });

    assert.equal(runDisposablePsql(testConnection, 'drop table neon_auth."user"').ok, true);
    assert.equal(
      runDisposablePsql(
        testConnection,
        'create table neon_auth."user" (id integer primary key, email text)',
      ).ok,
      true,
    );
    assert.deepEqual(readContract(), {
      contractStatus: 'auth_id_column_contract_mismatch',
      errorCategory: 'auth_id_column_contract_mismatch',
    });
  } finally {
    const dropDatabase = runDisposablePsql(adminConnection, `drop database if exists "${database}"`);
    assert.equal(dropDatabase.ok, true);
  }
});
