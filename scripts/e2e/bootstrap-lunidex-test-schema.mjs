import { spawnSync } from 'node:child_process';
import path from 'node:path';
import {
  assertMigrationSetAndBuildSql,
  classifyEmptySchemaResult,
  MASTER_SCHEMA_SHA,
  parseAndValidateTestTargets,
  READ_ONLY_EMPTY_SQL,
  REPAIR_SCHEMA_SHA,
  runAtomicMigrationSet,
  runPsql,
} from './lunidex-test-neon.mjs';

const masterRoot = path.resolve(process.argv[2] ?? '');
const repairRoot = path.resolve(process.argv[3] ?? '');
const bootstrapConfirmation = `BOOTSTRAP LUNIDEX-TEST WITH REVIEWED SCHEMA SHA ${REPAIR_SCHEMA_SHA}`;
const approvedWorkflowRefs = new Set([
  'refs/heads/master',
  'refs/heads/codex/tcg-binder-access-prerequisite',
  'refs/heads/codex/tcg-demo-account-transfer',
]);

function fail(message) {
  process.stderr.write(message + '\n');
  process.exit(1);
}

function gitHead(root) {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : '';
}

if (!process.argv[2] || !process.argv[3]) {
  fail('Refusing bootstrap: pinned migration source directories are required.');
}
if (process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch'
  || !approvedWorkflowRefs.has(process.env.E2E_AUTH_TEST_BOOTSTRAP_WORKFLOW_REF ?? '')) {
  fail('Refusing bootstrap: workflow dispatch must originate from the reviewed master or one of the two fixed PR refs.');
}
if (gitHead(masterRoot) !== MASTER_SCHEMA_SHA || gitHead(repairRoot) !== REPAIR_SCHEMA_SHA) {
  fail('Refusing bootstrap: migration source checkouts do not match the reviewed master and schema SHA pins.');
}

let migrationSql;
let connection;
try {
  migrationSql = assertMigrationSetAndBuildSql(masterRoot, repairRoot);
  connection = parseAndValidateTestTargets(
    process.env.E2E_AUTH_TEST_NEON_DATABASE_URL ?? '',
    process.env.E2E_AUTH_TEST_NEON_AUTH_BASE_URL ?? '',
    process.env.E2E_AUTH_TEST_NEON_AUTH_JWKS_URL ?? '',
  );
} catch (error) {
  fail(error instanceof Error ? error.message : 'Refusing bootstrap: static preflight failed.');
}

const emptyResult = runPsql(connection, READ_ONLY_EMPTY_SQL);
const emptyResultClass = classifyEmptySchemaResult(emptyResult);
if (emptyResultClass !== 'empty') {
  if (emptyResultClass === 'metadata-query-failed') {
    fail('Preflight failed (metadata_query_failed): endpoint connection or metadata-only SQL failed. Raw database details are suppressed; no migration was run.');
  }
  if (emptyResultClass === 'non-extension-schema-objects-present') {
    fail('Preflight failed (application_schema_nonempty): non-extension objects exist in public, app, or analytics. No migration was run.');
  }
  fail('Preflight failed (unexpected_metadata_result): schema metadata query returned an unexpected result. Raw output is suppressed; no migration was run.');
}

if (process.env.E2E_AUTH_TEST_BOOTSTRAP_MODE === 'preflight') {
  process.stdout.write('Preflight passed: pinned migration sources and isolated endpoint verified; app schemas are empty. No SQL was applied.\n');
  process.exit(0);
}

if (process.env.E2E_AUTH_TEST_BOOTSTRAP_MODE !== 'bootstrap'
  || process.env.E2E_AUTH_TEST_BOOTSTRAP_CONFIRMATION !== bootstrapConfirmation) {
  fail('Refusing bootstrap: choose bootstrap mode and type the exact reviewed schema confirmation.');
}

if (!runAtomicMigrationSet(connection, migrationSql)) {
  fail('Isolated schema bootstrap failed and the single transaction was rolled back; database output was suppressed.');
}

process.stdout.write('Isolated Lunidex test schema bootstrapped; metadata contracts passed. No rows were read.\n');
