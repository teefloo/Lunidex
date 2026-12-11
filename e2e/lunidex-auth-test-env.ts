import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { BrowserContext, Locator, Page } from '@playwright/test';

export interface SyntheticCredentials {
  name: string;
  email: string;
  password: string;
}

/** English auth dialog title rendered by AuthModal for the /en E2E routes. */
export const SIGN_IN_DIALOG_TITLE = 'Sign in or create an account';

export type AuthFlowPhase =
  | 'session-api-confirmation-started'
  | 'session-api-probe-retrying'
  | 'session-api-confirmed'
  | 'session-api-confirmation-timed-out'
  | 'cleanup-session-identity-check-started'
  | 'cleanup-session-identity-confirmed'
  | 'cleanup-session-identity-mismatch'
  | 'cleanup-signin-session-mismatch'
  | 'session-signin-trigger-wait-started'
  | 'session-signin-trigger-visible'
  | 'session-signin-dialog-wait-started'
  | 'session-signin-dialog-visible'
  | 'session-signin-form-visible'
  | 'session-signin-submit-started'
  | 'session-signin-dialog-close-wait-started'
  | 'session-signin-dialog-closed'
  | 'cleanup-dashboard-navigation-started'
  | 'cleanup-dashboard-navigation-complete'
  | 'cleanup-account-email-probe-started'
  | 'cleanup-account-email-visible'
  | 'cleanup-account-email-missing'
  | 'cleanup-signout-probe-started'
  | 'cleanup-signout-visible'
  | 'cleanup-signout-started'
  | 'cleanup-signout-complete'
  | 'cleanup-login-started'
  | 'cleanup-dashboard-reopen-started'
  | 'cleanup-dashboard-reopened'
  | 'cleanup-account-email-recheck-started'
  | 'cleanup-account-email-restored'
  | 'cleanup-account-email-still-missing'
  | 'cleanup-delete-button-wait-started'
  | 'cleanup-delete-button-visible'
  | 'cleanup-deletion-request-started'
  | 'cleanup-deletion-prompt-received'
  | 'cleanup-deletion-prompt-accept-failed'
  | 'cleanup-deletion-result-wait-started'
  | 'cleanup-delete-api-no-request'
  | 'cleanup-delete-api-204'
  | 'cleanup-delete-api-202'
  | 'cleanup-delete-api-503'
  | 'cleanup-delete-api-4xx'
  | 'cleanup-delete-api-5xx'
  | 'cleanup-delete-api-other'
  | 'cleanup-deletion-confirmed'
  | 'cleanup-deletion-incomplete';

type PhaseReporter = (phase: AuthFlowPhase) => void;

const isSyntheticAccountEmail = (email: string): boolean => (
  /^lunidex-e2e\+[0-9a-f]{32}@example\.test$/.test(email)
);

export interface RemoteUserState {
  accountId?: string;
  data: Record<string, unknown>;
  updatedAt: string | null;
}

const configuredBaseUrl = process.env.E2E_AUTH_TEST_BASE_URL;
const productionDomain = (hostname: string): boolean => (
  hostname === 'lunidex.app' || hostname.endsWith('.lunidex.app')
);

function safeTestTarget(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !productionDomain(url.hostname);
  } catch {
    return false;
  }
}

const localTestVariables = [
  'E2E_AUTH_TEST_NEON_AUTH_BASE_URL',
  'E2E_AUTH_TEST_NEON_AUTH_JWKS_URL',
  'E2E_AUTH_TEST_NEON_AUTH_COOKIE_SECRET',
  'E2E_AUTH_TEST_NEON_DATABASE_URL',
] as const;

function safeLocalTestTarget(): boolean {
  if (process.env.E2E_AUTH_TEST_LOCAL !== '1') return false;
  return localTestVariables.every((name) => Boolean(process.env[name]));
}

function getAuthTestBaseUrl(): string | null {
  if (process.env.E2E_AUTH_TEST_LOCAL === '1') return 'http://127.0.0.1:3000';
  return configuredBaseUrl ?? null;
}

