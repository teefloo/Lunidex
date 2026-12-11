import { expect, test, type BrowserContext, type Request } from '@playwright/test';
import { appendFile } from 'node:fs/promises';
import {
  authE2EEnabled,
  authE2ESkipReason,
  type AuthFlowPhase,
  blockTelemetryRequests,
  createSyntheticCredentials,
  deleteSyntheticAccountThroughUi,
  getAuthDialog,
  openDashboardAccountSection,
  readAuthSessionUserId,
  readRemoteUserState,
  rejectCookieBanner,
  SIGN_IN_DIALOG_TITLE,
  ensureSignedIn,
  signInFromHeader,
  signUpInOpenDialog,
  type SyntheticCredentials,
} from './lunidex-auth-test-env';
import {
  buildSanitizedAuthReport,
  classifySanitizedAuthFailure,
  type SanitizedCleanupStatus,
  type SanitizedErrorCategory,
} from './sanitized-auth-report.cjs';

type BinderPhase = AuthFlowPhase
  | 'test-setup-started'
  | 'synthetic-credentials-create-started'
  | 'synthetic-credentials-created'
  | 'browser-context-create-started'
  | 'browser-context-created'
  | 'telemetry-routing-install-started'
  | 'telemetry-routing-installed'
  | 'page-create-started'
  | 'page-created'
  | 'test-body-started'
  | 'binder-page-navigation-started'
  | 'guest-custom-view-ready'
  | 'binder-form-opened'
  | 'draft-entered'
  | 'sign-in-requested'
  | 'auth-dialog-wait-started'
  | 'auth-form-visible'
  | 'auth-dialog-opened'
  | 'signup-attempt-started'
  | 'signup-ui-completed'
  | 'account-session-check-started'
  | 'account-session-ready'
  | 'draft-resume-check-started'
  | 'draft-resumed'
  | 'failure-injection-installed'
  | 'first-save-started'
  | 'transient-sync-failure-observed'
  | 'sync-error-visible'
  | 'retry-save-started'
  | 'retry-save-button-wait-started'
  | 'retry-save-button-enabled'
  | 'retry-save-click-started'
  | 'retry-save-click-completed'
  | 'retry-user-state-put-started'
  | 'retry-user-state-put-succeeded'
  | 'retry-user-state-put-conflict'
  | 'retry-user-state-put-server-error'
  | 'retry-user-state-put-rejected'
  | 'retry-user-state-put-network-error'
  | 'retry-save-dialog-close-started'
  | 'retry-save-dialog-closed'
  | 'retry-remote-state-confirmation-started'
  | 'retry-remote-state-confirmed'
  | 'retry-binder-visibility-started'
  | 'retry-binder-visible'
  | 'retry-save-confirmed'
  | 'remote-state-after-save-confirmed'
  | 'reload-started'
  | 'reload-persistence-confirmed'
  | 'sign-out-started'
  | 'signed-out'
  | 'sign-in-again-started'
  | 'session-restored'
  | 'reconnect-verification-started'
  | 'reconnect-persistence-confirmed'
  | 'telemetry-isolation-confirmed'
  | 'test-flow-completed'
  | 'test-body-failed'
  | 'cleanup-started'
  | 'cleanup-account-removal-started'
  | 'cleanup-work-context-close-failed'
  | 'cleanup-context-close-failed'
  | 'cleanup-ui-operation-threw'
  | 'cleanup-confirmed'
  | 'cleanup-not-needed'
  | 'cleanup-not-confirmed';

interface PendingBinderCleanup {
  credentials: SyntheticCredentials;
  context: BrowserContext | null;
  accountMayExist: boolean;
}

function markPhase(phase: BinderPhase): void {
  phaseHistory.push(phase);
  console.info(`[authenticated-binder-e2e] phase=${phase}`);
}

