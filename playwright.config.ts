import { defineConfig } from '@playwright/test';

const externalBaseUrl = process.env.E2E_BASE_URL;
const customCollectionsE2E = process.env.E2E_CUSTOM_COLLECTIONS === '1';
const investmentsE2E = process.env.E2E_INVESTMENTS === '1';
const authenticatedE2E = process.env.E2E_AUTH_TESTS === '1';
const authenticatedTestLocal = process.env.E2E_AUTH_TEST_LOCAL === '1';
const authenticatedTestMode = authenticatedTestLocal ? 'local' : process.env.E2E_AUTH_TEST_MODE;
const localPort = authenticatedE2E ? 3000 : investmentsE2E ? 3001 : 3000;

const requiredLocalTestSecrets = [
  'E2E_AUTH_TEST_DATABASE_URL',
  'E2E_AUTH_TEST_BETTER_AUTH_SECRET',
] as const;

if (authenticatedE2E) {
  if (process.env.E2E_AUTH_TEST_ENVIRONMENT !== 'lunidex-test') {
    throw new Error('Authenticated E2E requires E2E_AUTH_TEST_ENVIRONMENT=lunidex-test.');
  }
  if (process.env.E2E_AUTH_TEST_TELEMETRY_DISABLED !== '1') {
    throw new Error('Authenticated E2E requires telemetry to be disabled for the isolated test app.');
  }
  if (process.env.E2E_AUTH_TEST_SCHEMA_READY !== '1') {
    throw new Error('Authenticated E2E requires the versioned public application schema to be validated in lunidex-test. The runner never applies migrations.');
  }
  if (authenticatedTestMode !== 'local') {
    throw new Error('Authenticated E2E only supports a disposable local PostgreSQL 17 + Better Auth harness.');
  }
  const missing = requiredLocalTestSecrets.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error('Local authenticated E2E is missing dedicated test variables: ' + missing.join(', '));
  }
}

const selectedBaseUrl = authenticatedE2E ? `http://127.0.0.1:${localPort}` : externalBaseUrl;

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 5_000 },
  fullyParallel: false,
  workers: 1,
  reporter: authenticatedE2E ? [['./e2e/sanitized-auth-reporter.mjs']] : [['list']],
  outputDir: authenticatedE2E ? 'test-results/authenticated-e2e' : 'test-results/hermes-retest',
  testMatch: authenticatedE2E ? '**/tcg-authenticated-*.spec.ts' : '**/*.spec.ts',
  testIgnore: authenticatedE2E ? [] : ['**/tcg-authenticated-*.spec.ts'],
  use: {
    baseURL: selectedBaseUrl ?? `http://127.0.0.1:${localPort}`,
    browserName: 'chromium',
    headless: true,
    trace: process.env.CI && !authenticatedE2E ? 'retain-on-failure' : 'off',
    screenshot: 'off',
    video: 'off',
  },
  ...(authenticatedE2E && authenticatedTestMode === 'local' ? {
    webServer: {
      command: 'node scripts/e2e/start-lunidex-auth-test-app.mjs',
      url: `http://127.0.0.1:${localPort}`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        DATABASE_URL: process.env.E2E_AUTH_TEST_DATABASE_URL ?? '',
        BETTER_AUTH_SECRET: process.env.E2E_AUTH_TEST_BETTER_AUTH_SECRET ?? '',
        BETTER_AUTH_URL: `http://127.0.0.1:${localPort}`,
        BETTER_AUTH_TRUSTED_ORIGINS: `http://127.0.0.1:${localPort}`,
        NEXT_PUBLIC_BETTER_AUTH_ENABLED: 'true',
        E2E_AUTH_TESTS: '1',
        E2E_AUTH_TEST_LOCAL: '1',
        E2E_AUTH_TEST_ENVIRONMENT: 'lunidex-test',
        E2E_AUTH_TEST_TELEMETRY_DISABLED: '1',
        E2E_AUTH_TEST_SCHEMA_READY: process.env.E2E_AUTH_TEST_SCHEMA_READY ?? '',
      },
    },
  } : selectedBaseUrl ? {} : {
    webServer: {
      command: `npm run dev -- --hostname 127.0.0.1 --port ${localPort}`,
      url: `http://127.0.0.1:${localPort}`,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      env: {
        NEXT_TELEMETRY_DISABLED: '1',
        ...(customCollectionsE2E || investmentsE2E
          ? {
              NEXT_PUBLIC_ENABLE_AGENTATION: 'false',
              NEXT_PUBLIC_BETTER_AUTH_ENABLED: 'true',
            }
          : {}),
      },
    },
  }),
});
