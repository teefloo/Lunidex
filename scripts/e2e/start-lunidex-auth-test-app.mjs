import { spawn } from 'node:child_process';
import { parseAndValidateTestTargets } from './lunidex-test-neon.mjs';

const required = {
  authBaseUrl: 'E2E_AUTH_TEST_NEON_AUTH_BASE_URL',
  authJwksUrl: 'E2E_AUTH_TEST_NEON_AUTH_JWKS_URL',
  authCookieSecret: 'E2E_AUTH_TEST_NEON_AUTH_COOKIE_SECRET',
  databaseUrl: 'E2E_AUTH_TEST_NEON_DATABASE_URL',
};

if (process.env.E2E_AUTH_TESTS !== '1'
  || process.env.E2E_AUTH_TEST_LOCAL !== '1'
  || process.env.E2E_AUTH_TEST_ENVIRONMENT !== 'lunidex-test'
  || process.env.E2E_AUTH_TEST_TELEMETRY_DISABLED !== '1'
  || process.env.E2E_AUTH_TEST_SCHEMA_READY !== '1') {
  process.stderr.write('Refusing to start isolated authenticated E2E app; test-only mode, telemetry disablement, and validated schema markers are required.\n');
  process.exit(2);
}

const values = Object.fromEntries(Object.entries(required).map(([key, variable]) => [key, process.env[variable] ?? '']));
const missing = Object.entries(required)
  .filter(([key]) => !values[key])
  .map(([, variable]) => variable);

if (missing.length > 0) {
  process.stderr.write('Refusing to start isolated authenticated E2E app; missing dedicated test variables: ' + missing.join(', ') + '\n');
  process.exit(2);
}

try {
  parseAndValidateTestTargets(values.databaseUrl, values.authBaseUrl, values.authJwksUrl);
} catch {
  process.stderr.write('Refusing to start isolated authenticated E2E app; the dedicated test endpoint identity check failed.\n');
  process.exit(2);
}

// Deliberately pass an allowlisted child environment with test-only auth values
// and integrations disabled. Next.js never inherits ambient production secrets.
const env = {
  PATH: process.env.PATH ?? '/usr/bin:/bin',
  ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
  ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
  NODE_ENV: 'development',
  NEXT_TELEMETRY_DISABLED: '1',
  NEXT_PUBLIC_NEON_AUTH_URL: 'http://127.0.0.1:3000/api/auth',
  NEON_AUTH_BASE_URL: values.authBaseUrl,
  NEON_AUTH_JWKS_URL: values.authJwksUrl,
  NEON_AUTH_COOKIE_SECRET: values.authCookieSecret,
  NEON_DATABASE_URL: values.databaseUrl,
  NEON_AUTH_JWT_ISSUER: '',
  NEON_AUTH_JWT_AUDIENCE: '',
  NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: '',
  NEXT_PUBLIC_POSTHOG_HOST: '',
  NEXT_PUBLIC_POSTHOG_ENABLED: 'false',
  NEXT_PUBLIC_POSTHOG_ENVIRONMENT: 'isolated-test',
  NEXT_PUBLIC_POSTHOG_REPLAY_SAMPLE_RATE: '0',
  NEXT_PUBLIC_SENTRY_DSN: '',
  SENTRY_DSN: '',
  SENTRY_ORG: '',
  SENTRY_PROJECT: '',
  SENTRY_AUTH_TOKEN: '',
  NEXT_PUBLIC_SENTRY_ENVIRONMENT: 'isolated-test',
  NEXT_PUBLIC_SENTRY_RELEASE: 'isolated-e2e-test',
  SENTRY_ENVIRONMENT: 'isolated-test',
  SENTRY_RELEASE: 'isolated-e2e-test',
  NEXT_PUBLIC_APP_RELEASE: 'isolated-e2e-test',
  NEXT_PUBLIC_ENABLE_AGENTATION: 'false',
  NEXT_PUBLIC_GOOGLE_VERIFICATION: '',
  SUPABASE_URL: '',
  SUPABASE_SERVICE_ROLE_KEY: '',
  SUPABASE_DB_URL: '',
  LUNIDEX_API_KEY: '',
  LUNIDEX_CRON_SECRET: '',
  CRON_SECRET: '',
  CONTACT_FROM_EMAIL: '',
  CONTACT_TO_EMAIL: '',
  RESEND_API_KEY: '',
  LUNIDEX_HEAP_SAMPLER_DIAGNOSTIC: 'false',
  LUNIDEX_SITEMAP_CACHE_DIR: '',
  LUNIDEX_VAPID_PRIVATE_KEY: '',
  LUNIDEX_VAPID_SUBJECT: '',
  VAPID_PRIVATE_KEY: '',
  VAPID_SUBJECT: '',
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: '',
};

const child = spawn('npm', ['run', 'dev', '--', '--hostname', '127.0.0.1', '--port', '3000'], {
  env,
  // The app is submitted synthetic credentials; do not forward development
  // server or browser-facing error output to the Actions log.
  stdio: 'ignore',
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}

child.on('error', () => {
  process.stderr.write('Could not start the isolated authenticated E2E app.\n');
  process.exitCode = 2;
});
child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
