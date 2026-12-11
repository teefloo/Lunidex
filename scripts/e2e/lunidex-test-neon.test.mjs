import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertMigrationSetAndBuildSql,
  classifyEmptySchemaResult,
  classifyPsqlErrorCategory,
  classifySyntheticAuthAccountCount,
  classifySyntheticAuthCascadeContract,
  classifySyntheticAuthUserContract,
  EXPECTED_AUTH_HOST,
  EXPECTED_ENDPOINT_ID,
  MIGRATION_FILES,
  parseAndValidateTestTargets,
  postgresClientEnvironment,
  READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL,
  READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL,
  READ_ONLY_SYNTHETIC_AUTH_CASCADE_CONTRACT_SQL,
  SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL,
  isSyntheticAuthErrorCategory,
  isSyntheticAuthContractStatus,
  runPsql,
  syntheticAuthAccountCountStatus,
  syntheticAuthCountIsZero,
} from './lunidex-test-neon.mjs';

const databaseUrl = `postgresql://test-role:test-password@${EXPECTED_ENDPOINT_ID}-pooler.c-10.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require`;
const authUrl = `https://${EXPECTED_AUTH_HOST}/auth`;

test('PR #99 workflow marks schema readiness only on the gated binder E2E step', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/playwright-e2e.yml', import.meta.url), 'utf8');
  const stepIndex = workflow.indexOf('      - name: Run PR #99 authenticated binder regression');
  const stepEndIndex = workflow.indexOf('\n      - name: ', stepIndex + 1);
  const step = workflow.slice(stepIndex, stepEndIndex);
  const schemaCheckIndex = workflow.indexOf('      - name: Verify the exact test endpoint and schema metadata (read only)');
  const zeroGateIndex = workflow.indexOf('      - name: Require verified zero before authenticated Playwright');

  assert.notEqual(stepIndex, -1);
  assert.notEqual(stepEndIndex, -1);
  assert.ok(schemaCheckIndex < zeroGateIndex && zeroGateIndex < stepIndex);
  assert.match(step, /E2E_AUTH_TEST_SCHEMA_READY: '1'/);
  assert.equal((workflow.match(/E2E_AUTH_TEST_SCHEMA_READY:/g) ?? []).length, 1);
});

test('accepts only the pinned test database and Neon Auth hosts', () => {
  const parsed = parseAndValidateTestTargets(databaseUrl, authUrl, authUrl);
  assert.equal(parsed.host.split('.')[0], `${EXPECTED_ENDPOINT_ID}-pooler`);
  assert.equal(parsed.database, 'neondb');
  assert.equal(parsed.channelBinding, 'require');
  assert.equal(postgresClientEnvironment(parsed).PGSSLMODE, 'verify-full');
  assert.equal(postgresClientEnvironment(parsed).PGCHANNELBINDING, 'require');
  assert.doesNotThrow(() => parseAndValidateTestTargets(
    databaseUrl.replace('sslmode=require', 'sslmode=verify-full'),
    authUrl,
    authUrl,
  ));
  assert.throws(
    () => parseAndValidateTestTargets(
      'postgresql://role:password@production.example.com/neondb',
      authUrl,
      authUrl,
    ),
    /test endpoint identity check failed/,
  );
  assert.throws(
    () => parseAndValidateTestTargets(
      databaseUrl,
      'https://lunidex.app/api/auth',
      authUrl,
    ),
    /test endpoint identity check failed/,
  );
  for (const sslmode of ['disable', 'prefer']) {
    assert.throws(
      () => parseAndValidateTestTargets(
        databaseUrl.replace('sslmode=require', `sslmode=${sslmode}`),
        authUrl,
        authUrl,
      ),
      /test endpoint identity check failed/,
    );
  }
  assert.throws(
    () => parseAndValidateTestTargets(
      databaseUrl.replace('channel_binding=require', 'channel_binding=disable'),
      authUrl,
      authUrl,
    ),
    /test endpoint identity check failed/,
  );
});

