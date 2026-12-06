import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  EXPECTED_AUTH_HOST,
  EXPECTED_ENDPOINT_ID,
  isSyntheticAuthErrorCategory,
  isSyntheticAuthContractStatus,
} from './lunidex-test-neon.mjs';

const databaseUrl = `postgresql://test-role:test-password@${EXPECTED_ENDPOINT_ID}-pooler.c-10.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require`;
const authUrl = `https://${EXPECTED_AUTH_HOST}/auth`;
const scriptPath = fileURLToPath(new URL('./cleanup-synthetic-auth-accounts.mjs', import.meta.url));

test('cleanup runner publishes only sanitized fields and deletes only after both catalog contracts pass', () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'lunidex-auth-cleanup-'));
  const fakePsql = path.join(workspace, 'psql');
  const modePath = path.join(workspace, 'mode.txt');
  const tracePath = path.join(workspace, 'trace.txt');
  const outputPath = path.join(workspace, 'github-output.txt');
  const summaryPath = path.join(workspace, 'github-summary.md');
  const fakePsqlSource = `#!${process.execPath}\nconst fs = require('node:fs');\nconst path = require('node:path');\nconst args = process.argv.slice(2);\nconst sql = args[args.indexOf('--command') + 1] ?? '';\nconst mode = fs.readFileSync(path.join(__dirname, 'mode.txt'), 'utf8');\nconst trace = (value) => fs.appendFileSync(path.join(__dirname, 'trace.txt'), value + '\\n');\nif (sql.includes('pg_catalog.pg_class')) { trace('user-contract'); process.stdout.write('ready\\n'); }\nelse if (sql.includes('pg_catalog.pg_constraint')) { trace('cascade-contract'); process.stdout.write(mode === 'cascade-mismatch' ? 'auth_cascade_contract_mismatch\\n' : 'ready\\n'); }\nelse { trace('delete'); if (mode === 'delete-failure') { process.stderr.write('permission denied password=fake-secret cookie=fake-cookie\\n'); process.exit(17); } process.stdout.write(mode === 'malformed-count' ? 'lunidex-e2e+synthetic@example.test\\n' : '2\\n'); }\n`;

  try {
    writeFileSync(fakePsql, fakePsqlSource);
    chmodSync(fakePsql, 0o700);

    const baseEnvironment = {
      PATH: workspace + path.delimiter + (process.env.PATH ?? '/usr/bin:/bin'),
      ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
      GITHUB_ACTIONS: 'true',
      GITHUB_OUTPUT: outputPath,
      GITHUB_STEP_SUMMARY: summaryPath,
      E2E_AUTH_TEST_NEON_DATABASE_URL: databaseUrl,
      E2E_AUTH_TEST_NEON_AUTH_BASE_URL: authUrl,
      E2E_AUTH_TEST_NEON_AUTH_JWKS_URL: authUrl,
    };

    const invoke = (mode) => {
      writeFileSync(modePath, mode);
      writeFileSync(tracePath, '');
      writeFileSync(outputPath, '');
      writeFileSync(summaryPath, '');
      return spawnSync(process.execPath, [scriptPath], {
        env: baseEnvironment,
        encoding: 'utf8',
      });
    };

    const success = invoke('success');
    assert.equal(success.status, 0);
    assert.equal(readFileSync(tracePath, 'utf8'), 'user-contract\ncascade-contract\ndelete\n');
    assert.equal(readFileSync(outputPath, 'utf8'), 'cleanup_status=confirmed\nerror_category=none\ncontract_status=ready\n');
    assert.equal(readFileSync(summaryPath, 'utf8'), '### Synthetic Auth cleanup\n\nstatus: `confirmed`\nerror category: `none`\ncontract status: `ready`\n\n');
    assert.doesNotMatch(success.stdout, /lunidex-e2e|fake-secret|fake-cookie|count=2/i);
    assert.doesNotMatch(readFileSync(outputPath, 'utf8') + readFileSync(summaryPath, 'utf8'), /lunidex-e2e|fake-secret|fake-cookie|count=2/i);
    assert.doesNotMatch(success.stdout + readFileSync(outputPath, 'utf8') + readFileSync(summaryPath, 'utf8'), /\b\d+\b/);

    const cascadeMismatch = invoke('cascade-mismatch');
    assert.equal(cascadeMismatch.status, 1);
    assert.equal(readFileSync(tracePath, 'utf8'), 'user-contract\ncascade-contract\n');
    assert.match(readFileSync(outputPath, 'utf8'), /cleanup_status=unconfirmed\nerror_category=auth_cascade_contract_mismatch\ncontract_status=auth_cascade_contract_mismatch/);
    assert.doesNotMatch(cascadeMismatch.stdout, /lunidex-e2e|fake-secret|fake-cookie/i);

    const deleteFailure = invoke('delete-failure');
    assert.equal(deleteFailure.status, 1);
    assert.equal(readFileSync(tracePath, 'utf8'), 'user-contract\ncascade-contract\ndelete\n');
    assert.match(readFileSync(outputPath, 'utf8'), /cleanup_status=unconfirmed\nerror_category=permissions\ncontract_status=ready/);
    assert.doesNotMatch(deleteFailure.stdout + readFileSync(outputPath, 'utf8') + readFileSync(summaryPath, 'utf8'), /fake-secret|fake-cookie|lunidex-e2e/i);

    const malformedCount = invoke('malformed-count');
    assert.equal(malformedCount.status, 1);
    assert.match(readFileSync(outputPath, 'utf8'), /cleanup_status=unconfirmed\nerror_category=parsing\ncontract_status=ready/);
    assert.doesNotMatch(malformedCount.stdout + readFileSync(outputPath, 'utf8') + readFileSync(summaryPath, 'utf8'), /lunidex-e2e|fake-secret|fake-cookie/i);

    assert.equal(isSyntheticAuthErrorCategory('auth_cascade_contract_mismatch'), true);
    assert.equal(isSyntheticAuthContractStatus('auth_cascade_contract_mismatch'), true);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

