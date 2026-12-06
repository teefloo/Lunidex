import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { resolve } from 'node:path';
import {
  formatDiscoverySummary,
  runPlaywrightDiscoveryProbe,
  summarizeDiscoveryRuns,
} from './probe-playwright-discovery.mjs';

test('differential probe publishes only counts and an enum, and removes its temporary config', () => {
  const projectRoot = resolve(new URL('../..', import.meta.url).pathname);
  const calls = [];
  let temporaryConfigPath;
  const rawTitle = 'PRIVATE TEST TITLE';
  const rawPath = '/tmp/private-worktree/tcg-authenticated-binder.spec.ts';
  const rawMessage = 'private account@example.test failure detail';

  const result = runPlaywrightDiscoveryProbe({
    projectRoot,
    playwrightCliPath: '/runner/node_modules/@playwright/test/cli.js',
    sourceEnvironment: {
      PATH: '/runner/bin',
      E2E_AUTH_TEST_NEON_DATABASE_URL: 'private-test-url-placeholder',
      E2E_AUTH_TEST_NEON_AUTH_BASE_URL: 'private-auth-url-placeholder',
      E2E_AUTH_TEST_NEON_AUTH_JWKS_URL: 'private-jwks-url-placeholder',
      E2E_AUTH_TEST_NEON_AUTH_COOKIE_SECRET: 'private-cookie-placeholder',
    },
    spawnSyncImpl(_command, args, options) {
      calls.push({ args, env: options.env });
      if (args.includes('--config')) {
        temporaryConfigPath = args[args.indexOf('--config') + 1];
        const config = readFileSync(temporaryConfigPath, 'utf8');
        assert.match(config, new RegExp(`testDir: ${JSON.stringify(JSON.stringify(resolve(projectRoot, 'e2e'))).slice(1, -1)}`));
        assert.match(config, /tcg-authenticated-binder\.spec\.ts/);
        assert.equal(options.env.E2E_AUTH_TESTS, '1');
        assert.equal(options.env.E2E_AUTH_TEST_LOCAL, '1');
        assert.equal(options.env.E2E_AUTH_TEST_NEON_AUTH_COOKIE_SECRET, 'discovery-only-placeholder');
        return {
          status: 0,
          stdout: `[authenticated-e2e] tests-discovered=3\n${rawTitle} ${rawPath}\n`,
          stderr: rawMessage,
        };
      }

      assert.ok(args.includes('tcg-authenticated-binder.spec.ts'));
      assert.equal(options.env.E2E_AUTH_TEST_ENVIRONMENT, 'lunidex-test');
      assert.equal(options.env.E2E_AUTH_TEST_MODE, 'remote');
      assert.equal(options.env.E2E_AUTH_TEST_LOCAL, '1');
      assert.equal(options.env.E2E_AUTH_TEST_SCHEMA_READY, '1');
  assert.equal(options.env.E2E_AUTH_TEST_NEON_DATABASE_URL, 'postgresql://discovery:discovery@localhost:5432/discovery_only');
      assert.equal(options.env.E2E_AUTH_TEST_NEON_AUTH_BASE_URL, 'https://auth.invalid');
      assert.equal(options.env.E2E_AUTH_TEST_NEON_AUTH_JWKS_URL, 'https://auth.invalid/.well-known/jwks.json');
      assert.equal(options.env.E2E_AUTH_TEST_NEON_AUTH_COOKIE_SECRET, 'discovery-only-placeholder');
      assert.equal(Object.keys(options.env).some((name) => name.startsWith('NEON_')), false);
      return {
        status: 1,
        stdout: `[authenticated-e2e] tests-discovered=0\nListing tests:\n${rawTitle} ${rawPath}\n[authenticated-e2e] tests-discovered=999\nTotal: 0 tests in 1 file\n`,
        stderr: rawMessage,
      };
    },
  });

  assert.deepEqual(result, {
    realCount: 0,
    minimalCount: 3,
    category: 'real_config_empty_minimal_found',
    requiredEnvMissingCount: 0,
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].args.includes('--list'), true);
  assert.equal(calls[1].args.includes('--list'), true);
  assert.equal(existsSync(temporaryConfigPath), false);
  const summary = formatDiscoverySummary(result);
  assert.equal(summary, '::notice title=Sanitized Playwright discovery probe::expected_count=1 real_count=0 minimal_count=3 required_env_missing_count=0 category=real_config_empty_minimal_found\n');
  assert.doesNotMatch(summary, /PRIVATE TEST TITLE|private-worktree|account@example\.test|failure detail/);
});

test('summarizer classifies an empty suite in both configurations without retaining runner text', () => {
  const result = summarizeDiscoveryRuns(
    { status: 1, stdout: 'Total: 0 tests in 1 file\n', stderr: 'raw error message' },
    { status: 1, stdout: '[authenticated-e2e] tests-discovered=0\n', stderr: '/private/path/test.spec.ts' },
  );

  assert.deepEqual(result, { realCount: 0, minimalCount: 0, category: 'both_configs_empty' });
  assert.equal(formatDiscoverySummary(result), '::notice title=Sanitized Playwright discovery probe::expected_count=1 real_count=0 minimal_count=0 required_env_missing_count=-1 category=both_configs_empty\n');
});

test('unavailable counts use a numeric sentinel and a fixed probe failure category', () => {
  const result = summarizeDiscoveryRuns(
    { status: null, stdout: '', stderr: 'private path and error message' },
    { status: 0, stdout: 'no structured count here', stderr: '' },
  );

  assert.deepEqual(result, { realCount: -1, minimalCount: -1, category: 'probe_failed' });
  assert.equal(formatDiscoverySummary(result), '::notice title=Sanitized Playwright discovery probe::expected_count=1 real_count=-1 minimal_count=-1 required_env_missing_count=-1 category=probe_failed\n');
});

test('only the single binder test is accepted as the exact expected discovery result', () => {
  const expected = summarizeDiscoveryRuns(
    { status: 0, stdout: 'Total: 1 test in 1 file\n', stderr: '' },
    { status: 0, stdout: 'Total: 1 test in 1 file\n', stderr: '' },
  );
  const extra = summarizeDiscoveryRuns(
    { status: 0, stdout: 'Total: 2 tests in 1 file\n', stderr: '' },
    { status: 0, stdout: 'Total: 2 tests in 1 file\n', stderr: '' },
  );

  assert.deepEqual(expected, { realCount: 1, minimalCount: 1, category: 'both_configs_found' });
  assert.deepEqual(extra, { realCount: 2, minimalCount: 2, category: 'unexpected_test_count' });
  assert.equal(formatDiscoverySummary(expected), '::notice title=Sanitized Playwright discovery probe::expected_count=1 real_count=1 minimal_count=1 required_env_missing_count=-1 category=both_configs_found\n');
  assert.equal(formatDiscoverySummary(extra), '::notice title=Sanitized Playwright discovery probe::expected_count=1 real_count=2 minimal_count=2 required_env_missing_count=-1 category=unexpected_test_count\n');
});