test('distinguishes empty schema, non-extension objects, and metadata query failures', () => {
  assert.equal(classifyEmptySchemaResult({ ok: true, output: 'empty' }), 'empty');
  assert.equal(classifyEmptySchemaResult({ ok: true, output: 'not-empty' }), 'non-extension-schema-objects-present');
  assert.equal(classifyEmptySchemaResult({ ok: false, output: '' }), 'metadata-query-failed');
  assert.equal(classifyEmptySchemaResult({ ok: true, output: '' }), 'unexpected-metadata-result');
});

test('synthetic Auth account count requires a verified catalog contract and emits only an aggregate', () => {
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL, /^\s*begin read only;/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL, /set local statement_timeout = '8s'/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL, /set local lock_timeout = '2s'/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL, /pg_catalog\.pg_class/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL, /pg_catalog\.pg_attribute/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL, /t\.typname in \('text', 'uuid'\)/i);
  for (const diagnostic of [
    'auth_relation_missing',
    'auth_relation_kind_mismatch',
    'auth_id_column_missing',
    'auth_id_column_contract_mismatch',
    'auth_email_column_missing',
    'auth_email_column_type_mismatch',
    'auth_primary_key_mismatch',
  ]) {
    assert.ok(READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL.includes(`'${diagnostic}'`));
    assert.equal(isSyntheticAuthContractStatus(diagnostic), true);
    assert.equal(isSyntheticAuthErrorCategory(diagnostic), true);
  }

  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL, /^\s*begin read only;/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL, /set local statement_timeout = '8s'/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL, /set local lock_timeout = '2s'/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL, /select count\(\*\)::text/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL, /\^lunidex-e2e\[\+\]\[0-9a-f\]\{32\}@example\[\.\]test\$/);
  assert.doesNotMatch(READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL, /select\s+(?:email|id|\*)/i);

  assert.deepEqual(
    classifySyntheticAuthAccountCount({ ok: true, output: 'ready' }, { ok: true, output: '2' }),
    { status: 'verified', count: '2' },
  );
  assert.equal(syntheticAuthCountIsZero({ status: 'verified', count: '0' }), true);
  assert.equal(syntheticAuthCountIsZero({ status: 'verified', count: '2' }), false);
  assert.equal(syntheticAuthCountIsZero({ status: 'unverified' }), false);
  assert.equal(syntheticAuthAccountCountStatus({ status: 'verified', count: '0' }), 'verified_zero');
  assert.equal(syntheticAuthAccountCountStatus({ status: 'verified', count: '2' }), 'residual_synthetic_accounts');
  assert.equal(syntheticAuthAccountCountStatus({ status: 'unverified' }), 'verification_unavailable');
  assert.deepEqual(
    classifySyntheticAuthAccountCount({ ok: true, output: 'unverified' }, { ok: true, output: '2' }),
    { status: 'unverified' },
  );
  assert.deepEqual(
    classifySyntheticAuthAccountCount({ ok: false, output: '' }, { ok: true, output: '2' }),
    { status: 'unverified' },
  );
  assert.deepEqual(
    classifySyntheticAuthAccountCount({ ok: true, output: 'ready' }, { ok: false, output: '' }),
    { status: 'unverified' },
  );
  assert.deepEqual(
    classifySyntheticAuthAccountCount({ ok: true, output: 'ready' }, { ok: true, output: 'email@example.test' }),
    { status: 'unverified' },
  );
});