function isConfiguredAuthTestTarget(): boolean {
  return process.env.E2E_AUTH_TEST_LOCAL === '1'
    ? safeLocalTestTarget()
    : process.env.E2E_AUTH_TEST_MODE === 'remote' && safeTestTarget(configuredBaseUrl);
}

export const authE2EEnabled = process.env.E2E_AUTH_TESTS === '1'
  && process.env.E2E_AUTH_TEST_ENVIRONMENT === 'lunidex-test'
  && process.env.E2E_AUTH_TEST_TELEMETRY_DISABLED === '1'
  && process.env.E2E_AUTH_TEST_SCHEMA_READY === '1'
  && isConfiguredAuthTestTarget();

export const authE2ESkipReason = 'Use E2E_AUTH_TEST_MODE=remote with E2E_AUTH_TEST_BASE_URL for an isolated HTTPS app outside *.lunidex.app, or E2E_AUTH_TEST_LOCAL=1 with all E2E_AUTH_TEST_NEON_* variables. Set E2E_AUTH_TEST_ENVIRONMENT=lunidex-test, E2E_AUTH_TEST_TELEMETRY_DISABLED=1, and E2E_AUTH_TEST_SCHEMA_READY=1 only after the versioned public application schema is validated. The suite never applies migrations.';

export function createSyntheticCredentials(label: string): SyntheticCredentials {
  const suffix = randomUUID().replaceAll('-', '');
  return {
    name: 'Lunidex E2E ' + label + ' ' + suffix.slice(0, 8),
    email: 'lunidex-e2e+' + suffix + '@example.test',
    password: 'E2e!' + suffix + 'x',
  };
}

export async function blockTelemetryRequests(context: BrowserContext): Promise<string[]> {
  const blockedHosts: string[] = [];
  await context.route('**/*', async (route) => {
    const hostname = new URL(route.request().url()).hostname.toLowerCase();
    if (/(posthog|sentry|segment|mixpanel|amplitude|clarity)/.test(hostname)) {
      blockedHosts.push(hostname);
      await route.abort();
      return;
    }
    await route.continue();
  });
  return blockedHosts;
}

export async function rejectCookieBanner(page: Page): Promise<void> {
  const reject = page.getByRole('button', { name: 'Reject all', exact: true });
  if (await reject.isVisible().catch(() => false)) await reject.click();
}

export async function openDashboardAccountSection(page: Page, timeoutMs = 15_000): Promise<Locator> {
  const section = page
    .locator('details.dashboard-section')
    .filter({ has: page.locator('summary', { hasText: 'Account and data' }) })
    .first();
  await section.waitFor({ state: 'visible', timeout: timeoutMs });
  const isOpen = await section.evaluate((element) => (element as HTMLDetailsElement).open);
  if (!isOpen) {
    await section.locator('summary').first().click({ timeout: timeoutMs });
  }
  await section.locator('.dashboard-section-content').waitFor({ state: 'visible', timeout: timeoutMs });
  return section;
}

/** Finds the auth modal by its form, even while another dialog remains open. */
export function getAuthDialog(page: Page): Locator {
  return page.getByRole('dialog').filter({
    has: page.getByRole('textbox', { name: 'Email', exact: true }),
  });
}

/** Keeps synthetic credential values out of Playwright's action error logs. */
async function fillSyntheticField(
  locator: Locator,
  value: string,
  field: 'name' | 'email' | 'password',
): Promise<void> {
  try {
    await locator.fill(value, { timeout: 10_000 });
  } catch {
    throw new Error('Authenticated E2E could not fill the synthetic ' + field + ' field.');
  }
}

