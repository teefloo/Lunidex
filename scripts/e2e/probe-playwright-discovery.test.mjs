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
        assert.equal(options.env.E2E_AUTH_TEST_MODE, 'remote');
        assert.equal(options.env.E2E_AUTH_TEST_LOCAL, undefined);
        assert.equal(options.env.E2E_AUTH_TEST_BASE_URL, 'https://playwright-discovery.invalid');
        assert.equal(Object.keys(options.env).some((name) => name.startsWith('E2E_AUTH_TEST_NEON_')), false);
        assert.doesNotMatch(config, /webServer/);
        assert.ok(args.includes('e2e/tcg-authenticated-binder.spec.ts'));
        return {
          status: 0,
          stdout: `[authenticated-e2e] tests-discovered=1\n${rawTitle} ${rawPath}\nTotal: 1 test in 1 file\n`,
          stderr: rawMessage,
        };
      }

      assert.ok(args.includes('e2e/tcg-authenticated-binder.spec.ts'));
      assert.equal(options.env.E2E_AUTH_TEST_ENVIRONMENT, 'lunidex-test');
      assert.equal(options.env.E2E_AUTH_TEST_MODE, 'remote');
      assert.equal(options.env.E2E_AUTH_TEST_BASE_URL, 'https://playwright-discovery.invalid');
      assert.equal(options.env.E2E_AUTH_TEST_LOCAL, undefined);
      assert.equal(options.env.E2E_AUTH_TEST_SCHEMA_READY, '1');
      assert.equal(Object.keys(options.env).some((name) => name.startsWith('E2E_AUTH_TEST_NEON_')), false);
      assert.equal(Object.keys(options.env).some((name) => name.startsWith('NEON_')), false);
      return {
        status: 0,
        stdout: `[authenticated-e2e] tests-discovered=1\nListing tests:\n${rawTitle} ${rawPath}\nTotal: 1 test in 1 file\n`,
        stderr: rawMessage,
      };
    },
  });

  assert.deepEqual(result, {
    realCount: 1,
    minimalCount: 1,
    realReporterCount: 1,
    realCliCount: 1,
    realExitCode: 0,
    realErrorCategory: 'none',
    minimalReporterCount: 1,
    minimalCliCount: 1,
    minimalExitCode: 0,
    minimalErrorCategory: 'none',
    category: 'both_configs_found',
    requiredEnvMissingCount: 0,
    specPresent: true,
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].args.includes('--list'), true);
  assert.equal(calls[1].args.includes('--list'), true);
  assert.equal(existsSync(temporaryConfigPath), false);
  const summary = formatDiscoverySummary(result);
  assert.equal(summary, '::notice title=Sanitized Playwright discovery probe::expected_count=1 spec_present=true real_count=1 real_reporter_count=1 real_cli_count=1 real_exit_code=0 real_error_category=none minimal_count=1 minimal_reporter_count=1 minimal_cli_count=1 minimal_exit_code=0 minimal_error_category=none required_env_missing_count=0 category=both_configs_found\n');
  assert.doesNotMatch(summary, /PRIVATE TEST TITLE|private-worktree|account@example\.test|failure detail/);
});

test('summarizer classifies an empty suite in both configurations without retaining runner text', () => {
  const result = summarizeDiscoveryRuns(
    { status: 1, stdout: 'Total: 0 tests in 1 file\n', stderr: 'raw error message' },
    { status: 1, stdout: '[authenticated-e2e] tests-discovered=0\n', stderr: '/private/path/test.spec.ts' },
  );

  assert.deepEqual(result, {
    realCount: 0,
    minimalCount: 0,
    realReporterCount: -1,
    realCliCount: 0,
    realExitCode: 1,
    realErrorCategory: 'no_tests_found',
    minimalReporterCount: 0,
    minimalCliCount: -1,
    minimalExitCode: 1,
    minimalErrorCategory: 'runner_error',
    category: 'both_configs_empty',
  });
  assert.equal(formatDiscoverySummary(result), '::notice title=Sanitized Playwright discovery probe::expected_count=1 spec_present=unknown real_count=0 real_reporter_count=-1 real_cli_count=0 real_exit_code=1 real_error_category=no_tests_found minimal_count=0 minimal_reporter_count=0 minimal_cli_count=-1 minimal_exit_code=1 minimal_error_category=runner_error required_env_missing_count=-1 category=both_configs_empty\n');
});

test('unavailable counts use a numeric sentinel and a fixed probe failure category', () => {
  const result = summarizeDiscoveryRuns(
    { status: null, stdout: '', stderr: 'private path and error message' },
    { status: 0, stdout: 'no structured count here', stderr: '' },
  );

  assert.deepEqual(result, {
    realCount: -1,
    minimalCount: -1,
    realReporterCount: -1,
    realCliCount: -1,
    realExitCode: -1,
    realErrorCategory: 'process_not_started',
    minimalReporterCount: -1,
    minimalCliCount: -1,
    minimalExitCode: 0,
    minimalErrorCategory: 'none',
    category: 'probe_failed',
  });
  assert.equal(formatDiscoverySummary(result), '::notice title=Sanitized Playwright discovery probe::expected_count=1 spec_present=unknown real_count=-1 real_reporter_count=-1 real_cli_count=-1 real_exit_code=-1 real_error_category=process_not_started minimal_count=-1 minimal_reporter_count=-1 minimal_cli_count=-1 minimal_exit_code=0 minimal_error_category=none required_env_missing_count=-1 category=probe_failed\n');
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

  assert.equal(expected.realCount, 1);
  assert.equal(expected.minimalCount, 1);
  assert.equal(expected.realCliCount, 1);
  assert.equal(expected.minimalCliCount, 1);
  assert.equal(expected.category, 'both_configs_found');
  assert.equal(extra.realCount, 2);
  assert.equal(extra.minimalCount, 2);
  assert.equal(extra.category, 'unexpected_test_count');
  assert.match(formatDiscoverySummary(expected), /real_count=1 .*real_cli_count=1 .*minimal_count=1 .*minimal_cli_count=1 .*category=both_configs_found/);
  assert.match(formatDiscoverySummary(extra), /real_count=2 .*minimal_count=2 .*category=unexpected_test_count/);
});

test('discovery uses a fixed remote target and requires no authentication secrets', () => {
  const result = runPlaywrightDiscoveryProbe({
    projectRoot: resolve(new URL('../..', import.meta.url).pathname),
    sourceEnvironment: { PATH: '/runner/bin' },
    spawnSyncImpl(_command, args) {
      assert.equal(args.includes('--list'), true);
      return { status: 0, stdout: '[authenticated-e2e] tests-discovered=1\n', stderr: '' };
    },
  });

  assert.deepEqual(result, {
    realCount: 1,
    minimalCount: 1,
    realReporterCount: 1,
    realCliCount: -1,
    realExitCode: 0,
    realErrorCategory: 'none',
    minimalReporterCount: 1,
    minimalCliCount: -1,
    minimalExitCode: 0,
    minimalErrorCategory: 'none',
    category: 'both_configs_found',
    requiredEnvMissingCount: 0,
    specPresent: true,
  });
  assert.equal(formatDiscoverySummary(result), '::notice title=Sanitized Playwright discovery probe::expected_count=1 spec_present=true real_count=1 real_reporter_count=1 real_cli_count=-1 real_exit_code=0 real_error_category=none minimal_count=1 minimal_reporter_count=1 minimal_cli_count=-1 minimal_exit_code=0 minimal_error_category=none required_env_missing_count=0 category=both_configs_found\n');
  assert.doesNotMatch(formatDiscoverySummary(result), /secret|token|password|url|private/i);
});
