import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PROJECT_ROOT = resolve(SCRIPT_DIRECTORY, '../..');
const DEFAULT_PLAYWRIGHT_CLI = resolve(DEFAULT_PROJECT_ROOT, 'node_modules/@playwright/test/cli.js');
const SANITIZED_REPORTER = resolve(DEFAULT_PROJECT_ROOT, 'e2e/sanitized-auth-reporter.mjs');
const LOCAL_AUTH_VARIABLES = [
  'E2E_AUTH_TEST_NEON_DATABASE_URL',
  'E2E_AUTH_TEST_NEON_AUTH_BASE_URL',
  'E2E_AUTH_TEST_NEON_AUTH_JWKS_URL',
  'E2E_AUTH_TEST_NEON_AUTH_COOKIE_SECRET',
];
const categoryNames = new Set([
  'both_configs_found',
  'unexpected_test_count',
  'real_config_empty_minimal_found',
  'minimal_config_empty_real_found',
  'both_configs_empty',
  'counts_differ',
  'probe_failed',
]);

function outputText(value) {
  if (typeof value === 'string') return value;
  return Buffer.isBuffer(value) ? value.toString('utf8') : '';
}

export function parseDiscoveredTestCount(stdout, stderr) {
  const combinedOutput = `${outputText(stdout)}\n${outputText(stderr)}`;
  const safeMarker = combinedOutput.match(/^\[authenticated-e2e\] tests-discovered=(\d+)\s*$/m);
  const cliCount = safeMarker
    ? safeMarker[1]
    : [...combinedOutput.matchAll(/^\s*Total:\s*(\d+)\s+tests?\b[^\r\n]*$/gim)].at(-1)?.[1];
  if (!cliCount) return null;
  const count = Number(cliCount);
  return Number.isSafeInteger(count) ? count : null;
}

export function summarizeDiscoveryRuns(realRun, minimalRun) {
  const realCount = parseDiscoveredTestCount(realRun?.stdout, realRun?.stderr);
  const minimalCount = parseDiscoveredTestCount(minimalRun?.stdout, minimalRun?.stderr);
  let category = 'probe_failed';

  if (realCount !== null && minimalCount !== null) {
    if (realCount === 1 && minimalCount === 1) category = 'both_configs_found';
    else if (realCount === 0 && minimalCount === 0) category = 'both_configs_empty';
    else if (realCount === 0) category = 'real_config_empty_minimal_found';
    else if (minimalCount === 0) category = 'minimal_config_empty_real_found';
    else if (realCount !== minimalCount) category = 'counts_differ';
    else category = 'unexpected_test_count';
  }

  return {
    realCount: realCount ?? -1,
    minimalCount: minimalCount ?? -1,
    category,
  };
}

export function formatDiscoverySummary(summary) {
  const safeCount = (value) => Number.isSafeInteger(value) && value >= 0 ? value : -1;
  const category = categoryNames.has(summary?.category) ? summary.category : 'probe_failed';
  return `::notice title=Sanitized Playwright discovery probe::expected_count=1 real_count=${safeCount(summary?.realCount)} minimal_count=${safeCount(summary?.minimalCount)} required_env_missing_count=${safeCount(summary?.requiredEnvMissingCount)} category=${category}\n`;
}

function allowlistedEnvironment(overrides = {}, sourceEnvironment = process.env) {
  return {
    PATH: sourceEnvironment.PATH ?? '/usr/bin:/bin',
    ...(sourceEnvironment.HOME ? { HOME: sourceEnvironment.HOME } : {}),
    ...(sourceEnvironment.TMPDIR ? { TMPDIR: sourceEnvironment.TMPDIR } : {}),
    CI: 'true',
    NEXT_TELEMETRY_DISABLED: '1',
    ...overrides,
  };
}

function runList(playwrightCliPath, args, cwd, env, outputDirectory, spawnSyncImpl) {
  return spawnSyncImpl(process.execPath, [playwrightCliPath, 'test', ...args, '--list', '--output', outputDirectory], {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60_000,
  });
}