function markTestPhase(phase: BinderPhase): void {
  if (!phase.startsWith('cleanup-') && phase !== 'test-body-failed') {
    lastTestBodyPhase = phase;
  }
  markPhase(phase);
}

let phaseHistory: BinderPhase[] = [];
let failureCategory: SanitizedErrorCategory | null = null;
let failedPhase: BinderPhase | null = null;
let lastTestBodyPhase: BinderPhase | null = null;

async function publishSanitizedReport(cleanupStatus: SanitizedCleanupStatus): Promise<void> {
  const testFailed = test.info().status !== 'passed' && test.info().status !== undefined;
  const effectiveFailedPhase = failedPhase ?? (testFailed ? lastTestBodyPhase : null);
  const effectiveFailureCategory = failureCategory
    ?? (testFailed ? classifySanitizedAuthFailure(effectiveFailedPhase) : null);
  const hasSpecificCleanupSubPhase = cleanupStatus === 'unconfirmed'
    && phaseHistory.some((phase) => (
      phase.startsWith('cleanup-')
      && phase !== 'cleanup-not-confirmed'
      && phase !== 'cleanup-ui-operation-threw'
    ));
  const phasesForReport = hasSpecificCleanupSubPhase
    ? phaseHistory.filter((phase) => (
      phase !== 'cleanup-not-confirmed'
      && phase !== 'cleanup-ui-operation-threw'
    ))
    : phaseHistory;
  const report = buildSanitizedAuthReport(
    phasesForReport,
    effectiveFailedPhase,
    effectiveFailureCategory,
    cleanupStatus,
  );
  const json = JSON.stringify(report, null, 2);
  let published = false;

  try {
    await test.info().attach('sanitized-authenticated-e2e-report.json', {
      body: Buffer.from(json),
      contentType: 'application/json',
    });
    published = true;
  } catch {
    // Keep diagnostics static; never serialize Playwright or browser errors.
  }

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    try {
      await appendFile(summaryPath, `### Sanitized authenticated E2E report\n\n\`\`\`json\n${json}\n\`\`\`\n`);
      published = true;
    } catch {
      // The attachment remains available if writing the step summary fails.
    }
  }

  if (!published) {
    console.warn('[authenticated-binder-e2e] sanitized-report-publish-failed');
    throw new Error('Sanitized authenticated E2E report could not be published.');
  }
}