test('synthetic Auth cleanup SQL is exact-pattern-only and bounded to a single aggregate transaction', () => {
  assert.match(READ_ONLY_SYNTHETIC_AUTH_CASCADE_CONTRACT_SQL, /^\s*begin read only;/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_CASCADE_CONTRACT_SQL, /pg_catalog\.pg_constraint/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_CASCADE_CONTRACT_SQL, /count\(\*\) = 4/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_CASCADE_CONTRACT_SQL, /confdeltype = 'c'/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_CASCADE_CONTRACT_SQL, /set local statement_timeout = '8s'/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_CASCADE_CONTRACT_SQL, /set local lock_timeout = '2s'/i);
  assert.deepEqual(classifySyntheticAuthCascadeContract({ ok: true, output: 'ready' }), {
    contractStatus: 'ready',
    errorCategory: 'none',
  });
  assert.deepEqual(classifySyntheticAuthCascadeContract({ ok: true, output: 'auth_cascade_contract_mismatch' }), {
    contractStatus: 'auth_cascade_contract_mismatch',
    errorCategory: 'auth_cascade_contract_mismatch',
  });
  assert.deepEqual(classifySyntheticAuthCascadeContract({ ok: true, output: 'unexpected output' }), {
    contractStatus: 'parsing',
    errorCategory: 'parsing',
  });

  assert.match(SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL, /^\s*begin;/i);
  assert.match(SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL, /set local statement_timeout = '8s'/i);
  assert.match(SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL, /set local lock_timeout = '2s'/i);
  assert.match(SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL, /delete from neon_auth\."user"/i);
  assert.match(SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL, /email ~ '\^lunidex-e2e\[\+\]\[0-9a-f\]\{32\}@example\[\.\]test\$'/i);
  assert.match(SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL, /returning 1/i);
  assert.match(SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL, /select count\(\*\)::text from deleted/i);
  assert.match(SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL, /commit;/i);
  assert.doesNotMatch(SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL, /returning\s+(?:id|email|\*)/i);
});

test('Auth user contract classifier preserves only precise catalog outcomes as enums', () => {
  const catalogOutcomes = [
    'ready',
    'auth_relation_missing',
    'auth_relation_kind_mismatch',
    'auth_id_column_missing',
    'auth_id_column_contract_mismatch',
    'auth_email_column_missing',
    'auth_email_column_type_mismatch',
    'auth_primary_key_mismatch',
  ];
  for (const outcome of catalogOutcomes) {
    const result = classifySyntheticAuthUserContract({ ok: true, output: outcome, errorCategory: 'none' });
    assert.equal(result.contractStatus, outcome);
    assert.equal(result.errorCategory, outcome === 'ready' ? 'none' : outcome);
  }
  assert.deepEqual(
    classifySyntheticAuthUserContract({ ok: false, output: '', errorCategory: 'permissions' }),
    { contractStatus: 'unavailable', errorCategory: 'permissions' },
  );
  assert.deepEqual(
    classifySyntheticAuthUserContract({ ok: true, output: 'unexpected catalog result', errorCategory: 'none' }),
    { contractStatus: 'parsing', errorCategory: 'parsing' },
  );
});

test('diagnostic categorization exposes only bounded enums', () => {
  assert.equal(classifyPsqlErrorCategory('SSL certificate verify failed during handshake'), 'tls');
  assert.equal(classifyPsqlErrorCategory('could not connect to server: connection refused'), 'connection');
  assert.equal(classifyPsqlErrorCategory('canceling statement due to statement timeout'), 'timeout');
  assert.equal(classifyPsqlErrorCategory('ERROR: permission denied for table user'), 'permissions');
  assert.equal(classifyPsqlErrorCategory('FATAL: password authentication failed'), 'authentication');
  assert.equal(classifyPsqlErrorCategory('ERROR: syntax error near SELECT'), 'sql_error');
  assert.equal(classifyPsqlErrorCategory('unexpected process output'), 'unknown');
  for (const category of [
    'none', 'auth_contract_unverified', 'auth_relation_missing', 'auth_relation_kind_mismatch',
    'auth_id_column_missing', 'auth_id_column_contract_mismatch', 'auth_email_column_missing',
    'auth_email_column_type_mismatch', 'auth_primary_key_mismatch', 'auth_cascade_contract_mismatch', 'tls', 'connection',
    'timeout', 'sql_error', 'authentication', 'permissions', 'parsing',
    'residual_synthetic_accounts', 'unknown',
  ]) {
    assert.equal(isSyntheticAuthErrorCategory(category), true);
  }
  assert.equal(isSyntheticAuthErrorCategory('password=secret'), false);
});

