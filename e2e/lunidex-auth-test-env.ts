import { randomUUID } from 'node:crypto';
import type { BrowserContext, Locator, Page } from '@playwright/test';

export interface SyntheticCredentials {
  name: string;
  email: string;
  password: string;
}

/** English auth dialog title rendered by AuthModal for the /en E2E routes. */
export const SIGN_IN_DIALOG_TITLE = 'Sign in or create an account';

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

/** Finds the auth modal by its form, even while another dialog remains open. */
export function getAuthDialog(page: Page): Locator {
  return page.getByRole('dialog').filter({
    has: page.getByRole('textbox', { name: 'Email', exact: true }),
  });
}

export async function signUpInOpenDialog(
  page: Page,
  credentials: SyntheticCredentials,
  initialMode: 'signin' | 'signup',
): Promise<void> {
  const dialog = getAuthDialog(page);
  await dialog.waitFor({ state: 'visible' });
  if (initialMode === 'signin') {
    await dialog.getByRole('button', { name: 'Create account', exact: true }).last().click();
  }
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill(credentials.name);
  await dialog.getByRole('textbox', { name: 'Email', exact: true }).fill(credentials.email);
  await dialog.getByLabel('Password', { exact: true }).fill(credentials.password);
  await dialog.getByRole('button', { name: 'Create account', exact: true }).first().click();
  await dialog.waitFor({ state: 'hidden', timeout: 20_000 });
}

export async function signInInOpenDialog(page: Page, credentials: SyntheticCredentials): Promise<void> {
  const dialog = getAuthDialog(page);
  await dialog.waitFor({ state: 'visible' });
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).last().click();
  await dialog.getByRole('heading', { name: SIGN_IN_DIALOG_TITLE, exact: true }).waitFor({ state: 'visible' });
  await dialog.getByRole('textbox', { name: 'Email', exact: true }).fill(credentials.email);
  await dialog.getByLabel('Password', { exact: true }).fill(credentials.password);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await dialog.waitFor({ state: 'hidden', timeout: 20_000 });
}

export async function signInFromHeader(page: Page, credentials: SyntheticCredentials): Promise<void> {
  const dashboard = page.getByRole('link', { name: 'Dashboard', exact: true });
  if (await dashboard.isVisible().catch(() => false)) return;

  const openSignIn = page.getByRole('button', { name: 'Sign in', exact: true }).first();
  await openSignIn.click();
  const dialog = getAuthDialog(page);
  await dialog.getByRole('heading', { name: SIGN_IN_DIALOG_TITLE, exact: true }).waitFor({ state: 'visible' });
  await dialog.getByRole('textbox', { name: 'Email', exact: true }).fill(credentials.email);
  await dialog.getByLabel('Password', { exact: true }).fill(credentials.password);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await dialog.waitFor({ state: 'hidden', timeout: 20_000 });
  await dashboard.waitFor({ state: 'visible', timeout: 20_000 });
}

/** Delete only an account created by this suite, through its normal account UI. */
export async function deleteSyntheticAccountThroughUi(page: Page, credentials: SyntheticCredentials): Promise<boolean> {
  if (!credentials.email.startsWith('lunidex-e2e+') || !credentials.email.endsWith('@example.test')) return false;

  await page.goto('/en/dashboard');
  const accountEmail = page.getByText(credentials.email, { exact: true });
  await accountEmail.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
  if (!await accountEmail.isVisible().catch(() => false)) {
    const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
    await signOut.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
    if (await signOut.isVisible().catch(() => false)) {
      await signOut.click();
      await page.getByRole('button', { name: 'Sign in', exact: true }).first().waitFor({ state: 'visible', timeout: 20_000 });
    }
    await signInFromHeader(page, credentials);
    await page.goto('/en/dashboard');
  }

  if (!await accountEmail.isVisible().catch(() => false)) return false;

  let promptCount = 0;
  const handlePrompt = async (dialog: import('@playwright/test').Dialog): Promise<void> => {
    if (dialog.type() !== 'prompt') {
      await dialog.dismiss();
      return;
    }
    promptCount += 1;
    await dialog.accept(promptCount === 1 ? 'DELETE' : credentials.password);
  };
  page.on('dialog', handlePrompt);
  try {
    await page.getByRole('button', { name: 'Delete account', exact: true }).click();
    await page.getByRole('button', { name: 'Sign in', exact: true }).first().waitFor({ state: 'visible', timeout: 30_000 });
    return promptCount === 2;
  } finally {
    page.off('dialog', handlePrompt);
  }
}

export async function ensureSignedIn(page: Page, credentials: SyntheticCredentials): Promise<void> {
  const dashboard = page.getByRole('link', { name: 'Dashboard', exact: true });
  try {
    await dashboard.waitFor({ state: 'visible', timeout: 8_000 });
  } catch {
    await signInFromHeader(page, credentials);
  }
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

export async function readAuthSessionUserId(page: Page): Promise<string> {
  const baseUrl = getAuthTestBaseUrl();
  if (!baseUrl) throw new Error('Missing isolated authenticated E2E target.');
  const response = await page.context().request.get(new URL('/api/auth/get-session', baseUrl).toString(), {
    headers: { accept: 'application/json' },
    timeout: 15_000,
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