test.describe('authenticated custom binder lifecycle', () => {
  test.skip(!authE2EEnabled, authE2ESkipReason);

  let pendingCleanup: PendingBinderCleanup | null = null;

  test.afterEach(async ({ browser }) => {
    let cleanupStatus: SanitizedCleanupStatus = 'not-needed';
    const cleanup = pendingCleanup;
    pendingCleanup = null;
    let cleanupConfirmed = true;
    if (cleanup) {
      markPhase('cleanup-started');
      let workContextClosed = true;
      if (cleanup.context) {
        try {
          await cleanup.context.close();
        } catch {
          markPhase('cleanup-work-context-close-failed');
          workContextClosed = false;
        }
      }

      cleanupConfirmed = workContextClosed && !cleanup.accountMayExist;
      if (cleanup.accountMayExist) {
        markPhase('cleanup-account-removal-started');
        let cleanupContext: BrowserContext | null = null;
        let cleanupContextClosed = true;
        let accountDeleted = false;
        try {
          cleanupContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
          await blockTelemetryRequests(cleanupContext);
          const cleanupPage = await cleanupContext.newPage();
          accountDeleted = await deleteSyntheticAccountThroughUi(cleanupPage, cleanup.credentials, markPhase);
        } catch {
          markPhase('cleanup-ui-operation-threw');
        } finally {
          if (cleanupContext) {
            try {
              await cleanupContext.close();
            } catch {
              markPhase('cleanup-context-close-failed');
              cleanupContextClosed = false;
            }
          }
        }
        cleanupConfirmed = accountDeleted && workContextClosed && cleanupContextClosed;
      }

      if (cleanupConfirmed) {
        cleanupStatus = cleanup.accountMayExist ? 'confirmed' : 'not-needed';
        markPhase(cleanup.accountMayExist ? 'cleanup-confirmed' : 'cleanup-not-needed');
        test.info().annotations.push({
          type: 'synthetic-account-cleanup',
          description: cleanup.accountMayExist
            ? 'Deletion was confirmed through the normal account UI.'
            : 'No signup attempt reached the account-creation phase.',
        });
      } else {
        cleanupStatus = 'unconfirmed';
        markPhase('cleanup-not-confirmed');
        test.info().annotations.push({
          type: 'synthetic-account-cleanup',
          description: 'Synthetic test cleanup could not be confirmed; the run is not clean.',
        });
      }
    }

    await publishSanitizedReport(cleanupStatus);
    if (!cleanupConfirmed && (test.info().status === 'passed' || test.info().status === undefined)) {
      throw new Error('Synthetic test account cleanup was not confirmed.');
    }
  });

  test('signs up from the binder form, recovers a transient sync failure, and resumes the remote binder session', async ({ browser }) => {
    phaseHistory = [];
    failureCategory = null;
    failedPhase = null;
    lastTestBodyPhase = null;

    try {
      markTestPhase('test-setup-started');
      // Allow the full signup, sync-retry, reload, and reauthentication lifecycle; UI waits remain bounded.
      test.setTimeout(600_000);
      markTestPhase('synthetic-credentials-create-started');
      const credentials = createSyntheticCredentials('binder');
      markTestPhase('synthetic-credentials-created');
      const binderName = 'E2E binder ' + credentials.name.slice(-8);
      const binderDescription = 'Synthetic regression record for authenticated binder recovery.';
      const cleanup: PendingBinderCleanup = { credentials, context: null, accountMayExist: false };
      pendingCleanup = cleanup;

      markTestPhase('browser-context-create-started');
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      cleanup.context = context;
      markTestPhase('browser-context-created');
      markTestPhase('telemetry-routing-install-started');
      const telemetryHosts = await blockTelemetryRequests(context);
      markTestPhase('telemetry-routing-installed');
      markTestPhase('page-create-started');
      const page = await context.newPage();
      markTestPhase('page-created');
      markTestPhase('test-body-started');
      let injectedSyncFailure = false;
      const retryPutRequests = new WeakSet<Request>();
      page.on('requestfailed', (request) => {
        if (retryPutRequests.has(request)) markTestPhase('retry-user-state-put-network-error');
      });

      const emptyState = await context.storageState();
      expect(emptyState.cookies).toHaveLength(0);
      expect(emptyState.origins).toHaveLength(0);

      markTestPhase('binder-page-navigation-started');
      await page.goto('/en/tcg/collection?view=custom', { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await rejectCookieBanner(page);
      await expect(page.getByRole('heading', { name: 'Custom collections', exact: true })).toBeVisible({ timeout: 20_000 });
      markTestPhase('guest-custom-view-ready');
      await page.getByRole('button', { name: 'Create collection', exact: true }).first().click({ timeout: 15_000 });

      const binderDialog = page.getByRole('dialog', { name: 'New collection', exact: true });
      const nameInput = binderDialog.getByRole('textbox', { name: 'Name', exact: true });
      const descriptionInput = binderDialog.getByRole('textbox', { name: 'Description', exact: true });
      await expect(binderDialog).toBeVisible({ timeout: 20_000 });
      markTestPhase('binder-form-opened');
      await nameInput.fill(binderName, { timeout: 15_000 });
      await descriptionInput.fill(binderDescription, { timeout: 15_000 });
      markTestPhase('draft-entered');
      markTestPhase('sign-in-requested');
      await binderDialog.getByRole('button', { name: 'Sign in to save this binder', exact: true }).click({ timeout: 15_000 });

      const authDialog = getAuthDialog(page);
      markTestPhase('auth-dialog-wait-started');
      await authDialog.getByRole('textbox', { name: 'Email', exact: true }).waitFor({ state: 'visible', timeout: 20_000 });
      markTestPhase('auth-form-visible');
      await authDialog.getByRole('heading', { name: SIGN_IN_DIALOG_TITLE, exact: true }).waitFor({ state: 'visible', timeout: 20_000 });
      markTestPhase('auth-dialog-opened');
      cleanup.accountMayExist = true;
      markTestPhase('signup-attempt-started');
      await signUpInOpenDialog(page, credentials, 'signin');
      markTestPhase('signup-ui-completed');
      markTestPhase('account-session-check-started');
      await ensureSignedIn(page, credentials, markTestPhase);
      markTestPhase('account-session-ready');

      markTestPhase('draft-resume-check-started');
      await expect(nameInput).toHaveValue(binderName);
      await expect(descriptionInput).toHaveValue(binderDescription);
      await expect(nameInput).toHaveAttribute('aria-invalid', 'false');
      await expect(binderDialog.getByRole('button', { name: 'Save', exact: true })).toBeEnabled({ timeout: 30_000 });
      markTestPhase('draft-resumed');

      await context.route('**/api/user-state', async (route) => {
        const request = route.request();
        if (request.method() === 'PUT' && request.postData()?.includes(binderName)) {
          if (!injectedSyncFailure) {
            injectedSyncFailure = true;
            await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"E2E transient sync failure"}' });
            return;
          }
          retryPutRequests.add(request);
          markTestPhase('retry-user-state-put-started');
        }
        await route.continue();
      });
      markTestPhase('failure-injection-installed');

      markTestPhase('first-save-started');
      await binderDialog.getByRole('button', { name: 'Save', exact: true }).click({ timeout: 15_000 });
      await expect.poll(() => injectedSyncFailure, { timeout: 30_000 }).toBe(true);
      markTestPhase('transient-sync-failure-observed');
      await expect(binderDialog.getByRole('alert')).toContainText(/change was not saved|could not be saved/i, { timeout: 35_000 });
      markTestPhase('sync-error-visible');
      await expect(nameInput).toHaveValue(binderName);
      await expect(descriptionInput).toHaveValue(binderDescription);
      await expect(nameInput).toHaveAttribute('aria-invalid', 'false');

      markTestPhase('retry-save-started');
      markTestPhase('retry-save-button-wait-started');
      await expect(binderDialog.getByRole('button', { name: 'Save', exact: true })).toBeEnabled({ timeout: 30_000 });
      markTestPhase('retry-save-button-enabled');
      const retryUiDeadline = Date.now() + 45_000;
      const retryPutResponsePromise = page.waitForResponse(
        (response) => retryPutRequests.has(response.request()),
        { timeout: Math.max(1, retryUiDeadline - Date.now()) },
      );
      markTestPhase('retry-save-click-started');
      await binderDialog.getByRole('button', { name: 'Save', exact: true }).click({ timeout: 15_000 });
      markTestPhase('retry-save-click-completed');

      const retryPutResponse = await retryPutResponsePromise;
      if (retryPutResponse.status() === 409) markTestPhase('retry-user-state-put-conflict');
      else if (retryPutResponse.ok()) markTestPhase('retry-user-state-put-succeeded');
      else if (retryPutResponse.status() >= 500) markTestPhase('retry-user-state-put-server-error');
      else markTestPhase('retry-user-state-put-rejected');
      expect(retryPutResponse.ok()).toBe(true);

      markTestPhase('retry-remote-state-confirmation-started');
      const remoteAfterSave = await readRemoteUserState(page);
      const accountId = await readAuthSessionUserId(page);
      const bindersAfterSave = remoteAfterSave.data.tcgCustomCollections;
      expect(Array.isArray(bindersAfterSave)).toBe(true);
      expect((bindersAfterSave as Array<{ name?: string }>).filter((entry) => entry.name === binderName)).toHaveLength(1);
      markTestPhase('retry-remote-state-confirmed');
      markTestPhase('remote-state-after-save-confirmed');

      markTestPhase('retry-save-dialog-close-started');
      await expect(binderDialog).toBeHidden({ timeout: Math.max(1, retryUiDeadline - Date.now()) });
      markTestPhase('retry-save-dialog-closed');
      const binderList = page.getByRole('list', { name: 'Custom collections' });
      markTestPhase('retry-binder-visibility-started');
      await expect(binderList.getByRole('heading', { name: binderName, exact: true }))
        .toBeVisible({ timeout: Math.max(1, retryUiDeadline - Date.now()) });
      markTestPhase('retry-binder-visible');
      markTestPhase('retry-save-confirmed');

      markTestPhase('reload-started');
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 });
      await expect(page.getByRole('link', { name: 'Dashboard', exact: true })).toBeVisible({ timeout: 30_000 });
      expect((await readAuthSessionUserId(page)) === accountId, 'Session remained on the expected synthetic account').toBe(true);
      await expect(page.getByRole('list', { name: 'Custom collections' }).getByRole('heading', { name: binderName, exact: true })).toBeVisible({ timeout: 30_000 });
      const remoteAfterReload = await readRemoteUserState(page);
      expect(remoteAfterReload.data.tcgCustomCollections).toEqual(remoteAfterSave.data.tcgCustomCollections);
      const bindersAfterReload = remoteAfterReload.data.tcgCustomCollections as Array<{ name?: string }>;
      expect(bindersAfterReload.filter((entry) => entry.name === binderName)).toHaveLength(1);
      markTestPhase('reload-persistence-confirmed');

      markTestPhase('sign-out-started');
      await page.goto('/en/dashboard', { waitUntil: 'domcontentloaded', timeout: 20_000 });
      const accountSection = await openDashboardAccountSection(page, 20_000);
      const signOutButton = accountSection.getByRole('button', { name: 'Sign out', exact: true });
      await signOutButton.waitFor({ state: 'visible', timeout: 20_000 });
      await signOutButton.click({ timeout: 15_000 });
      await page.getByRole('button', { name: 'Sign in', exact: true }).first().waitFor({ state: 'visible', timeout: 30_000 });
      markTestPhase('signed-out');
      markTestPhase('sign-in-again-started');
      await signInFromHeader(page, credentials, markTestPhase);
      await expect(page.getByRole('link', { name: 'Dashboard', exact: true })).toBeVisible({ timeout: 30_000 });
      expect((await readAuthSessionUserId(page)) === accountId, 'Session returned to the expected synthetic account').toBe(true);
      markTestPhase('session-restored');
      markTestPhase('reconnect-verification-started');
      await page.goto('/en/tcg/collection?view=custom', { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await expect(page.getByRole('list', { name: 'Custom collections' }).getByRole('heading', { name: binderName, exact: true })).toBeVisible({ timeout: 30_000 });
      const remoteAfterSignIn = await readRemoteUserState(page);
      expect(remoteAfterSignIn.data.tcgCustomCollections).toEqual(remoteAfterReload.data.tcgCustomCollections);
      expect((remoteAfterSignIn.data.tcgCustomCollections as Array<{ name?: string }>).filter((entry) => entry.name === binderName)).toHaveLength(1);
      markTestPhase('reconnect-persistence-confirmed');
      expect(injectedSyncFailure).toBe(true);
      expect(telemetryHosts).toEqual([]);
      markTestPhase('telemetry-isolation-confirmed');
      markTestPhase('test-flow-completed');
    } catch (error) {
      failedPhase = lastTestBodyPhase;
      failureCategory = classifySanitizedAuthFailure(failedPhase);
      markPhase('test-body-failed');
      throw error;
    }
  });
});