export async function signUpInOpenDialog(
  page: Page,
  credentials: SyntheticCredentials,
  initialMode: 'signin' | 'signup',
): Promise<void> {
  const dialog = getAuthDialog(page);
  await dialog.waitFor({ state: 'visible', timeout: 20_000 });
  if (initialMode === 'signin') {
    await dialog.getByRole('button', { name: 'Create account', exact: true }).last().click({ timeout: 10_000 });
  }
  await fillSyntheticField(dialog.getByRole('textbox', { name: 'Name', exact: true }), credentials.name, 'name');
  await fillSyntheticField(dialog.getByRole('textbox', { name: 'Email', exact: true }), credentials.email, 'email');
  await fillSyntheticField(dialog.getByLabel('Password', { exact: true }), credentials.password, 'password');
  await dialog.getByRole('button', { name: 'Create account', exact: true }).first().click({ timeout: 10_000 });
  await dialog.waitFor({ state: 'hidden', timeout: 20_000 });
}

export async function signInInOpenDialog(page: Page, credentials: SyntheticCredentials): Promise<void> {
  const dialog = getAuthDialog(page);
  await dialog.waitFor({ state: 'visible', timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).last().click({ timeout: 10_000 });
  await dialog.getByRole('heading', { name: SIGN_IN_DIALOG_TITLE, exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
  await fillSyntheticField(dialog.getByRole('textbox', { name: 'Email', exact: true }), credentials.email, 'email');
  await fillSyntheticField(dialog.getByLabel('Password', { exact: true }), credentials.password, 'password');
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).first().click({ timeout: 10_000 });
  await dialog.waitFor({ state: 'hidden', timeout: 20_000 });
}

export async function signInFromHeader(
  page: Page,
  credentials: SyntheticCredentials,
  reportPhase: PhaseReporter = () => {},
): Promise<string> {
  reportPhase('session-api-confirmation-started');
  try {
    const activeSessionId = await readAuthSessionUserId(page, 5_000);
    reportPhase('session-api-confirmed');
    return activeSessionId;
  } catch {
    // A public Dashboard link is not evidence of an authenticated session.
  }

  const openSignIn = page.getByRole('button', { name: 'Sign in', exact: true }).first();
  reportPhase('session-signin-trigger-wait-started');
  await openSignIn.waitFor({ state: 'visible', timeout: 10_000 });
  reportPhase('session-signin-trigger-visible');
  await openSignIn.click({ timeout: 10_000 });
  reportPhase('session-signin-dialog-wait-started');
  const dialog = getAuthDialog(page);
  await dialog.waitFor({ state: 'visible', timeout: 20_000 });
  reportPhase('session-signin-dialog-visible');
  await dialog.getByRole('heading', { name: SIGN_IN_DIALOG_TITLE, exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
  reportPhase('session-signin-form-visible');
  await fillSyntheticField(dialog.getByRole('textbox', { name: 'Email', exact: true }), credentials.email, 'email');
  await fillSyntheticField(dialog.getByLabel('Password', { exact: true }), credentials.password, 'password');
  reportPhase('session-signin-submit-started');
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).first().click({ timeout: 10_000 });
  reportPhase('session-signin-dialog-close-wait-started');
  await dialog.waitFor({ state: 'hidden', timeout: 30_000 });
  reportPhase('session-signin-dialog-closed');
  return ensureSignedIn(page, reportPhase);
}

/** Delete only an account created by this suite, through its normal account UI. */
export function deleteSyntheticAccountThroughUi(
  page: Page,
  credentials: SyntheticCredentials,
  reportPhase?: PhaseReporter,
): Promise<boolean>;
export function deleteSyntheticAccountThroughUi(
  page: Page,
  credentials: SyntheticCredentials,
  expectedAccountId: string | null | undefined,
  reportPhase?: PhaseReporter,
): Promise<boolean>;
export async function deleteSyntheticAccountThroughUi(
  page: Page,
  credentials: SyntheticCredentials,
  expectedAccountIdOrReporter?: string | null | PhaseReporter,
  reportPhaseArgument: PhaseReporter = () => {},
): Promise<boolean> {
  const expectedAccountId = typeof expectedAccountIdOrReporter === 'function'
    ? undefined
    : expectedAccountIdOrReporter;
  const reportPhase = typeof expectedAccountIdOrReporter === 'function'
    ? expectedAccountIdOrReporter
    : reportPhaseArgument;
  if (!isSyntheticAccountEmail(credentials.email)) return false;

  reportPhase('cleanup-session-identity-check-started');
  const initialSessionId = await readAuthSessionUserId(page, 5_000).catch(() => null);
  if (initialSessionId && (!expectedAccountId || initialSessionId !== expectedAccountId)) {
    reportPhase('cleanup-session-identity-mismatch');
    return false;
  }
  let verifiedSessionId = initialSessionId;

  reportPhase('cleanup-dashboard-navigation-started');
  await page.goto('/en/dashboard', { waitUntil: 'domcontentloaded', timeout: 15_000 });
  await rejectCookieBanner(page);
  await openDashboardAccountSection(page, 15_000);
  reportPhase('cleanup-dashboard-navigation-complete');
  reportPhase('cleanup-account-email-probe-started');
  const accountEmail = page.getByText(credentials.email, { exact: true });
  await accountEmail.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
  const accountEmailVisible = await accountEmail.isVisible().catch(() => false);
  reportPhase(accountEmailVisible ? 'cleanup-account-email-visible' : 'cleanup-account-email-missing');
  if (!accountEmailVisible || !expectedAccountId || !initialSessionId) {
    const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
    reportPhase('cleanup-signout-probe-started');
    await signOut.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
    if (await signOut.isVisible().catch(() => false)) {
      reportPhase('cleanup-signout-visible');
      reportPhase('cleanup-signout-started');
      await signOut.click({ timeout: 10_000 });
      await page.getByRole('button', { name: 'Sign in', exact: true }).first().waitFor({ state: 'visible', timeout: 20_000 });
      reportPhase('cleanup-signout-complete');
    }
    reportPhase('cleanup-login-started');
    const signedInAccountId = await signInFromHeader(page, credentials, reportPhase);
    if (expectedAccountId && signedInAccountId !== expectedAccountId) {
      reportPhase('cleanup-signin-session-mismatch');
      return false;
    }
    verifiedSessionId = signedInAccountId;
    reportPhase('cleanup-dashboard-reopen-started');
    await page.goto('/en/dashboard', { waitUntil: 'domcontentloaded', timeout: 15_000 });
    await rejectCookieBanner(page);
    await openDashboardAccountSection(page, 15_000);
    reportPhase('cleanup-dashboard-reopened');
    reportPhase('cleanup-account-email-recheck-started');
    await accountEmail.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
    if (!await accountEmail.isVisible().catch(() => false)) {
      reportPhase('cleanup-account-email-still-missing');
      return false;
    }
    reportPhase('cleanup-account-email-restored');
  }

  const deletionSessionId = await readAuthSessionUserId(page, 5_000).catch(() => null);
  if (!deletionSessionId
    || (expectedAccountId ? deletionSessionId !== expectedAccountId : deletionSessionId !== verifiedSessionId)) {
    reportPhase('cleanup-session-identity-mismatch');
    return false;
  }
  reportPhase('cleanup-session-identity-confirmed');

  let promptCount = 0;
  const handlePrompt = async (dialog: import('@playwright/test').Dialog): Promise<void> => {
    if (dialog.type() !== 'prompt') {
      await dialog.dismiss();
      return;
    }
    promptCount += 1;
    reportPhase('cleanup-deletion-prompt-received');
    try {
      await dialog.accept(promptCount === 1 ? 'DELETE' : credentials.password);
    } catch {
      reportPhase('cleanup-deletion-prompt-accept-failed');
      throw new Error('Authenticated E2E could not confirm synthetic account deletion.');
    }
  };
  page.on('dialog', handlePrompt);
  try {
    const deleteButton = page.getByRole('button', { name: 'Delete account', exact: true });
    reportPhase('cleanup-delete-button-wait-started');
    await deleteButton.waitFor({ state: 'visible', timeout: 10_000 });
    reportPhase('cleanup-delete-button-visible');
    reportPhase('cleanup-deletion-request-started');
    const deleteResponsePromise = page.waitForResponse(
      (response) => {
        if (response.request().method() !== 'DELETE') return false;
        try {
          return new URL(response.url()).pathname === '/api/account';
        } catch {
          return false;
        }
      },
      { timeout: 20_000 },
    ).catch(() => null);
    await deleteButton.click({ timeout: 10_000 });
    reportPhase('cleanup-deletion-result-wait-started');
    const deleteResponse = await deleteResponsePromise;
    if (!deleteResponse) {
      reportPhase('cleanup-delete-api-no-request');
      return false;
    }
    const status = deleteResponse.status();
    if (status === 204) {
      reportPhase('cleanup-delete-api-204');
    } else if (status === 202) {
      reportPhase('cleanup-delete-api-202');
      return false;
    } else if (status === 503) {
      reportPhase('cleanup-delete-api-503');
      return false;
    } else if (status >= 400 && status < 500) {
      reportPhase('cleanup-delete-api-4xx');
      return false;
    } else if (status >= 500) {
      reportPhase('cleanup-delete-api-5xx');
      return false;
    } else {
      reportPhase('cleanup-delete-api-other');
      return false;
    }
    await page.getByRole('button', { name: 'Sign in', exact: true }).first().waitFor({ state: 'visible', timeout: 30_000 });
    const deletionConfirmed = promptCount === 2;
    reportPhase(deletionConfirmed ? 'cleanup-deletion-confirmed' : 'cleanup-deletion-incomplete');
    return deletionConfirmed;
  } finally {
    page.off('dialog', handlePrompt);
  }
}

export function cleanupSyntheticAccountInLunidexTest(
  credentials: SyntheticCredentials,
  reportPhase: PhaseReporter = () => {},
): boolean {
  if (!isSyntheticAccountEmail(credentials.email)) return false;
  if (process.env.E2E_AUTH_TEST_ENVIRONMENT !== 'lunidex-test') return false;

  const databaseUrl = process.env.E2E_AUTH_TEST_NEON_DATABASE_URL;
  const authBaseUrl = process.env.E2E_AUTH_TEST_NEON_AUTH_BASE_URL;
  const authJwksUrl = process.env.E2E_AUTH_TEST_NEON_AUTH_JWKS_URL;
  if (!databaseUrl || !authBaseUrl || !authJwksUrl) {
    reportPhase('cleanup-deletion-incomplete');
    return false;
  }

  const env: Partial<NodeJS.ProcessEnv> = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
    E2E_AUTH_TEST_NEON_DATABASE_URL: databaseUrl,
    E2E_AUTH_TEST_NEON_AUTH_BASE_URL: authBaseUrl,
    E2E_AUTH_TEST_NEON_AUTH_JWKS_URL: authJwksUrl,
  };

  const cleanupResult = spawnSync(
    process.execPath,
    [path.resolve(process.cwd(), 'scripts/e2e/cleanup-synthetic-auth-accounts.mjs')],
    { env: env as NodeJS.ProcessEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  );
  if (cleanupResult.error || cleanupResult.status !== 0) {
    reportPhase('cleanup-deletion-incomplete');
    return false;
  }

  const countResult = spawnSync(
    process.execPath,
    [path.resolve(process.cwd(), 'scripts/e2e/count-synthetic-auth-accounts.mjs'), 'after'],
    { env: env as NodeJS.ProcessEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  );
  const verifiedZero = !countResult.error
    && countResult.status === 0
    && typeof countResult.stdout === 'string'
    && countResult.stdout.includes('synthetic_auth_account_count_status=verified_zero');
  reportPhase(verifiedZero ? 'cleanup-deletion-confirmed' : 'cleanup-deletion-incomplete');
  return verifiedZero;
}

export function ensureSignedIn(page: Page, reportPhase?: PhaseReporter): Promise<string>;
export function ensureSignedIn(
  page: Page,
  credentials: SyntheticCredentials | undefined,
  reportPhase?: PhaseReporter,
): Promise<string>;
export async function ensureSignedIn(
  page: Page,
  credentialsOrReporter?: SyntheticCredentials | PhaseReporter,
  reportPhaseArgument: PhaseReporter = () => {},
): Promise<string> {
  const reportPhase = typeof credentialsOrReporter === 'function'
    ? credentialsOrReporter
    : reportPhaseArgument;
  reportPhase('session-api-confirmation-started');
  const deadline = Date.now() + 30_000;
  let reportedRetry = false;

  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    try {
      const sessionUserId = await readAuthSessionUserId(page, Math.max(1, Math.min(5_000, remaining)));
      reportPhase('session-api-confirmed');
      return sessionUserId;
    } catch {
      if (!reportedRetry) {
        reportPhase('session-api-probe-retrying');
        reportedRetry = true;
      }
      const waitMs = Math.min(250, deadline - Date.now());
      if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  reportPhase('session-api-confirmation-timed-out');
  throw new Error('Authenticated E2E did not confirm a session through the current browser context.');
}

export async function readRemoteUserState(page: Page): Promise<RemoteUserState> {
  const baseUrl = getAuthTestBaseUrl();
  if (!baseUrl) throw new Error('Missing isolated authenticated E2E target.');
  const response = await page.context().request.get(new URL('/api/user-state', baseUrl).toString(), {
    headers: { accept: 'application/json' },
    timeout: 15_000,
  });
  if (!response.ok()) throw new Error('Synthetic test account state endpoint did not return a successful response.');
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Synthetic test account state endpoint returned an invalid response.');
  }
  const candidate = payload as { accountId?: unknown; data?: unknown; updatedAt?: unknown };
  if (!(candidate.accountId === undefined || typeof candidate.accountId === 'string')
    || !candidate.data
    || typeof candidate.data !== 'object'
    || Array.isArray(candidate.data)
    || !(candidate.updatedAt === null || typeof candidate.updatedAt === 'string')) {
    throw new Error('Synthetic test account state response did not match the test contract.');
  }
  return {
    ...(typeof candidate.accountId === 'string' ? { accountId: candidate.accountId } : {}),
    data: candidate.data as Record<string, unknown>,
    updatedAt: candidate.updatedAt,
  };
}

export async function readAuthSessionUserId(page: Page, timeoutMs = 15_000): Promise<string> {
  const baseUrl = getAuthTestBaseUrl();
  if (!baseUrl) throw new Error('Missing isolated authenticated E2E target.');
  const response = await page.context().request.get(new URL('/api/auth/get-session', baseUrl).toString(), {
    headers: { accept: 'application/json' },
    timeout: timeoutMs,
  });
  if (!response.ok()) throw new Error('Synthetic test account session endpoint did not return a successful response.');
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Synthetic test account session endpoint returned an invalid response.');
  }
  const envelope = payload as { user?: unknown; data?: unknown };
  const data = envelope.data && typeof envelope.data === 'object' && !Array.isArray(envelope.data)
    ? envelope.data as { user?: unknown }
    : null;
  const user = data?.user ?? envelope.user;
  if (!user || typeof user !== 'object' || Array.isArray(user) || typeof (user as { id?: unknown }).id !== 'string') {
    throw new Error('Synthetic test account session did not contain a user identifier.');
  }
  return (user as { id: string }).id;
}

export function collectionCardTokens(state: RemoteUserState): string[] {
  const value = state.data.tcgCollectionCards;
  if (!Array.isArray(value) || !value.every((entry): entry is string => typeof entry === 'string')) {
    throw new Error('Synthetic test account response did not contain valid collection tokens.');
  }
  return value;
}
