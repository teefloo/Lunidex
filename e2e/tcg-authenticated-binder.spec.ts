import { expect, test } from '@playwright/test';
import {
  authE2EEnabled,
  authE2ESkipReason,
  blockTelemetryRequests,
  createSyntheticCredentials,
  deleteSyntheticAccountThroughUi,
  readAuthSessionUserId,
  readRemoteUserState,
  rejectCookieBanner,
  ensureSignedIn,
  signUpInOpenDialog,
} from './lunidex-auth-test-env';

test.describe('authenticated custom binder lifecycle', () => {
  test.skip(!authE2EEnabled, authE2ESkipReason);

  test('signs up from the binder form, recovers a transient sync failure, and resumes the remote binder session', async ({ browser }) => {
    test.setTimeout(180_000);
    const credentials = createSyntheticCredentials('binder');
    const binderName = 'E2E binder ' + credentials.name.slice(-8);
    const binderDescription = 'Synthetic regression record for authenticated binder recovery.';
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const telemetryHosts = await blockTelemetryRequests(context);
    const page = await context.newPage();
    let injectedSyncFailure = false;
    let accountCreated = false;
    let primaryFailure = false;

    try {
      const emptyState = await context.storageState();
      expect(emptyState.cookies).toHaveLength(0);
      expect(emptyState.origins).toHaveLength(0);

      await page.goto('/en/tcg/collection?view=custom');
      await rejectCookieBanner(page);
      await expect(page.getByRole('heading', { name: 'Custom collections', exact: true })).toBeVisible({ timeout: 20_000 });
      await page.getByRole('button', { name: 'Create collection', exact: true }).first().click();

      const binderDialog = page.getByRole('dialog', { name: 'New collection', exact: true });
      const nameInput = binderDialog.getByRole('textbox', { name: 'Name', exact: true });
      const descriptionInput = binderDialog.getByRole('textbox', { name: 'Description', exact: true });
      await nameInput.fill(binderName);
      await descriptionInput.fill(binderDescription);
      await binderDialog.getByRole('button', { name: 'Sign in to save this binder', exact: true }).click();

      const authDialog = page.getByRole('dialog');
      await authDialog.getByRole('heading', { name: 'Welcome back', exact: true }).waitFor({ state: 'visible' });
      await signUpInOpenDialog(page, credentials, 'signin');
      accountCreated = true;
      await ensureSignedIn(page, credentials);

      await expect(nameInput).toHaveValue(binderName);
      await expect(descriptionInput).toHaveValue(binderDescription);
      await expect(nameInput).toHaveAttribute('aria-invalid', 'false');
      await expect(binderDialog.getByRole('button', { name: 'Save', exact: true })).toBeEnabled({ timeout: 30_000 });

      await context.route('**/api/user-state', async (route) => {
        const request = route.request();
        if (request.method() === 'PUT' && !injectedSyncFailure && request.postData()?.includes(binderName)) {
          injectedSyncFailure = true;
          await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"E2E transient sync failure"}' });
          return;
        }
        await route.continue();
      });

      await binderDialog.getByRole('button', { name: 'Save', exact: true }).click();
      await expect.poll(() => injectedSyncFailure, { timeout: 30_000 }).toBe(true);
      await expect(binderDialog.getByRole('alert')).toContainText(/change was not saved|could not be saved/i, { timeout: 35_000 });
      await expect(nameInput).toHaveValue(binderName);
      await expect(descriptionInput).toHaveValue(binderDescription);
      await expect(nameInput).toHaveAttribute('aria-invalid', 'false');

      await expect(binderDialog.getByRole('button', { name: 'Save', exact: true })).toBeEnabled({ timeout: 30_000 });
      await binderDialog.getByRole('button', { name: 'Save', exact: true }).click();

      const binderList = page.getByRole('list', { name: 'Custom collections' });
      await expect(binderList.getByRole('heading', { name: binderName, exact: true })).toBeVisible({ timeout: 45_000 });
      const remoteAfterSave = await readRemoteUserState(page);
      const accountId = await readAuthSessionUserId(page);
      const bindersAfterSave = remoteAfterSave.data.tcgCustomCollections;
      expect(Array.isArray(bindersAfterSave)).toBe(true);
      expect((bindersAfterSave as Array<{ name?: string }>).filter((entry) => entry.name === binderName)).toHaveLength(1);

      await page.reload();
      await expect(page.getByRole('link', { name: 'Dashboard', exact: true })).toBeVisible({ timeout: 30_000 });
      expect(await readAuthSessionUserId(page)).toBe(accountId);
      await expect(page.getByRole('list', { name: 'Custom collections' }).getByRole('heading', { name: binderName, exact: true })).toBeVisible({ timeout: 30_000 });
      const remoteAfterReload = await readRemoteUserState(page);
      expect(remoteAfterReload.data.tcgCustomCollections).toEqual(remoteAfterSave.data.tcgCustomCollections);
      const bindersAfterReload = remoteAfterReload.data.tcgCustomCollections as Array<{ name?: string }>;
      expect(bindersAfterReload.filter((entry) => entry.name === binderName)).toHaveLength(1);

      await page.goto('/en/dashboard');
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
      const signInDialog = page.getByRole('dialog');
      await signInDialog.getByRole('heading', { name: 'Welcome back', exact: true }).waitFor({ state: 'visible' });
      await signInDialog.getByRole('textbox', { name: 'Email', exact: true }).fill(credentials.email);
      await signInDialog.getByLabel('Password', { exact: true }).fill(credentials.password);
      await signInDialog.getByRole('button', { name: 'Sign in', exact: true }).first().click();
      await expect(page.getByRole('link', { name: 'Dashboard', exact: true })).toBeVisible({ timeout: 30_000 });
      expect(await readAuthSessionUserId(page)).toBe(accountId);
      await page.goto('/en/tcg/collection?view=custom');
      await expect(page.getByRole('list', { name: 'Custom collections' }).getByRole('heading', { name: binderName, exact: true })).toBeVisible({ timeout: 30_000 });
      const remoteAfterSignIn = await readRemoteUserState(page);
      expect(remoteAfterSignIn.data.tcgCustomCollections).toEqual(remoteAfterReload.data.tcgCustomCollections);
      expect((remoteAfterSignIn.data.tcgCustomCollections as Array<{ name?: string }>).filter((entry) => entry.name === binderName)).toHaveLength(1);
      expect(injectedSyncFailure).toBe(true);
      expect(telemetryHosts).toEqual([]);
    } catch (error) {
      primaryFailure = true;
      throw error;
    } finally {
      let cleanupSucceeded = !accountCreated;
      if (accountCreated) {
        try {
          cleanupSucceeded = await deleteSyntheticAccountThroughUi(page, credentials);
        } catch {
          cleanupSucceeded = false;
        }
        if (!cleanupSucceeded) {
          test.info().annotations.push({ type: 'cleanup-failure', description: 'The generated @example.test account could not be deleted through its account UI.' });
        }
      }
      await context.close();
      if (!cleanupSucceeded && !primaryFailure) throw new Error('The generated synthetic test account cleanup failed.');
    }
  });
});
