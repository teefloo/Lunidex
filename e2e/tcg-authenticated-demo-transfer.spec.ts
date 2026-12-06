import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  authE2EEnabled,
  authE2ESkipReason,
  type AuthFlowPhase,
  blockTelemetryRequests,
  collectionCardTokens,
  createSyntheticCredentials,
  deleteSyntheticAccountThroughUi,
  ensureSignedIn,
  getAuthDialog,
  readAuthSessionUserId,
  readRemoteUserState,
  rejectCookieBanner,
  SIGN_IN_DIALOG_TITLE,
  signInFromHeader,
  signInInOpenDialog,
  signUpInOpenDialog,
} from './lunidex-auth-test-env';

interface UserStateWrite {
  data?: {
    tcgCollectionCards?: unknown;
  };
}

interface RemoteWritePayload {
  data?: {
    tcgCollectionCards?: unknown;
  };
  updatedAt?: unknown;
}

type CleanupAccountSlot = 'primary' | 'secondary' | 'concurrent';

interface PendingAccountCleanup {
  slot: CleanupAccountSlot;
  credentials: ReturnType<typeof createSyntheticCredentials>;
  mayExist: boolean;
  accountId: string | null;
}

interface PendingTransferCleanup {
  contexts: BrowserContext[];
  accounts: PendingAccountCleanup[];
  releaseHeldResponses: Array<() => void>;
}

type TransferPhase = AuthFlowPhase
  | 'context-created'
  | 'context-b-created'
  | 'guest-demo-page-ready'
  | 'demo-card-selected'
  | 'demo-signup-prompt-opened'
  | 'auth-dialog-wait-started'
  | 'auth-form-visible'
  | 'signup-attempt-started'
  | 'signup-ui-completed'
  | 'session-restored'
  | 'first-account-session-confirmed'
  | 'second-account-session-confirmed'
  | 'transfer-review-visible'
  | 'first-transfer-started'
  | 'first-transfer-failure-visible'
  | 'first-transfer-retry-started'
  | 'first-transfer-committed'
  | 'transfer-response-held'
  | 'reload-recovery-started'
  | 'reload-recovery-confirmed'
  | 'remote-persistence-confirmed'
  | 'repeat-transfer-check-started'
  | 'repeat-transfer-confirmed'
  | 'account-switch-started'
  | 'account-switch-confirmed'
  | 'variant-edit-started'
  | 'variant-persistence-confirmed'
  | 'concurrent-signin-triggered'
  | 'concurrent-auth-form-visible'
  | 'concurrent-signup-attempt-started'
  | 'concurrent-signup-ui-completed'
  | 'concurrent-session-confirmed'
  | 'context-b-signin-started'
  | 'context-b-session-confirmed'
  | 'concurrent-edits-started'
  | 'concurrent-edits-reconciled'
  | 'test-flow-completed'
  | 'test-body-failed'
  | 'cleanup-started'
  | 'cleanup-context-close-failed'
  | 'cleanup-held-response-release-failed'
  | 'cleanup-primary-account-started'
  | 'cleanup-primary-account-confirmed'
  | 'cleanup-primary-account-not-confirmed'
  | 'cleanup-secondary-account-started'
  | 'cleanup-secondary-account-confirmed'
  | 'cleanup-secondary-account-not-confirmed'
  | 'cleanup-concurrent-account-started'
  | 'cleanup-concurrent-account-confirmed'
  | 'cleanup-concurrent-account-not-confirmed'
  | 'cleanup-ui-operation-threw'
  | 'cleanup-confirmed'
  | 'cleanup-not-needed'
  | 'cleanup-not-confirmed';

function markPhase(phase: TransferPhase): void {
  console.info(`[authenticated-demo-transfer-e2e] phase=${phase}`);
}

const cleanupAccountPhases: Record<CleanupAccountSlot, { started: TransferPhase; confirmed: TransferPhase; notConfirmed: TransferPhase }> = {
  primary: {
    started: 'cleanup-primary-account-started',
    confirmed: 'cleanup-primary-account-confirmed',
    notConfirmed: 'cleanup-primary-account-not-confirmed',
  },
  secondary: {
    started: 'cleanup-secondary-account-started',
    confirmed: 'cleanup-secondary-account-confirmed',
    notConfirmed: 'cleanup-secondary-account-not-confirmed',
  },
  concurrent: {
    started: 'cleanup-concurrent-account-started',
    confirmed: 'cleanup-concurrent-account-confirmed',
    notConfirmed: 'cleanup-concurrent-account-not-confirmed',
  },
};