/** Runs only Playwright test discovery and publishes numeric counts plus one enum. */
export function runPlaywrightDiscoveryProbe({
  projectRoot = DEFAULT_PROJECT_ROOT,
  playwrightCliPath = DEFAULT_PLAYWRIGHT_CLI,
  spawnSyncImpl = spawnSync,
  sourceEnvironment = process.env,
} = {}) {
  const root = resolve(projectRoot);
  let temporaryDirectory = null;
  let realRun = { status: null, stdout: '', stderr: '' };
  let minimalRun = { status: null, stdout: '', stderr: '' };
  let setupFailed = false;
  let cleanupFailed = false;

  try {
    temporaryDirectory = mkdtempSync(join(tmpdir(), 'lunidex-playwright-discovery-'));
    const temporaryConfigPath = join(temporaryDirectory, 'playwright.config.mjs');
    const temporaryConfig = [
      'export default {',
      `  testDir: ${JSON.stringify(resolve(root, 'e2e'))},`,
      "  testMatch: '**/tcg-authenticated-binder.spec.ts',",
      '  testIgnore: [],',
      `  reporter: [[${JSON.stringify(SANITIZED_REPORTER)}]],`,
      `  outputDir: ${JSON.stringify(join(temporaryDirectory, 'minimal-results'))},`,
      '};',
      '',
    ].join('\n');
    writeFileSync(temporaryConfigPath, temporaryConfig, { mode: 0o600 });

    const requiredEnvMissingCount = LOCAL_AUTH_VARIABLES.filter((name) => !sourceEnvironment[name]).length;
    const placeholders = {
      E2E_AUTH_TEST_NEON_DATABASE_URL: 'postgresql://discovery:discovery@localhost:5432/discovery_only',
      E2E_AUTH_TEST_NEON_AUTH_BASE_URL: 'https://auth.invalid',
      E2E_AUTH_TEST_NEON_AUTH_JWKS_URL: 'https://auth.invalid/.well-known/jwks.json',
      E2E_AUTH_TEST_NEON_AUTH_COOKIE_SECRET: 'discovery-only-placeholder',
    };
    const safeLocalAuthEnvironment = Object.fromEntries(LOCAL_AUTH_VARIABLES.map((name) => [
      name,
      sourceEnvironment[name] ? placeholders[name] : '',
    ]));
    const realEnvironment = allowlistedEnvironment({
      E2E_AUTH_TESTS: '1',
      E2E_AUTH_TEST_MODE: 'remote',
      E2E_AUTH_TEST_LOCAL: '1',
      E2E_AUTH_TEST_ENVIRONMENT: 'lunidex-test',
      E2E_AUTH_TEST_TELEMETRY_DISABLED: '1',
      E2E_AUTH_TEST_SCHEMA_READY: '1',
      ...safeLocalAuthEnvironment,
    }, sourceEnvironment);
    const minimalEnvironment = { ...realEnvironment };

    realRun = runList(
      playwrightCliPath,
      ['tcg-authenticated-binder.spec.ts'],
      root,
      realEnvironment,
      join(temporaryDirectory, 'real-results'),
      spawnSyncImpl,
    );
    minimalRun = runList(
      playwrightCliPath,
      ['--config', temporaryConfigPath],
      root,
      minimalEnvironment,
      join(temporaryDirectory, 'minimal-results'),
      spawnSyncImpl,
    );
  } catch {
    setupFailed = true;
  } finally {
    if (temporaryDirectory) {
      try {
        rmSync(temporaryDirectory, { force: true, recursive: true });
      } catch {
        cleanupFailed = true;
      }
    }
  }

  const summary = summarizeDiscoveryRuns(realRun, minimalRun);
  const requiredEnvMissingCount = LOCAL_AUTH_VARIABLES.filter((name) => !sourceEnvironment[name]).length;
  if (setupFailed || cleanupFailed) return { ...summary, category: 'probe_failed', requiredEnvMissingCount };
  return { ...summary, requiredEnvMissingCount };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const summary = runPlaywrightDiscoveryProbe();
  process.stdout.write(formatDiscoverySummary(summary));
  if (summary.category !== 'both_configs_found' || summary.requiredEnvMissingCount !== 0) process.exitCode = 1;
}