test('count runner writes only fixed status and aggregate metadata, and fails closed', () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'lunidex-synthetic-account-status-'));
  const fakePsql = path.join(workspace, 'psql');
  const fakeModePath = path.join(workspace, 'fake-mode.txt');
  const fakeCountPath = path.join(workspace, 'fake-count.txt');
  const outputPath = path.join(workspace, 'github-output.txt');
  const summaryPath = path.join(workspace, 'github-summary.md');
  const scriptPath = fileURLToPath(new URL('./count-synthetic-auth-accounts.mjs', import.meta.url));
  const fakePsqlSource = `#!${process.execPath}\nconst fs = require('node:fs');\nconst path = require('node:path');\nconst args = process.argv.slice(2);\nconst sql = args[args.indexOf('--command') + 1] ?? '';\nconst mode = fs.readFileSync(path.join(__dirname, 'fake-mode.txt'), 'utf8');\nif (mode === 'contract-failure') { process.stderr.write('ERROR: permission denied for table user\\n'); process.exit(17); }\nif (sql.includes('pg_catalog.pg_class')) process.stdout.write(mode === 'contract-unverified' ? 'auth_relation_missing\\n' : 'ready\\n');\nelse process.stdout.write(fs.readFileSync(path.join(__dirname, 'fake-count.txt'), 'utf8') + '\\n');\n`;
  try {
    writeFileSync(fakePsql, fakePsqlSource);
    chmodSync(fakePsql, 0o700);

    const baseEnvironment = {
      PATH: workspace + path.delimiter + (process.env.PATH ?? '/usr/bin:/bin'),
      ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
      GITHUB_ACTIONS: 'true',
      GITHUB_OUTPUT: outputPath,
      GITHUB_STEP_SUMMARY: summaryPath,
      E2E_AUTH_TEST_NEON_DATABASE_URL: `postgresql://synthetic-role:synthetic-password@${EXPECTED_ENDPOINT_ID}-pooler.c-10.eu-central-1.aws.neon.tech/testdb?sslmode=require&channel_binding=require`,
      E2E_AUTH_TEST_NEON_AUTH_BASE_URL: authUrl,
      E2E_AUTH_TEST_NEON_AUTH_JWKS_URL: authUrl,
    };

    const invoke = ({ mode = '', count = '0', run = 'before' } = {}) => {
      writeFileSync(fakeModePath, mode);
      writeFileSync(fakeCountPath, count);
      writeFileSync(outputPath, '');
      writeFileSync(summaryPath, '');
      return spawnSync(process.execPath, [scriptPath, run], {
        env: baseEnvironment,
        encoding: 'utf8',
      });
    };

    const zeroCount = invoke({ count: '0' });
    assert.equal(zeroCount.status, 0);
    assert.equal(zeroCount.stdout, 'synthetic_auth_account_count_status=verified_zero\n');
    assert.equal(readFileSync(outputPath, 'utf8'), 'status=verified_zero\ncount=0\nerror_category=none\ncontract_status=ready\n');
    assert.equal(readFileSync(summaryPath, 'utf8'), '### Synthetic Auth account check (before)\n\nstatus: `verified_zero`\nerror category: `none`\ncontract status: `ready`\n\n');

    const residualCount = invoke({ count: '3' });
    assert.equal(residualCount.status, 1);
    assert.equal(residualCount.stdout, 'synthetic_auth_account_count_status=residual_synthetic_accounts\n::notice title=Sanitized synthetic account preflight::{"phases":[{"phase":"synthetic-auth-preflight","status":"failed"}],"outcome":"failed","failurePhase":"synthetic-auth-preflight","errorCategory":"residual_synthetic_accounts","cleanupStatus":"not-run","lastCleanupPhase":null}\n');
    assert.equal(readFileSync(outputPath, 'utf8'), 'status=residual_synthetic_accounts\ncount=3\nerror_category=residual_synthetic_accounts\ncontract_status=ready\n');
    assert.equal(readFileSync(summaryPath, 'utf8'), '### Synthetic Auth account check (before)\n\nstatus: `residual_synthetic_accounts`\nerror category: `residual_synthetic_accounts`\ncontract status: `ready`\n\n');

    const unavailable = invoke({ mode: 'contract-failure' });
    assert.equal(unavailable.status, 1);
    assert.equal(unavailable.stdout, 'synthetic_auth_account_count_status=verification_unavailable\n::notice title=Sanitized synthetic account preflight::{"phases":[{"phase":"synthetic-auth-preflight","status":"failed"}],"outcome":"failed","failurePhase":"synthetic-auth-preflight","errorCategory":"permissions","cleanupStatus":"not-run","lastCleanupPhase":null}\n');
    assert.equal(readFileSync(outputPath, 'utf8'), 'status=verification_unavailable\ncount=unverified\nerror_category=permissions\ncontract_status=unavailable\n');
    assert.equal(readFileSync(summaryPath, 'utf8'), '### Synthetic Auth account check (before)\n\nstatus: `verification_unavailable`\nerror category: `permissions`\ncontract status: `unavailable`\n\n');

    const contractUnverified = invoke({ mode: 'contract-unverified' });
    assert.equal(contractUnverified.status, 1);
    assert.equal(contractUnverified.stdout, 'synthetic_auth_account_count_status=verification_unavailable\n::notice title=Sanitized synthetic account preflight::{"phases":[{"phase":"synthetic-auth-preflight","status":"failed"}],"outcome":"failed","failurePhase":"synthetic-auth-preflight","errorCategory":"auth_relation_missing","cleanupStatus":"not-run","lastCleanupPhase":null}\n');
    assert.equal(readFileSync(outputPath, 'utf8'), 'status=verification_unavailable\ncount=unverified\nerror_category=auth_relation_missing\ncontract_status=auth_relation_missing\n');
    assert.equal(readFileSync(summaryPath, 'utf8'), '### Synthetic Auth account check (before)\n\nstatus: `verification_unavailable`\nerror category: `auth_relation_missing`\ncontract status: `auth_relation_missing`\n\n');

    const malformedCount = invoke({ count: 'not-a-count' });
    assert.equal(malformedCount.status, 1);
    assert.equal(readFileSync(outputPath, 'utf8'), 'status=verification_unavailable\ncount=unverified\nerror_category=parsing\ncontract_status=ready\n');
    assert.equal(readFileSync(summaryPath, 'utf8'), '### Synthetic Auth account check (before)\n\nstatus: `verification_unavailable`\nerror category: `parsing`\ncontract status: `ready`\n\n');

    const afterResidual = invoke({ count: '1', run: 'after' });
    assert.equal(afterResidual.status, 1);
    assert.equal(afterResidual.stdout, 'synthetic_auth_account_count_status=residual_synthetic_accounts\n::notice title=Sanitized synthetic account cleanup::{"phases":[{"phase":"synthetic-auth-cleanup","status":"failed"}],"outcome":"failed","failurePhase":"synthetic-auth-cleanup","errorCategory":"residual_synthetic_accounts","cleanupStatus":"unconfirmed","lastCleanupPhase":null}\n');
    assert.equal(readFileSync(outputPath, 'utf8'), 'status=residual_synthetic_accounts\ncount=1\nerror_category=residual_synthetic_accounts\ncontract_status=ready\n');
    assert.equal(readFileSync(summaryPath, 'utf8'), '### Synthetic Auth account check (after)\n\nstatus: `residual_synthetic_accounts`\nerror category: `residual_synthetic_accounts`\ncontract status: `ready`\n\n');
    for (const output of [zeroCount.stdout, residualCount.stdout, unavailable.stdout, contractUnverified.stdout, malformedCount.stdout]) {
      assert.doesNotMatch(output, /synthetic-password|synthetic-role|neonauth|testdb/i);
    }
    for (const invocation of [zeroCount, residualCount, unavailable, contractUnverified, malformedCount]) {
      assert.equal(invocation.stderr, '');
    }
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('psql scalar output is a bare marker for exact preflight classification', () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'lunidex-psql-marker-test-'));
  const fakePsql = path.join(workspace, 'psql');
  const originalPath = process.env.PATH;
  try {
    writeFileSync(fakePsql, `#!${process.execPath}\nconst args = process.argv.slice(2);\nif (!args.includes('--tuples-only') || !args.includes('--no-align') || !args.includes('--command')) process.exit(23);\nprocess.stdout.write('empty\\n');\n`);
    chmodSync(fakePsql, 0o700);
    process.env.PATH = workspace + path.delimiter + (originalPath ?? '');
    const result = runPsql({ host: '127.0.0.1', port: '5432', user: 'test-role', password: 'test-password', database: 'test-db' }, 'select marker');
    assert.equal(result.ok, true);
    assert.equal(result.output, 'empty');
    assert.equal(classifyEmptySchemaResult(result), 'empty');
  } finally {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('builds one fixed migration order and strips only a single outer transaction pair', () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'lunidex-migration-dry-run-'));
  const masterRoot = path.join(workspace, 'master');
  const repairRoot = path.join(workspace, 'repair');
  const masterMigrationDirectory = path.join(masterRoot, 'neon', 'migrations');
  const repairMigrationDirectory = path.join(repairRoot, 'neon', 'migrations');
  mkdirSync(masterMigrationDirectory, { recursive: true });
  mkdirSync(repairMigrationDirectory, { recursive: true });
  try {
    for (const filename of MIGRATION_FILES) {
      const directory = filename.startsWith('0011_') || filename.startsWith('0012_')
        ? repairMigrationDirectory
        : masterMigrationDirectory;
      const transactionWrapper = filename.startsWith('0011_') || filename.startsWith('0012_')
        ? 'select 1;\n'
        : 'begin;\nselect 1;\ncommit;\n';
      writeFileSync(path.join(directory, filename), transactionWrapper);
    }
    const sql = assertMigrationSetAndBuildSql(masterRoot, repairRoot);
    const positions = MIGRATION_FILES.map((filename) => sql.indexOf(`-- Reviewed migration: ${filename}`));
    assert.ok(positions.every((position) => position >= 0));
    assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
    assert.doesNotMatch(sql, /^\s*(?:begin|commit)\s*;/im);

    writeFileSync(path.join(repairMigrationDirectory, MIGRATION_FILES.at(-1)), 'create index concurrently unsafe_idx on public.user_state(user_id);\n');
    assert.throws(() => assertMigrationSetAndBuildSql(masterRoot, repairRoot), /cannot run atomically/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('fails closed when either reviewed repair migration is absent', () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'lunidex-migration-missing-'));
  const masterRoot = path.join(workspace, 'master');
  const repairRoot = path.join(workspace, 'repair');
  mkdirSync(path.join(masterRoot, 'neon', 'migrations'), { recursive: true });
  mkdirSync(path.join(repairRoot, 'neon', 'migrations'), { recursive: true });
  try {
    for (const filename of MIGRATION_FILES.slice(0, -1)) {
      const directory = filename.startsWith('0011_') ? repairRoot : masterRoot;
      writeFileSync(path.join(directory, 'neon', 'migrations', filename), 'select 1;\n');
    }
    assert.throws(
      () => assertMigrationSetAndBuildSql(masterRoot, repairRoot),
      /0012_repair_tcg_price_history_refresh_targets\.sql/,
    );
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('PR #99 binder command targets the configured testDir', () => {
  const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const playwrightConfig = readFileSync(new URL('../../playwright.config.ts', import.meta.url), 'utf8');
  const binderCommand = packageJson.scripts['test:e2e:auth:binder'];

  assert.match(playwrightConfig, /testDir: '\.\/e2e'/);
  assert.match(binderCommand, /playwright test e2e\/tcg-authenticated-binder\.spec\.ts$/);
  assert.doesNotMatch(binderCommand, /playwright test tcg-authenticated-binder\.spec\.ts$/);
});