function parseCollectionTokens(requestBody: string | null): string[] {
  if (!requestBody) return [];
  try {
    const body = JSON.parse(requestBody) as UserStateWrite;
    const tokens = body.data?.tcgCollectionCards;
    return Array.isArray(tokens) && tokens.every((entry): entry is string => typeof entry === 'string')
      ? tokens
      : [];
  } catch {
    return [];
  }
}

function tokensForSet(tokens: readonly string[], setId: string, language = 'en'): string[] {
  const prefix = 'tcg2:' + language + ':' + setId + '|';
  return tokens.filter((token) => token.startsWith(prefix));
}

function cardIdFromToken(token: string): string {
  return token.split('|')[1] ?? '';
}

function existingCollectionTokens(state: { data: Record<string, unknown> }): string[] {
  return state.data.tcgCollectionCards === undefined
    ? []
    : collectionCardTokens({ data: state.data, updatedAt: null });
}

type TransferSignal = 'first-account-server-commit' | 'second-context-accepted' | 'first-context-reconciled';

async function waitForTransferSignal<T>(promise: Promise<T>, signal: TransferSignal): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('Authenticated TCG transfer timed out waiting for ' + signal + '.')), 30_000);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function expectSameSyntheticAccount(actual: string | undefined, expected: string): void {
  expect(actual === expected, 'Remote session matched the expected synthetic account').toBe(true);
}

function expectDifferentSyntheticAccounts(first: string, second: string): void {
  expect(first !== second, 'The account switch changed the synthetic account').toBe(true);
}

async function availableCollectionAddLabels(page: Page): Promise<string[]> {
  const buttons = page.getByRole('button', { name: /^Add .+ to my collection$/ });
  await expect.poll(() => buttons.count(), { timeout: 45_000 }).toBeGreaterThanOrEqual(3);
  const labels: string[] = [];
  for (let index = 0; index < await buttons.count() && labels.length < 3; index += 1) {
    const label = await buttons.nth(index).getAttribute('aria-label');
    if (label && !labels.includes(label)) labels.push(label);
  }
  if (labels.length < 3) throw new Error('The test set did not expose three distinct collection cards.');
  return labels;
}

async function addDemoCard(page: import('@playwright/test').Page, index: number, expectedOwned = 1): Promise<string> {
  await expect(page.getByText('Demo checklist', { exact: true })).toBeVisible({ timeout: 25_000 });
  const ownedCardToggles = page.getByRole('button', { name: /^Demo: mark .+ as owned$/ });
  const toggle = ownedCardToggles.nth(index);
  await expect(toggle).toBeVisible({ timeout: 20_000 });
  const label = await toggle.getAttribute('aria-label');
  if (!label) throw new Error('Demo card control did not expose its accessible name.');
  await toggle.click();
  await expect(page.locator('p[aria-live="polite"][aria-atomic="true"]')).toContainText(new RegExp('Owned ' + expectedOwned + ' \\/ \\d+'), { timeout: 10_000 });
  return label;
}

async function openDemoSignup(page: import('@playwright/test').Page): Promise<void> {
  const signupButton = page.getByRole('button', { name: 'Create an account to save my progress', exact: true });
  await signupButton.waitFor({ state: 'visible', timeout: 15_000 });
  await signupButton.click({ timeout: 10_000 });
}

