import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { join, resolve } from 'node:path';
import {
  formatDiscoverySummary,
  runPlaywrightDiscoveryProbe,
  summarizeDiscoveryRuns,
} from './probe-playwright-discovery.mjs';

test('differential probe publishes only counts and an enum, and removes its temporary config', () => {
  const projectRoot = mkdtempSync(join(tmpdir(), 'lunidex-discovery-unit-fixture-'));
  mkdirSync(join(projectRoot, 'e2e'), { recursive: true });
  writeFileSync(join(projectRoot, 'e2e/tcg-authenticated-binder.spec.ts'), '');
  try {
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
    assert.equal(summary, '::notice title=Sanitized Playwright discovery probe::target=binder expected_count=1 spec_present=true real_count=1 real_reporter_count=1 real_cli_count=1 real_exit_code=0 real_error_category=none minimal_count=1 minimal_reporter_count=1 minimal_cli_count=1 minimal_exit_code=0 minimal_error_category=none required_env_missing_count=0 category=both_configs_found\n');
    assert.doesNotMatch(summary, /PRIVATE TEST TITLE|private-worktree|account@example\.test|failure detail/);
  } finally {
    rmSync(projectRoot, { recursive: true, force: true });
  }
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
  assert.equal(formatDiscoverySummary(result), '::notice title=Sanitized Playwright discovery probe::target=binder expected_count=1 spec_present=unknown real_count=0 real_reporter_count=-1 real_cli_count=0 real_exit_code=1 real_error_category=no_tests_found minimal_count=0 minimal_reporter_count=0 minimal_cli_count=-1 minimal_exit_code=1 minimal_error_category=runner_error required_env_missing_count=-1 category=both_configs_empty\n');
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
  assert.equal(formatDiscoverySummary(result), '::notice title=Sanitized Playwright discovery probe::target=binder expected_count=1 spec_present=unknown real_count=-1 real_reporter_count=-1 real_cli_count=-1 real_exit_code=-1 real_error_category=process_not_started minimal_count=-1 minimal_reporter_count=-1 minimal_cli_count=-1 minimal_exit_code=0 minimal_error_category=none required_env_missing_count=-1 category=probe_failed\n');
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
  const projectRoot = mkdtempSync(join(tmpdir(), 'lunidex-discovery-unit-fixture-'));
  mkdirSync(join(projectRoot, 'e2e'), { recursive: true });
  writeFileSync(join(projectRoot, 'e2e/tcg-authenticated-binder.spec.ts'), '');
  try {
    const result = runPlaywrightDiscoveryProbe({
      projectRoot,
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
    assert.equal(formatDiscoverySummary(result), '::notice title=Sanitized Playwright discovery probe::target=binder expected_count=1 spec_present=true real_count=1 real_reporter_count=1 real_cli_count=-1 real_exit_code=0 real_error_category=none minimal_count=1 minimal_reporter_count=1 minimal_cli_count=-1 minimal_exit_code=0 minimal_error_category=none required_env_missing_count=0 category=both_configs_found\n');
    assert.doesNotMatch(formatDiscoverySummary(result), /secret|token|password|url|private/i);
  } finally {
    rmSync(projectRoot, { recursive: true, force: true });
  }
});
test('real Playwright discovery finds the selected authenticated test with both configurations', { timeout: 120_000 }, () => {
  const target = process.env.AUTHENTICATED_E2E_DISCOVERY_TARGET ?? 'binder';
  assert.ok(target === 'binder' || target === 'demo-transfer');
  const expectedCount = target === 'demo-transfer' ? 2 : 1;
  const result = runPlaywrightDiscoveryProbe({
    target,
    projectRoot: resolve(new URL('../..', import.meta.url).pathname),
  });

  assert.equal(result.specPresent, true);
  assert.equal(result.requiredEnvMissingCount, 0);
  assert.equal(result.category, 'both_configs_found');
  assert.equal(result.realCount, expectedCount);
  assert.equal(result.minimalCount, expectedCount);
  assert.equal(result.realExitCode, 0);
  assert.equal(result.minimalExitCode, 0);
});

test('demo transfer selection uses its fixed path and expects exactly two tests', () => {
  const projectRoot = mkdtempSync(join(tmpdir(), 'lunidex-demo-discovery-target-'));
  const specPath = 'e2e/tcg-authenticated-demo-transfer.spec.ts';
  mkdirSync(join(projectRoot, 'e2e'), { recursive: true });
  writeFileSync(join(projectRoot, specPath), '');
  const calls = [];

  try {
    const result = runPlaywrightDiscoveryProbe({
      target: 'demo-transfer',
      projectRoot,
      sourceEnvironment: { PATH: '/runner/bin' },
      spawnSyncImpl(_command, args, options) {
        calls.push(args);
        assert.ok(args.includes(specPath));
        assert.equal(Object.keys(options.env).some((name) => name.startsWith('E2E_AUTH_TEST_NEON_')), false);
        if (args.includes('--config')) {
          const config = readFileSync(args[args.indexOf('--config') + 1], 'utf8');
          assert.match(config, /tcg-authenticated-demo-transfer\.spec\.ts/);
        }
        return { status: 0, stdout: '[authenticated-e2e] tests-discovered=2\nTotal: 2 tests in 1 file\n', stderr: '' };
      },
    });

    assert.equal(result.specPresent, true);
    assert.equal(result.realCount, 2);
    assert.equal(result.minimalCount, 2);
    assert.equal(result.category, 'both_configs_found');
    assert.equal(calls.length, 2);
    assert.match(formatDiscoverySummary(result, 'demo-transfer'), /target=demo-transfer expected_count=2 spec_present=true/);
  } finally {
    rmSync(projectRoot, { recursive: true, force: true });
  }
});

test('unknown discovery targets fail closed without starting Playwright', () => {
  const result = runPlaywrightDiscoveryProbe({
    target: 'arbitrary-path',
    sourceEnvironment: { PATH: '/runner/bin' },
    spawnSyncImpl() {
      assert.fail('unknown targets must not start Playwright');
    },
  });

  assert.equal(result.category, 'probe_failed');
  assert.equal(result.specPresent, false);
  assert.match(formatDiscoverySummary(result, 'arbitrary-path'), /target=unknown expected_count=-1/);
});

test('a nonzero Playwright exit fails closed even when the reporter counted the expected test', () => {
  const result = summarizeDiscoveryRuns(
    { status: 1, stdout: '[authenticated-e2e] tests-discovered=1\n', stderr: '' },
    { status: 0, stdout: '[authenticated-e2e] tests-discovered=1\n', stderr: '' },
  );

  assert.equal(result.realCount, 1);
  assert.equal(result.minimalCount, 1);
  assert.equal(result.realErrorCategory, 'runner_error');
  assert.equal(result.category, 'probe_failed');
});
