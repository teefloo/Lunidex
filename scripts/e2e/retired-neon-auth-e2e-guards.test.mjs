import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const retiredEntrypoints = [
  'scripts/e2e/bootstrap-lunidex-test-schema.mjs',
  'scripts/e2e/check-lunidex-test-schema-readiness.mjs',
  'scripts/e2e/count-synthetic-auth-accounts.mjs',
  'scripts/e2e/cleanup-synthetic-auth-accounts.mjs',
  'scripts/e2e/start-lunidex-auth-test-app.mjs',
];

test('retired authenticated E2E entrypoints fail before psql or npm can be invoked', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'lunidex-retired-auth-e2e-'));
  const trace = path.join(directory, 'invoked.txt');
  const fakeBin = path.join(directory, 'bin');
  const fakePsql = path.join(fakeBin, 'psql');
  const fakeNpm = path.join(fakeBin, 'npm');
  const fakeCommand = `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(trace)}, process.argv[1] + '\\n');\n`;

  try {
    mkdirSync(fakeBin);
    writeFileSync(fakePsql, fakeCommand);
    writeFileSync(fakeNpm, fakeCommand);
    chmodSync(fakePsql, 0o700);
    chmodSync(fakeNpm, 0o700);

    for (const relativePath of retiredEntrypoints) {
      const result = spawnSync(process.execPath, [path.join(root, relativePath)], {
        cwd: root,
        encoding: 'utf8',
        env: {
          PATH: fakeBin,
          E2E_AUTH_TEST_DATABASE_URL: 'postgresql://retired.invalid/test',
          E2E_AUTH_TEST_BETTER_AUTH_SECRET: 'retired-test-marker',
          DATABASE_URL: 'postgresql://retired.invalid/test',
        },
      });
      assert.equal(result.status, 2, relativePath);
      assert.match(result.stderr, /Disabled:.*retired/i, relativePath);
      assert.doesNotMatch(result.stdout + result.stderr, /retired-test-marker/);
    }

    assert.equal(existsSync(trace), false, 'retired entrypoints must not spawn psql or npm');
    const docs = readFileSync(path.join(root, 'docs/testing/authenticated-e2e.md'), 'utf8');
    assert.match(docs, /fails closed before any database connection or SQL call/i);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