async function signOutThroughDashboard(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/en/dashboard', { waitUntil: 'domcontentloaded', timeout: 20_000 });
  const signOutButton = page.getByRole('button', { name: 'Sign out', exact: true });
  await signOutButton.waitFor({ state: 'visible', timeout: 15_000 });
  await signOutButton.click({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Sign in', exact: true }).first()).toBeVisible({ timeout: 20_000 });
}

test.describe('authenticated TCG demo transfer', () => {
  test.skip(!authE2EEnabled, authE2ESkipReason);

  let pendingCleanup: PendingTransferCleanup | null = null;

  test.afterEach(async ({ browser }) => {
    const cleanup = pendingCleanup;
    pendingCleanup = null;
    if (!cleanup) return;
    test.setTimeout(600_000);

    markPhase('cleanup-started');
    for (const release of cleanup.releaseHeldResponses) {
      try {
        release();
      } catch {
        markPhase('cleanup-held-response-release-failed');
      }
    }
    for (const context of cleanup.contexts) {
      try {
        await context.close();
      } catch {
        markPhase('cleanup-context-close-failed');
      }
    }

    let cleanupSucceeded = true;
    let cleanupAttempted = false;
    for (const account of cleanup.accounts) {
      if (!account.mayExist) continue;
      cleanupAttempted = true;
      markPhase(cleanupAccountPhases[account.slot].started);
      let cleanupContext: BrowserContext | null = null;
      let accountRemoved = false;
      try {
        cleanupContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        await blockTelemetryRequests(cleanupContext);
        const cleanupPage = await cleanupContext.newPage();
        cleanupPage.setDefaultTimeout(15_000);
        cleanupPage.setDefaultNavigationTimeout(20_000);
        accountRemoved = await deleteSyntheticAccountThroughUi(
          cleanupPage,
          account.credentials,
          account.accountId,
          markPhase,
        );
      } catch {
        markPhase('cleanup-ui-operation-threw');
      } finally {
        if (cleanupContext) {
          try {
            await cleanupContext.close();
          } catch {
            markPhase('cleanup-context-close-failed');
          }
        }
      }

      if (accountRemoved) {
        markPhase(cleanupAccountPhases[account.slot].confirmed);
      } else {
        markPhase(cleanupAccountPhases[account.slot].notConfirmed);
        cleanupSucceeded = false;
      }
    }

    if (cleanupSucceeded) {
      markPhase(cleanupAttempted ? 'cleanup-confirmed' : 'cleanup-not-needed');
      return;
    }

    markPhase('cleanup-not-confirmed');
    test.info().annotations.push({
      type: 'synthetic-account-cleanup',
      description: 'Deletion of one or more generated @example.test identities could not be confirmed through the normal account UI; the run is not clean.',
    });
    if (test.info().status === 'passed' || test.info().status === undefined) {
      throw new Error('Synthetic test account cleanup was not confirmed.');
    }
  });

  // OAuth is not exercised: the isolated test project has no isolated provider account, and the shared development provider is not suitable for synthetic identities.
  test('recovers a committed transfer after reload, remains idempotent, and isolates a changed account', async ({ browser }) => {
    test.setTimeout(300_000);
    const firstAccount = createSyntheticCredentials('transfer-a');
    const secondAccount = createSyntheticCredentials('transfer-b');
    const cleanup: PendingTransferCleanup = { contexts: [], accounts: [], releaseHeldResponses: [] };
    const firstAccountCleanup: PendingAccountCleanup = {
      slot: 'primary', credentials: firstAccount, mayExist: false, accountId: null,
    };
    const secondAccountCleanup: PendingAccountCleanup = {
      slot: 'secondary', credentials: secondAccount, mayExist: false, accountId: null,
    };
    cleanup.accounts.push(firstAccountCleanup, secondAccountCleanup);
    pendingCleanup = cleanup;
    const context: BrowserContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    cleanup.contexts.push(context);
    const telemetryHosts = await blockTelemetryRequests(context);
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    page.setDefaultNavigationTimeout(20_000);
    let transferAttemptsForFirstCard = 0;
    let firstCardId = '';
    let firstCardWriteCount = 0;
    let resolveCommittedWrite: ((payload: RemoteWritePayload) => void) | null = null;
    let releaseHeldResponse: () => void = () => undefined;
    const committedWrite = new Promise<RemoteWritePayload>((resolve) => { resolveCommittedWrite = resolve; });
    const heldResponseGate = new Promise<void>((resolve) => { releaseHeldResponse = resolve; });
    cleanup.releaseHeldResponses.push(() => releaseHeldResponse());

    try {
      markPhase('context-created');
      const emptyContext = await context.storageState();
      expect(emptyContext.cookies).toHaveLength(0);
      expect(emptyContext.origins).toHaveLength(0);

      await page.goto('/en/tcg/collection/en/base1');
      await rejectCookieBanner(page);
      markPhase('guest-demo-page-ready');
      const firstDemoLabel = await addDemoCard(page, 0);
      markPhase('demo-card-selected');
      await openDemoSignup(page);
      markPhase('demo-signup-prompt-opened');
      markPhase('auth-dialog-wait-started');
      const firstSignupDialog = getAuthDialog(page);
      await firstSignupDialog.waitFor({ state: 'visible', timeout: 20_000 });
      await firstSignupDialog.getByRole('textbox', { name: 'Email', exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
      markPhase('auth-form-visible');
      firstAccountCleanup.mayExist = true;
      markPhase('signup-attempt-started');
      await signUpInOpenDialog(page, firstAccount, 'signup');
      markPhase('signup-ui-completed');
      const firstAccountId = await ensureSignedIn(page, markPhase);
      firstAccountCleanup.accountId = firstAccountId;
      markPhase('session-restored');
      markPhase('first-account-session-confirmed');

      const transferReview = page.getByRole('region', { name: 'Review demo progress', exact: true });
      await expect(transferReview).toBeVisible({ timeout: 30_000 });
      markPhase('transfer-review-visible');
      await expect(transferReview).toContainText('1 new card');
      await expect(transferReview).toContainText('0 already in your collection');

      await context.route('**/api/user-state', async (route) => {
        const request = route.request();
        if (request.method() !== 'PUT') {
          await route.continue();
          return;
        }

        const tokens = parseCollectionTokens(request.postData());
        const setTokens = tokensForSet(tokens, 'base1');
        if (setTokens.length === 0) {
          await route.continue();
          return;
        }

        const cardIds = [...new Set(setTokens.map(cardIdFromToken).filter(Boolean))];
        if (firstCardId && cardIds.includes(firstCardId)) firstCardWriteCount += 1;

        if (transferAttemptsForFirstCard === 0) {
          firstCardId = cardIds[0] ?? '';
          transferAttemptsForFirstCard = 1;
          if (firstCardId) firstCardWriteCount += 1;
          await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"E2E injected transient sync failure"}' });
          return;
        }

        if (firstCardId && cardIds.includes(firstCardId) && transferAttemptsForFirstCard === 1) {
          transferAttemptsForFirstCard = 2;
          const response = await route.fetch();
          const payload = await response.json() as RemoteWritePayload;
          const acceptedTokens = payload.data?.tcgCollectionCards;
          if (!response.ok() || !Array.isArray(acceptedTokens) || !acceptedTokens.some((entry) => typeof entry === 'string' && cardIdFromToken(entry) === firstCardId)) {
            resolveCommittedWrite?.(payload);
            await route.fulfill({ response, body: JSON.stringify(payload) });
            return;
          }
          resolveCommittedWrite?.(payload);
          await heldResponseGate;
          try {
            await route.fulfill({ response, body: JSON.stringify(payload) });
          } catch {
            // A reload intentionally cancels this client request after the server committed it.
          }
          return;
        }

        await route.continue();
      });

      const firstTransferButton = transferReview.getByRole('button', { name: 'Add 1 card to my collection', exact: true });
      markPhase('first-transfer-started');
      await firstTransferButton.click();
      await expect(transferReview.getByRole('alert')).toContainText(/transfer was not confirmed/i, { timeout: 30_000 });
      markPhase('first-transfer-failure-visible');
      const retryTransferButton = transferReview.getByRole('button', { name: 'Retry synchronization', exact: true });
      await expect(retryTransferButton).toBeEnabled();
      markPhase('first-transfer-retry-started');
      await retryTransferButton.click();

      const committed = await waitForTransferSignal(committedWrite, 'first-account-server-commit');
      const committedTokens = committed.data?.tcgCollectionCards;
      expect(Array.isArray(committedTokens)).toBe(true);
      expect((committedTokens as string[]).filter((token) => cardIdFromToken(token) === firstCardId)).toHaveLength(1);
      expect(firstCardWriteCount).toBe(2);
      markPhase('first-transfer-committed');
      expect(await page.evaluate(() => sessionStorage.getItem('primedex-tcg-demo-transfer-v1'))).not.toBeNull();

      markPhase('transfer-response-held');
      markPhase('reload-recovery-started');
      await page.reload({ waitUntil: 'domcontentloaded' });
      releaseHeldResponse();
      await expect(page.getByRole('region', { name: 'Review demo progress', exact: true }).getByRole('status').filter({ hasText: 'Demo cards were added to your collection and confirmed by synchronization.' })).toBeVisible({ timeout: 30_000 });
      await expect.poll(async () => page.evaluate(() => sessionStorage.getItem('primedex-tcg-demo-transfer-v1'))).toBeNull();
      markPhase('reload-recovery-confirmed');

      const firstRemoteState = await readRemoteUserState(page);
      expectSameSyntheticAccount(firstRemoteState.accountId, firstAccountId);
      const firstRemoteTokens = collectionCardTokens(firstRemoteState);
      const firstSetTokens = tokensForSet(firstRemoteTokens, 'base1');
      expect(firstSetTokens.filter((token) => cardIdFromToken(token) === firstCardId)).toHaveLength(1);
      expect(new Set(firstRemoteTokens).size).toBe(firstRemoteTokens.length);
      markPhase('remote-persistence-confirmed');

      await page.reload({ waitUntil: 'domcontentloaded' });
      const afterReloadTokens = collectionCardTokens(await readRemoteUserState(page));
      expect(tokensForSet(afterReloadTokens, 'base1')).toEqual(firstSetTokens);

      await signOutThroughDashboard(page);
      const writesBeforeAllOwnedVerification = firstCardWriteCount;
      await page.goto('/en/tcg/collection/en/base1');
      const repeatedDemoLabel = await addDemoCard(page, 0);
      expect(repeatedDemoLabel).toBe(firstDemoLabel);
      await openDemoSignup(page);
      markPhase('repeat-transfer-check-started');
      await signInInOpenDialog(page, firstAccount);
      const repeatedSessionId = await ensureSignedIn(page, markPhase);
      expectSameSyntheticAccount(repeatedSessionId, firstAccountId);
      const duplicateReview = page.getByRole('region', { name: 'Review demo progress', exact: true });
      await expect(duplicateReview).toContainText('0 new cards');
      await expect(duplicateReview).toContainText('1 already in your collection');
      await expect(duplicateReview.getByRole('status').filter({ hasText: 'Demo cards were added to your collection and confirmed by synchronization.' })).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(1_000);
      expect(firstCardWriteCount).toBe(writesBeforeAllOwnedVerification);
      const afterDuplicateState = await readRemoteUserState(page);
      expectSameSyntheticAccount(afterDuplicateState.accountId, firstAccountId);
      expect(tokensForSet(collectionCardTokens(afterDuplicateState), 'base1')).toEqual(firstSetTokens);
      markPhase('repeat-transfer-confirmed');

      await signOutThroughDashboard(page);
      markPhase('account-switch-started');
      await page.goto('/en/tcg/collection/en/base1');
      const secondFirstDemoLabel = await addDemoCard(page, 0);
      expect(secondFirstDemoLabel).toBe(firstDemoLabel);
      const secondDemoLabel = await addDemoCard(page, 1, 2);
      expect(secondDemoLabel).not.toBe(firstDemoLabel);
      await openDemoSignup(page);
      markPhase('auth-dialog-wait-started');
      const secondSignupDialog = getAuthDialog(page);
      await secondSignupDialog.waitFor({ state: 'visible', timeout: 20_000 });
      await secondSignupDialog.getByRole('textbox', { name: 'Email', exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
      markPhase('auth-form-visible');
      secondAccountCleanup.mayExist = true;
      markPhase('signup-attempt-started');
      await signUpInOpenDialog(page, secondAccount, 'signup');
      markPhase('signup-ui-completed');
      const secondAccountId = await ensureSignedIn(page, markPhase);
      secondAccountCleanup.accountId = secondAccountId;
      markPhase('session-restored');
      markPhase('second-account-session-confirmed');
      expectDifferentSyntheticAccounts(secondAccountId, firstAccountId);
      markPhase('account-switch-confirmed');

      const secondTransferReview = page.getByRole('region', { name: 'Review demo progress', exact: true });
      await expect(secondTransferReview).toBeVisible({ timeout: 30_000 });
      await expect(secondTransferReview).toContainText('2 new cards');

      const existingCardName = firstDemoLabel.replace(/^Demo: mark (.+) as owned$/, '$1');
      await page.getByRole('button', { name: 'Add ' + existingCardName + ' to my collection', exact: true }).click();
      const manageExistingCard = page.getByRole('button', { name: 'Manage ' + existingCardName + ' (1 owned)', exact: true });
      await manageExistingCard.click();
      markPhase('variant-edit-started');
      const variantDialog = page.getByRole('dialog');
      const existingVariantRow = variantDialog.locator('fieldset[data-variant]').first();
      await expect(existingVariantRow).toBeVisible({ timeout: 20_000 });
      await expect(existingVariantRow.locator('[aria-live="polite"]')).toHaveText('×1', { timeout: 20_000 });
      const existingVariant = await existingVariantRow.getAttribute('data-variant');
      if (!existingVariant) throw new Error('Existing card variant row did not expose its finish.');
      await existingVariantRow.getByRole('button', { name: /^Increase / }).click();
      await expect(existingVariantRow.locator('[aria-live="polite"]')).toHaveText('×2');
      await variantDialog.getByRole('button', { name: 'Close', exact: true }).click();

      const existingCardId = firstCardId;
      const preservedVariantToken = 'tcg2:en:base1|' + existingCardId + '|' + existingVariant + '|2';
      await expect.poll(async () => collectionCardTokens(await readRemoteUserState(page)).includes(preservedVariantToken), { timeout: 45_000 }).toBe(true);
      markPhase('variant-persistence-confirmed');
      await expect(secondTransferReview).toContainText('1 new card');
      await expect(secondTransferReview).toContainText('1 already in your collection');
      await secondTransferReview.getByRole('button', { name: 'Add 1 card to my collection', exact: true }).click();
      await expect(secondTransferReview.getByRole('status').filter({ hasText: 'Demo cards were added to your collection and confirmed by synchronization.' })).toBeVisible({ timeout: 45_000 });

      const secondRemoteState = await readRemoteUserState(page);
      expectSameSyntheticAccount(secondRemoteState.accountId, secondAccountId);
      const secondSetTokens = tokensForSet(collectionCardTokens(secondRemoteState), 'base1');
      expect(secondSetTokens).toHaveLength(2);
      const secondCardId = cardIdFromToken(secondSetTokens.find((token) => cardIdFromToken(token) !== firstCardId) ?? '');
      expect(secondCardId).not.toBe(firstCardId);
      expect(secondSetTokens.filter((token) => cardIdFromToken(token) === firstCardId)).toEqual([preservedVariantToken]);
      expect(secondSetTokens.filter((token) => cardIdFromToken(token) === secondCardId)).toHaveLength(1);
      expect(tokensForSet(collectionCardTokens(firstRemoteState), 'base1')).toHaveLength(1);

      await signOutThroughDashboard(page);
      await page.goto('/en/tcg/collection/fr/base2');
      await addDemoCard(page, 0);
      await openDemoSignup(page);
      await signInInOpenDialog(page, secondAccount);
      expectSameSyntheticAccount(await ensureSignedIn(page, markPhase), secondAccountId);
      const frenchTransferReview = page.getByRole('region', { name: 'Review demo progress', exact: true });
      await expect(frenchTransferReview).toBeVisible({ timeout: 30_000 });
      await expect(frenchTransferReview).toContainText('1 new card');
      await frenchTransferReview.getByRole('button', { name: 'Add 1 card to my collection', exact: true }).click();
      await expect(frenchTransferReview.getByRole('status').filter({ hasText: 'Demo cards were added to your collection and confirmed by synchronization.' })).toBeVisible({ timeout: 45_000 });

      const finalSecondState = await readRemoteUserState(page);
      expectSameSyntheticAccount(finalSecondState.accountId, secondAccountId);
      const finalSecondTokens = collectionCardTokens(finalSecondState);
      expect(tokensForSet(finalSecondTokens, 'base1', 'en')).toEqual(secondSetTokens);
      expect(tokensForSet(finalSecondTokens, 'base2', 'fr')).toHaveLength(1);
      expect(new Set(finalSecondTokens).size).toBe(finalSecondTokens.length);
      expect(telemetryHosts).toEqual([]);
      markPhase('test-flow-completed');
    } catch (error) {
      markPhase('test-body-failed');
      throw error;
    }
  });

  test('reconciles simultaneous collection edits while a committed transfer response is held', async ({ browser }) => {
    test.setTimeout(240_000);
    const credentials = createSyntheticCredentials('concurrent-transfer');
    const cleanup: PendingTransferCleanup = { contexts: [], accounts: [], releaseHeldResponses: [] };
    const accountCleanup: PendingAccountCleanup = {
      slot: 'concurrent', credentials, mayExist: false, accountId: null,
    };
    cleanup.accounts.push(accountCleanup);
    pendingCleanup = cleanup;
    const contextA: BrowserContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    cleanup.contexts.push(contextA);
    const contextB: BrowserContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    cleanup.contexts.push(contextB);
    const telemetryHostsA = await blockTelemetryRequests(contextA);
    const telemetryHostsB = await blockTelemetryRequests(contextB);
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    pageA.setDefaultTimeout(15_000);
    pageA.setDefaultNavigationTimeout(20_000);
    pageB.setDefaultTimeout(15_000);
    pageB.setDefaultNavigationTimeout(20_000);
    let firstCommittedToken = '';
    let secondContextToken = '';
    let staleConflictCountA = 0;
    let staleConflictCountB = 0;
    let firstResponseHeld = false;
    let resolveFirstCommit: ((payload: RemoteWritePayload) => void) | null = null;
    let resolveContextBAccepted: ((payload: RemoteWritePayload) => void) | null = null;
    let resolveContextAAccepted: ((payload: RemoteWritePayload) => void) | null = null;
    let releaseFirstResponse: () => void = () => undefined;
    const firstCommit = new Promise<RemoteWritePayload>((resolve) => { resolveFirstCommit = resolve; });
    const contextBAccepted = new Promise<RemoteWritePayload>((resolve) => { resolveContextBAccepted = resolve; });
    const contextAAccepted = new Promise<RemoteWritePayload>((resolve) => { resolveContextAAccepted = resolve; });
    const heldResponseGate = new Promise<void>((resolve) => { releaseFirstResponse = resolve; });
    cleanup.releaseHeldResponses.push(() => releaseFirstResponse());
    let baselineTokens: string[] = [];

    try {
      markPhase('context-created');
      markPhase('context-b-created');
      await pageA.goto('/en/tcg/collection/en/base1');
      await rejectCookieBanner(pageA);
      const signInButtonA = pageA.getByRole('button', { name: 'Sign in', exact: true }).first();
      await signInButtonA.waitFor({ state: 'visible', timeout: 15_000 });
      markPhase('concurrent-signin-triggered');
      await signInButtonA.click({ timeout: 10_000 });
      markPhase('auth-dialog-wait-started');
      const authDialogA = getAuthDialog(pageA);
      await authDialogA.waitFor({ state: 'visible', timeout: 20_000 });
      await authDialogA.getByRole('heading', { name: SIGN_IN_DIALOG_TITLE, exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
      markPhase('concurrent-auth-form-visible');
      accountCleanup.mayExist = true;
      markPhase('concurrent-signup-attempt-started');
      await signUpInOpenDialog(pageA, credentials, 'signin');
      markPhase('concurrent-signup-ui-completed');
      const accountId = await ensureSignedIn(pageA, markPhase);
      accountCleanup.accountId = accountId;
      markPhase('session-restored');
      markPhase('concurrent-session-confirmed');

      await pageB.goto('/en/tcg/collection/en/base1');
      await rejectCookieBanner(pageB);
      markPhase('context-b-signin-started');
      expectSameSyntheticAccount(await signInFromHeader(pageB, credentials, markPhase), accountId);
      expectSameSyntheticAccount(await readAuthSessionUserId(pageB), accountId);
      markPhase('context-b-session-confirmed');

      await pageA.goto('/en/tcg/collection/en/base1');
      await pageB.goto('/en/tcg/collection/en/base1');
      const initialA = await readRemoteUserState(pageA);
      const initialB = await readRemoteUserState(pageB);
      expectSameSyntheticAccount(initialA.accountId, accountId);
      expectSameSyntheticAccount(initialB.accountId, accountId);
      expect(initialB.updatedAt).toBe(initialA.updatedAt);
      baselineTokens = existingCollectionTokens(initialA);
      expect(existingCollectionTokens(initialB)).toEqual(baselineTokens);

      const [labelsA, labelsB] = await Promise.all([
        availableCollectionAddLabels(pageA),
        availableCollectionAddLabels(pageB),
      ]);
      expect(new Set([labelsA[0], labelsA[1], labelsB[2]]).size).toBe(3);

      await contextA.route('**/api/user-state', async (route) => {
        if (route.request().method() !== 'PUT') {
          await route.continue();
          return;
        }
        const proposed = parseCollectionTokens(route.request().postData());
        const additions = proposed.filter((token) => !baselineTokens.includes(token));
        if (!firstResponseHeld && additions.length === 1) {
          firstResponseHeld = true;
          const response = await route.fetch();
          const payload = await response.json() as RemoteWritePayload;
          const committedTokens = payload.data?.tcgCollectionCards;
          if (response.ok() && Array.isArray(committedTokens)) {
            const committedAdditions = committedTokens.filter((token): token is string => typeof token === 'string' && !baselineTokens.includes(token));
            firstCommittedToken = committedAdditions[0] ?? '';
          }
          resolveFirstCommit?.(payload);
          await heldResponseGate;
          await route.fulfill({ response, body: JSON.stringify(payload) });
          return;
        }

        const response = await route.fetch();
        if (response.status() === 409) staleConflictCountA += 1;
        const payload = await response.json() as RemoteWritePayload;
        const savedTokens = payload.data?.tcgCollectionCards;
        if (response.ok() && Array.isArray(savedTokens)
          && firstCommittedToken
          && secondContextToken
          && savedTokens.includes(firstCommittedToken)
          && savedTokens.includes(secondContextToken)
          && savedTokens.filter((token) => typeof token === 'string' && !baselineTokens.includes(token)).length === 3) {
          resolveContextAAccepted?.(payload);
        }
        await route.fulfill({ response, body: JSON.stringify(payload) });
      });

      markPhase('concurrent-edits-started');
      await pageA.getByRole('button', { name: labelsA[0], exact: true }).click({ timeout: 10_000 });
      const firstPayload = await waitForTransferSignal(firstCommit, 'first-account-server-commit');
      expect(firstCommittedToken).not.toBe('');
      expect(firstPayload.data?.tcgCollectionCards).toContain(firstCommittedToken);

      // This edit is local while the first server commit's response is still held.
      await pageA.getByRole('button', { name: labelsA[1], exact: true }).click();
      await expect(pageA.getByRole('button', { name: labelsA[1], exact: true })).toHaveCount(0, { timeout: 15_000 });

      await contextB.route('**/api/user-state', async (route) => {
        if (route.request().method() !== 'PUT') {
          await route.continue();
          return;
        }
        const proposed = parseCollectionTokens(route.request().postData());
        const additions = proposed.filter((token) => !baselineTokens.includes(token));
        const response = await route.fetch();
        if (response.status() === 409) {
          staleConflictCountB += 1;
          secondContextToken = additions.find((token) => token !== firstCommittedToken) ?? secondContextToken;
        }
        const payload = await response.json() as RemoteWritePayload;
        const savedTokens = payload.data?.tcgCollectionCards;
        if (response.ok() && Array.isArray(savedTokens)
          && firstCommittedToken
          && secondContextToken
          && savedTokens.includes(firstCommittedToken)
          && savedTokens.includes(secondContextToken)) {
          resolveContextBAccepted?.(payload);
        }
        await route.fulfill({ response, body: JSON.stringify(payload) });
      });

      await pageB.getByRole('button', { name: labelsB[2], exact: true }).click();
      const contextBCommit = await waitForTransferSignal(contextBAccepted, 'second-context-accepted');
      expect(staleConflictCountB).toBeGreaterThanOrEqual(1);
      expect(secondContextToken).not.toBe('');
      expect(contextBCommit.data?.tcgCollectionCards).toContain(firstCommittedToken);
      expect(contextBCommit.data?.tcgCollectionCards).toContain(secondContextToken);

      releaseFirstResponse();
      const contextACommit = await waitForTransferSignal(contextAAccepted, 'first-context-reconciled');
      expect(staleConflictCountA).toBeGreaterThanOrEqual(1);
      expect(contextACommit.data?.tcgCollectionCards).toContain(firstCommittedToken);
      expect(contextACommit.data?.tcgCollectionCards).toContain(secondContextToken);

      await expect.poll(async () => {
        const state = await readRemoteUserState(pageA);
        return collectionCardTokens(state).filter((token) => !baselineTokens.includes(token)).length;
      }, { timeout: 45_000 }).toBe(3);
      const finalStateA = await readRemoteUserState(pageA);
      const finalStateB = await readRemoteUserState(pageB);
      expectSameSyntheticAccount(finalStateA.accountId, accountId);
      expectSameSyntheticAccount(finalStateB.accountId, accountId);
      const finalTokens = collectionCardTokens(finalStateA);
      const finalAdditions = finalTokens.filter((token) => !baselineTokens.includes(token));
      expect(new Set(finalAdditions).size).toBe(3);
      expect(finalAdditions).toContain(firstCommittedToken);
      expect(finalAdditions).toContain(secondContextToken);
      expect(new Set(finalTokens).size).toBe(finalTokens.length);
      expect(collectionCardTokens(finalStateB)).toEqual(finalTokens);
      expect(telemetryHostsA).toEqual([]);
      expect(telemetryHostsB).toEqual([]);
      markPhase('concurrent-edits-reconciled');
      markPhase('test-flow-completed');
    } catch (error) {
      markPhase('test-body-failed');
      throw error;
    }
  });
});
