import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  classifyEmptySchemaResult,
  classifySyntheticAuthCascadeContract,
  classifySyntheticAuthUserContract,
  READ_ONLY_EMPTY_SQL,
  READ_ONLY_SYNTHETIC_AUTH_CASCADE_CONTRACT_SQL,
  READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL,
  SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL,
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

test('synthetic Auth cleanup removes only exact test accounts, cascades, is idempotent, and rolls back on failure', {
  skip: !testHost,
}, () => {
  const adminConnection = connectionFromTestEnvironment('postgres');
  const database = `lunidex_auth_cleanup_${randomUUID().replaceAll('-', '')}`;
  const testConnection = connectionFromTestEnvironment(database);
  const createDatabase = runDisposablePsql(adminConnection, `create database "${database}"`);
  assert.equal(createDatabase.ok, true);

  const scalar = (sql) => {
    const result = runDisposablePsql(testConnection, sql);
    assert.equal(result.ok, true);
    assert.match(result.output, /^(?:0|[1-9]\d*)$/);
    return result.output;
  };
  const userCount = (condition) => scalar(
    `begin read only; set local statement_timeout = '8s'; set local lock_timeout = '2s'; `
    + `select count(*)::text from neon_auth."user" where ${condition}; rollback;`,
  );
  const childCount = () => scalar(
    `begin read only; set local statement_timeout = '8s'; set local lock_timeout = '2s'; `
    + 'select ((select count(*) from neon_auth.auth_account)'
    + ' + (select count(*) from neon_auth.auth_session)'
    + ' + (select count(*) from neon_auth.auth_membership)'
    + ' + (select count(*) from neon_auth.auth_verification))::text; rollback;',
  );
  const runCleanup = () => runDisposablePsql(testConnection, SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL);

  try {
    assert.equal(runDisposablePsql(testConnection, 'create schema neon_auth').ok, true);
    assert.equal(
      runDisposablePsql(
        testConnection,
        'create table neon_auth."user" (id uuid primary key, email text not null)',
      ).ok,
      true,
    );
    for (const table of ['auth_account', 'auth_session', 'auth_membership', 'auth_verification']) {
      assert.equal(
        runDisposablePsql(
          testConnection,
          `create table neon_auth.${table} (id integer generated always as identity primary key, user_id uuid not null references neon_auth."user"(id) on delete cascade)`,
        ).ok,
        true,
      );
    }

    const emails = [
      `lunidex-e2e+${randomUUID().replaceAll('-', '')}@example.test`,
      `lunidex-e2e+${randomUUID().replaceAll('-', '')}@example.test`,
      `lunidex-e2e+${'A'.repeat(32)}@example.test`,
      `lunidex-e2e+${'b'.repeat(31)}@example.test`,
      `lunidex-e2e+${'c'.repeat(32)}@example.org`,
      `Lunidex-e2e+${'d'.repeat(32)}@example.test`,
    ];
    const accounts = emails.map((email) => ({ id: randomUUID(), email }));
    const insertUsers = `insert into neon_auth."user" (id, email) values ${accounts
      .map(({ id, email }) => `('${id}'::uuid, '${email}')`).join(', ')};`;
    assert.equal(runDisposablePsql(testConnection, insertUsers).ok, true);
    for (const table of ['auth_account', 'auth_session', 'auth_membership', 'auth_verification']) {
      const insertChildren = `insert into neon_auth.${table} (user_id) values ${accounts
        .map(({ id }) => `('${id}'::uuid)`).join(', ')};`;
      assert.equal(runDisposablePsql(testConnection, insertChildren).ok, true);
    }

    const userContract = runDisposablePsql(testConnection, READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL);
    assert.deepEqual(classifySyntheticAuthUserContract({ ...userContract, errorCategory: 'none' }), {
      contractStatus: 'ready',
      errorCategory: 'none',
    });
    const cascadeContract = runDisposablePsql(testConnection, READ_ONLY_SYNTHETIC_AUTH_CASCADE_CONTRACT_SQL);
    assert.deepEqual(classifySyntheticAuthCascadeContract({ ...cascadeContract, errorCategory: 'none' }), {
      contractStatus: 'ready',
      errorCategory: 'none',
    });
    assert.equal(userCount("email ~ '^lunidex-e2e[+][0-9a-f]{32}@example[.]test$'"), '2');
    assert.equal(childCount(), '24');

    const firstCleanup = runCleanup();
    assert.equal(firstCleanup.ok, true);
    assert.equal(firstCleanup.output, '2');
    assert.equal(userCount("email ~ '^lunidex-e2e[+][0-9a-f]{32}@example[.]test$'"), '0');
    assert.equal(userCount('true'), '4');
    assert.equal(childCount(), '16');

    const secondCleanup = runCleanup();
    assert.equal(secondCleanup.ok, true);
    assert.equal(secondCleanup.output, '0');
    assert.equal(childCount(), '16');

    const residualAccount = { id: randomUUID(), email: `lunidex-e2e+${randomUUID().replaceAll('-', '')}@example.test` };
    assert.equal(
      runDisposablePsql(
        testConnection,
        `insert into neon_auth."user" (id, email) values ('${residualAccount.id}'::uuid, '${residualAccount.email}');`,
      ).ok,
      true,
    );
    for (const table of ['auth_account', 'auth_session', 'auth_membership', 'auth_verification']) {
      assert.equal(
        runDisposablePsql(
          testConnection,
          `insert into neon_auth.${table} (user_id) values ('${residualAccount.id}'::uuid);`,
        ).ok,
        true,
      );
    }
    assert.equal(
      runDisposablePsql(
        testConnection,
        `create function neon_auth.reject_auth_cleanup() returns trigger language plpgsql as $$ begin raise exception 'synthetic fixture failure'; end $$; `
        + `create trigger reject_auth_cleanup before delete on neon_auth."user" for each row execute function neon_auth.reject_auth_cleanup();`,
      ).ok,
      true,
    );

    const failedCleanup = runCleanup();
    assert.equal(failedCleanup.ok, false);
    assert.equal(userCount("email ~ '^lunidex-e2e[+][0-9a-f]{32}@example[.]test$'"), '1');
    assert.equal(childCount(), '20');

    assert.equal(
      runDisposablePsql(
        testConnection,
        'drop trigger reject_auth_cleanup on neon_auth."user"; drop function neon_auth.reject_auth_cleanup();',
      ).ok,
      true,
    );
    const finalCleanup = runCleanup();
    assert.equal(finalCleanup.ok, true);
    assert.equal(finalCleanup.output, '1');
    assert.equal(userCount("email ~ '^lunidex-e2e[+][0-9a-f]{32}@example[.]test$'"), '0');
    assert.equal(childCount(), '16');
  } finally {
    const dropDatabase = runDisposablePsql(adminConnection, `drop database if exists "${database}"`);
    assert.equal(dropDatabase.ok, true);
  }
});
