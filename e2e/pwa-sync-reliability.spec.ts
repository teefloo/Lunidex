import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';

const userId = '00000000-0000-4000-8000-000000000001';
const updatedAt = '2026-10-19T10:00:00.000Z';

type SyncStatePayload = Record<string, unknown>;

function makeInitialState(overrides: SyncStatePayload = {}): SyncStatePayload {
  return {
    favorites: [25],
    caughtPokemon: [],
    tcgOwnedCards: [],
    tcgLegacyOwnedCards: [],
    tcgCollections: [],
    tcgCollectionCards: [],
    tcgActiveCollections: [],
    tcgCollectionModelVersion: 3,
    tcgBrowseLanguage: 'en',
    tcgDisplayCurrency: 'EUR',
    tcgWishlistCards: ['base1-4'],
    tcgCustomCollections: [],
    tcgCustomCollectionCards: [],
    tcgCustomCollectionLayouts: [],
    theme: 'light',
    ...overrides,
  };
}

interface MockAppController {
  setSignedIn: (value: boolean) => void;
  getState: () => SyncStatePayload;
  getSessionRequests: () => number;
  getUserStateGetRequests: () => number;
  getUserStatePutPayloads: () => Array<{ data: SyncStatePayload; expectedUpdatedAt: string | null }>;
}

async function setupMockedApp(
  context: BrowserContext,
  initialState: SyncStatePayload = makeInitialState(),
): Promise<MockAppController> {
  let signedIn = true;
  let state: SyncStatePayload = { ...initialState };
  let stateVersion = updatedAt;
  let sessionRequests = 0;
  let userStateGetRequests = 0;
  const userStatePutPayloads: Array<{ data: SyncStatePayload; expectedUpdatedAt: string | null }> = [];

  await context.route('**/api/auth/**', async (route: Route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith('/get-session')) {
      sessionRequests += 1;
      if (!signedIn) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Unauthenticated' }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: userId,
            email: 'trainer@example.test',
            name: 'E2E Trainer',
            createdAt: updatedAt,
          },
          session: {
            id: 'e2e-session',
            token: 'e2e-token',
            expiresAt: '2027-10-19T10:00:00.000Z',
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/sign-out')) {
      signedIn = false;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    });
  });

  await context.route('**/api/user-state', async (route: Route) => {
    const method = route.request().method().toUpperCase();
    if (!signedIn) {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Unauthenticated' }),
      });
      return;
    }

    if (method === 'GET') {
      userStateGetRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: state, updatedAt: stateVersion }),
      });
      return;
    }

    if (method === 'PUT') {
      const body = route.request().postDataJSON() as {
        data?: SyncStatePayload;
        expectedUpdatedAt?: string | null;
      };
      if (body?.data && typeof body.data === 'object') {
        state = body.data;
        stateVersion = new Date(Date.parse(stateVersion) + 1_000).toISOString();
        userStatePutPayloads.push({
          data: body.data,
          expectedUpdatedAt: body.expectedUpdatedAt ?? null,
        });
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: state, updatedAt: stateVersion }),
      });
      return;
    }

    await route.continue();
  });

  await context.route('**/api/tcg/sets*', async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sets: [
          {
            id: 'base1',
            name: 'Base Set',
            cardCount: { total: 102, official: 102 },
            releaseDate: '1999-01-09',
            serie: { id: 'base', name: 'Base' },
          },
        ],
      }),
    });
  });

  await context.route('**/api/tcg/collection/set-cards*', async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ cards: [] }),
    });
  });

  await context.route('**/api/analytics/**', async (route: Route) => {
    await route.fulfill({ status: 204, body: '' });
  });

  await context.route('https://pokeapi.co/**', async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ count: 0, results: [] }),
    });
  });

  await context.route('https://api.tcgdex.net/**', async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    });
  });

  return {
    setSignedIn: (value: boolean) => {
      signedIn = value;
    },
    getState: () => state,
    getSessionRequests: () => sessionRequests,
    getUserStateGetRequests: () => userStateGetRequests,
    getUserStatePutPayloads: () => userStatePutPayloads,
  };
}

async function readIdbUserState(
  page: Page,
  targetUserId: string,
): Promise<{ data: SyncStatePayload; updatedAt: string | null; hasPendingLocalChanges?: boolean } | null> {
  return page.evaluate(async (uid) => {
    return await new Promise((resolve, reject) => {
      const request = indexedDB.open('keyval-store');
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('keyval')) {
          db.createObjectStore('keyval');
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('keyval')) {
          db.close();
          resolve(null);
          return;
        }
        const tx = db.transaction('keyval', 'readonly');
        const store = tx.objectStore('keyval');
        const getReq = store.get(`lunidex-user-state-v1:${uid}`);
        getReq.onsuccess = () => {
          db.close();
          resolve(
            (getReq.result as { data: SyncStatePayload; updatedAt: string | null; hasPendingLocalChanges?: boolean } | undefined)
              ?? null,
          );
        };
        getReq.onerror = () => {
          db.close();
          reject(getReq.error);
        };
      };
    });
  }, targetUserId);
}

async function seedIdbUserState(
  page: Page,
  targetUserId: string,
  value: { data: SyncStatePayload; updatedAt: string | null; hasPendingLocalChanges?: boolean },
): Promise<void> {
  await page.evaluate(async ({ uid, payload }) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('keyval-store');
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('keyval')) {
          db.createObjectStore('keyval');
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('keyval', 'readwrite');
        const store = tx.objectStore('keyval');
        const putReq = store.put(payload, `lunidex-user-state-v1:${uid}`);
        putReq.onsuccess = () => {
          db.close();
          resolve();
        };
        putReq.onerror = () => {
          db.close();
          reject(putReq.error);
        };
      };
    });
  }, { uid: targetUserId, payload: value });
}

async function waitForCollectionReady(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Custom', exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Collection Overview' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Collection synchronization' })).toHaveCount(0);
}

async function waitForServiceWorkerActive(page: Page): Promise<void> {
  await expect.poll(async () => {
    return await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const reg = await navigator.serviceWorker.getRegistration();
      return Boolean(reg?.active && reg.active.state === 'activated' && navigator.serviceWorker.controller);
    });
  }, { timeout: 25_000 }).toBe(true);
}

test.describe('PWA & sync reliability regressions', () => {
  test('Scenario 1: recovers cleanly with a single bounded reload when AccountSyncBridge chunk returns 404 during deployment', async ({ browser }) => {
    const context = await browser.newContext();
    const controller = await setupMockedApp(context);

    let syncChunkFailedOnce = false;
    let documentNavigations = 0;

    await context.route('**/_next/static/chunks/*.js*', async (route: Route) => {
      const response = await route.fetch();
      const body = await response.text();
      if (!syncChunkFailedOnce && body.includes('lunidex-user-state-v1:')) {
        syncChunkFailedOnce = true;
        await route.fulfill({
          status: 404,
          contentType: 'text/plain',
          body: 'Not Found',
        });
        return;
      }
      await route.fulfill({ response, body });
    });

    const t0 = Date.now();
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.text().includes('[ONLINE LISTENER REGISTERED]')) console.log(msg.text());
    });
    page.on('request', (req) => {
      if (req.isNavigationRequest()) console.log(`[S5-DIAG +${Date.now() - t0}ms NAV]`, req.url());
      if (req.url().includes('/api/user-state')) console.log(`[S5-DIAG +${Date.now() - t0}ms API]`, req.method(), req.url());
    });
    page.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame() && request.url().includes('/en/tcg/collection')) {
        documentNavigations += 1;
      }
    });

    await page.goto('/en/tcg/collection');
    await expect.poll(() => syncChunkFailedOnce, { timeout: 15_000 }).toBe(true);
    await expect.poll(() => documentNavigations, { timeout: 15_000 }).toBe(2);
    await waitForCollectionReady(page);
    await expect.poll(() => controller.getUserStateGetRequests(), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);

    const recoveryRaw = await page.evaluate(() => window.sessionStorage.getItem('lunidex-pwa-recovery-v1'));
    expect(recoveryRaw).not.toBeNull();
    const recovery = JSON.parse(recoveryRaw as string) as { timestamp?: number; reason?: string };
    expect(typeof recovery.timestamp).toBe('number');
    expect(recovery.reason).toBe('sync-bridge-chunk');

    // Ensure no further reload happens after recovery.
    await page.waitForTimeout(1_000);
    expect(documentNavigations).toBe(2);

    await context.unrouteAll({ behavior: 'ignoreErrors' });
    await context.close();
  });

  test('Scenario 2: old PWA reopened after deployment runs SW update check on visibilitychange without wiping IndexedDB user data', async ({ browser }) => {
    const context = await browser.newContext();
    await setupMockedApp(context, makeInitialState({ favorites: [25], tcgWishlistCards: ['base1-4'] }));

    const t0 = Date.now();
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.text().includes('[ONLINE LISTENER REGISTERED]')) console.log(msg.text());
    });
    page.on('request', (req) => {
      if (req.isNavigationRequest()) console.log(`[S5-DIAG +${Date.now() - t0}ms NAV]`, req.url());
      if (req.url().includes('/api/user-state')) console.log(`[S5-DIAG +${Date.now() - t0}ms API]`, req.method(), req.url());
    });
    // Seed IndexedDB on same origin before opening the authenticated collection workspace.
    await page.goto('/offline');
    await seedIdbUserState(page, userId, {
      data: makeInitialState({ favorites: [25], tcgWishlistCards: ['base1-4'] }),
      updatedAt,
    });

    await page.goto('/en/tcg/collection');
    await waitForCollectionReady(page);
    await waitForServiceWorkerActive(page);

    // Track ServiceWorkerRegistration.prototype.update calls & verify sw.js is active.
    await page.evaluate(() => {
      (window as unknown as { __swUpdateCalls: number }).__swUpdateCalls = 0;
      const originalUpdate = ServiceWorkerRegistration.prototype.update;
      ServiceWorkerRegistration.prototype.update = function patchedUpdate() {
        (window as unknown as { __swUpdateCalls: number }).__swUpdateCalls += 1;
        return originalUpdate.apply(this);
      };
    });

    // Simulate app returning to foreground (visibilityState === 'visible').
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await page.waitForFunction(
      () => (window as unknown as { __swUpdateCalls?: number }).__swUpdateCalls && (window as unknown as { __swUpdateCalls: number }).__swUpdateCalls >= 1,
      undefined,
      { timeout: 10_000 },
    );

    const idbState = await readIdbUserState(page, userId);
    expect(idbState).not.toBeNull();
    expect(idbState?.data.favorites).toEqual([25]);
    expect(idbState?.data.tcgWishlistCards).toEqual(['base1-4']);

    await context.close();
  });

  test('Scenario 3: preserves local modifications in UI/store/IndexedDB during temporary loss of connection', async ({ browser }) => {
    const context = await browser.newContext();
    const controller = await setupMockedApp(context, makeInitialState({ favorites: [25], theme: 'light' }));

    const t0 = Date.now();
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.text().includes('[ONLINE LISTENER REGISTERED]')) console.log(msg.text());
    });
    page.on('request', (req) => {
      if (req.isNavigationRequest()) console.log(`[S5-DIAG +${Date.now() - t0}ms NAV]`, req.url());
      if (req.url().includes('/api/user-state')) console.log(`[S5-DIAG +${Date.now() - t0}ms API]`, req.method(), req.url());
    });
    page.on('request', (req) => {
      if (req.isNavigationRequest()) console.log('[S5 NAV]', req.url());
      if (req.url().includes('/api/user-state')) console.log('[S5 API]', req.method(), req.url());
    });
    await page.goto('/en/tcg/collection');
    await waitForCollectionReady(page);
    await expect.poll(() => controller.getUserStateGetRequests(), { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
    await waitForServiceWorkerActive(page);

    const themeButton = page.locator('button.site-header-theme-action').first();
    await expect(themeButton).toHaveAttribute('aria-label', 'Theme: Light', { timeout: 10_000 });
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    // Simulate temporary loss of connection.
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));

    const putCountBefore = controller.getUserStatePutPayloads().length;

    // Perform a local modification via UI while offline (toggle theme light -> dark).
    await themeButton.click();

    await expect(page.locator('html')).toHaveClass(/dark/);

    // Wait past the 100ms debounce to confirm offline write is deferred locally, not sent, and preserved in IDB.
    await page.waitForTimeout(300);
    expect(controller.getUserStatePutPayloads().length).toBe(putCountBefore);

    const idbState = await readIdbUserState(page, userId);
    expect(idbState).not.toBeNull();
    expect(idbState?.data.theme).toBe('dark');
    expect(idbState?.data.favorites).toEqual([25]);

    await context.close();
  });

  test('Scenario 4: session expiration cleanly transitions to unauthenticated state without getting stuck on Collection synchronization unavailable', async ({ browser }) => {
    const context = await browser.newContext();
    const controller = await setupMockedApp(context);

    const t0 = Date.now();
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.text().includes('[ONLINE LISTENER REGISTERED]')) console.log(msg.text());
    });
    page.on('request', (req) => {
      if (req.isNavigationRequest()) console.log(`[S5-DIAG +${Date.now() - t0}ms NAV]`, req.url());
      if (req.url().includes('/api/user-state')) console.log(`[S5-DIAG +${Date.now() - t0}ms API]`, req.method(), req.url());
    });
    page.on('requestfailed', (req) => {
      console.log('[Scenario 5 requestfailed]', req.url(), req.failure()?.errorText);
    });
    page.on('request', (req) => {
      if (req.isNavigationRequest()) {
        console.log('[Scenario 5 nav request]', req.url());
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.log('[Scenario 5 console.error]', msg.text());
    });
    await page.goto('/en/tcg/collection');
    await waitForCollectionReady(page);

    // Expire the session on the server.
    controller.setSignedIn(false);

    // Trigger session recheck via window focus / visibilitychange.
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // Should transition cleanly to unauthenticated UI (SyncRequiredPanel), never stuck on SyncStatusPanel unavailable.
    await expect(page.getByRole('heading', { name: 'Collection synchronization' })).toHaveCount(0);
    await expect(
      page.getByText('Your account is signed in, but your saved data is temporarily unavailable. Please try again in a moment.'),
    ).toHaveCount(0);
    await expect(page.getByRole('button', { name: /sign in/i }).first()).toBeVisible({ timeout: 10_000 });

    await context.close();
  });

  test('Scenario 5: synchronizes offline local modifications automatically via PUT /api/user-state after reconnection', async ({ browser }) => {
    const context = await browser.newContext();
    const controller = await setupMockedApp(context, makeInitialState({ favorites: [25], theme: 'light' }));

    const page = await context.newPage();
    await page.goto('/en/tcg/collection');
    await waitForCollectionReady(page);
    await expect.poll(() => controller.getUserStateGetRequests(), { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
    await waitForServiceWorkerActive(page);

    const themeButton = page.locator('button.site-header-theme-action').first();
    await expect(themeButton).toHaveAttribute('aria-label', 'Theme: Light', { timeout: 10_000 });

    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));

    await themeButton.click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.waitForTimeout(300);
    expect(controller.getUserStatePutPayloads().length).toBe(0);

    // Restore connection and ensure online event triggers sync.
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online'))).catch(() => undefined);

    await expect.poll(() => controller.getUserStatePutPayloads().length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
    const lastPut = controller.getUserStatePutPayloads().at(-1);
    expect(lastPut?.data.theme).toBe('dark');
    expect(lastPut?.data.favorites).toEqual([25]);

    await context.close();
  });

  test('Scenario 6: normal navigation with active SW always hits network for /api/auth/get-session and /api/user-state with zero uncaught page errors', async ({ browser }) => {
    const context = await browser.newContext();
    const controller = await setupMockedApp(context);

    const pageErrors: Error[] = [];
    const t0 = Date.now();
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.text().includes('[ONLINE LISTENER REGISTERED]')) console.log(msg.text());
    });
    page.on('request', (req) => {
      if (req.isNavigationRequest()) console.log(`[S5-DIAG +${Date.now() - t0}ms NAV]`, req.url());
      if (req.url().includes('/api/user-state')) console.log(`[S5-DIAG +${Date.now() - t0}ms API]`, req.method(), req.url());
    });
    page.on('pageerror', (error) => {
      pageErrors.push(error);
    });

    await page.goto('/en/tcg');
    await waitForServiceWorkerActive(page);
    // Reload once so the active SW controls the page.
    await page.reload();
    await waitForServiceWorkerActive(page);
    const swControlled = await page.evaluate(() => Boolean(navigator.serviceWorker.controller));
    expect(swControlled).toBe(true);

    const routes = ['/en/tcg', '/en/pokedex', '/en/tcg/collection'] as const;
    for (const routePath of routes) {
      const sessionsBefore = controller.getSessionRequests();
      const userStatesBefore = controller.getUserStateGetRequests();

      await page.goto(routePath);
      await expect.poll(() => controller.getSessionRequests(), { timeout: 10_000 }).toBeGreaterThan(sessionsBefore);
      await expect.poll(() => controller.getUserStateGetRequests(), { timeout: 10_000 }).toBeGreaterThan(userStatesBefore);
    }

    expect(pageErrors).toEqual([]);
    await context.close();
  });

  test('Scenario 7: anti-loop protection stays effective after reload even if AccountSyncBridge chunk fails on all attempts', async ({ browser }) => {
    const context = await browser.newContext();
    await setupMockedApp(context);

    let chunk404Count = 0;
    let documentNavigations = 0;

    await context.route('**/_next/static/chunks/*.js*', async (route: Route) => {
      const response = await route.fetch();
      const body = await response.text();
      if (body.includes('lunidex-user-state-v1:')) {
        chunk404Count += 1;
        await route.fulfill({
          status: 404,
          contentType: 'text/plain',
          body: 'Not Found',
        });
        return;
      }
      await route.fulfill({ response, body });
    });

    const page = await context.newPage();
    page.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame() && request.url().includes('/en/tcg/collection')) {
        documentNavigations += 1;
      }
    });

    await page.goto('/en/tcg/collection');
    await expect.poll(() => chunk404Count, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
    await expect.poll(() => documentNavigations, { timeout: 15_000 }).toBe(2);

    // Wait long enough for any potential second reload to occur.
    await page.waitForTimeout(2_000);
    expect(documentNavigations).toBe(2);

    const recoveryRaw = await page.evaluate(() => window.sessionStorage.getItem('lunidex-pwa-recovery-v1'));
    expect(recoveryRaw).not.toBeNull();
    const recovery = JSON.parse(recoveryRaw as string) as { timestamp?: number; reason?: string };
    expect(typeof recovery.timestamp).toBe('number');
    expect(recovery.reason).toBe('sync-bridge-chunk');

    await expect(page.getByRole('heading', { name: 'Collection synchronization' })).toBeVisible({ timeout: 15_000 });

    await context.unrouteAll({ behavior: 'ignoreErrors' });
    await context.close();
  });

  test('Scenario 8: preserves unsynced local modifications across session expiration, reload, and re-sign-in', async ({ browser }) => {
    const context = await browser.newContext();
    const controller = await setupMockedApp(context, makeInitialState({ favorites: [25], theme: 'light' }));

    const page = await context.newPage();
    await page.goto('/en/tcg/collection');
    await waitForCollectionReady(page);
    await expect.poll(() => controller.getUserStateGetRequests(), { timeout: 10_000 }).toBeGreaterThanOrEqual(1);

    const themeButton = page.locator('button.site-header-theme-action').first();
    await expect(themeButton).toHaveAttribute('aria-label', 'Theme: Light', { timeout: 10_000 });
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    // Expire the session on the server before making a local modification so PUT /api/user-state returns 401.
    controller.setSignedIn(false);
    const putCountBefore = controller.getUserStatePutPayloads().length;

    await themeButton.click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.waitForTimeout(300);
    expect(controller.getUserStatePutPayloads().length).toBe(putCountBefore);

    const idbBeforeReload = await readIdbUserState(page, userId);
    expect(idbBeforeReload).not.toBeNull();
    expect(idbBeforeReload?.data.theme).toBe('dark');
    expect(idbBeforeReload?.hasPendingLocalChanges).toBe(true);

    // Reload (simulating version-change / fresh load while still unauthenticated).
    await page.reload();
    await expect(page.getByRole('button', { name: /sign in/i }).first()).toBeVisible({ timeout: 15_000 });

    const idbAfterReload = await readIdbUserState(page, userId);
    expect(idbAfterReload).not.toBeNull();
    expect(idbAfterReload?.data.theme).toBe('dark');
    expect(idbAfterReload?.hasPendingLocalChanges).toBe(true);

    // Re-authenticate and reload / re-focus so AccountSyncBridge initializes and flushes pending local changes.
    controller.setSignedIn(true);
    await page.reload();
    await waitForCollectionReady(page);

    await expect.poll(() => controller.getUserStatePutPayloads().length, { timeout: 15_000 }).toBeGreaterThan(putCountBefore);
    const lastPut = controller.getUserStatePutPayloads().at(-1);
    expect(lastPut?.data.theme).toBe('dark');
    expect(lastPut?.data.favorites).toEqual([25]);

    await context.close();
  });

  test('Scenario 9: upgrades cleanly from a simulated pre-PR #128 Service Worker with pages-v4 cache', async ({ browser }) => {
    const context = await browser.newContext();
    await setupMockedApp(context);

    const legacySwScript = `
      const CACHE_NAME = 'pages-v4';
      self.addEventListener('install', (event) => {
        event.waitUntil(
          caches.open(CACHE_NAME)
            .then((cache) => cache.put('/offline', new Response('legacy-offline', { headers: { 'content-type': 'text/html' } })))
            .then(() => self.skipWaiting())
        );
      });
      self.addEventListener('activate', (event) => {
        event.waitUntil(self.clients.claim());
      });
    `;

    await context.route('**/sw.js', async (route: Route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: legacySwScript,
      });
    });

    const pageErrors: Error[] = [];
    const page = await context.newPage();
    page.on('pageerror', (error) => {
      pageErrors.push(error);
    });

    await page.goto('/en/tcg');
    await waitForServiceWorkerActive(page);
    const hasLegacyCache = await page.evaluate(async () => caches.has('pages-v4'));
    expect(hasLegacyCache).toBe(true);

    // Remove the /sw.js intercept so the real PR #128 Service Worker is served.
    await context.unroute('**/sw.js');

    await page.evaluate(async () => {
      const win = window as unknown as { __swControllerChanged?: boolean };
      win.__swControllerChanged = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        win.__swControllerChanged = true;
      });
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) {
        await registration.update();
      }
    });

    await page.waitForFunction(
      () => (window as unknown as { __swControllerChanged?: boolean }).__swControllerChanged === true,
      undefined,
      { timeout: 25_000 },
    );

    await waitForServiceWorkerActive(page);
    await page.goto('/en/tcg/collection');
    await waitForCollectionReady(page);
    const hasController = await page.evaluate(() => Boolean(navigator.serviceWorker.controller));
    expect(hasController).toBe(true);
    expect(pageErrors).toEqual([]);

    await context.close();
  });

  test('Scenario 10: synchronizes and recovers via Retry button even when navigator.onLine falsely reports false', async ({ browser }) => {
    // Part A: HAR incident on initial load when navigator.onLine falsely reports false
    const contextA = await browser.newContext();
    const controllerA = await setupMockedApp(contextA);
    await contextA.addInitScript(() => {
      Object.defineProperty(window.navigator, 'onLine', {
        configurable: true,
        get: () => false,
      });
    });

    const pageA = await contextA.newPage();
    await pageA.goto('/en/tcg/collection');
    expect(await pageA.evaluate(() => window.navigator.onLine)).toBe(false);
    await expect.poll(() => controllerA.getUserStateGetRequests(), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
    await waitForCollectionReady(pageA);
    await expect(pageA.getByRole('heading', { name: 'Collection synchronization' })).toHaveCount(0);
    await contextA.close();

    // Part B: Retry Synchronization button works when navigator.onLine === false
    const contextB = await browser.newContext();
    await setupMockedApp(contextB);
    await contextB.addInitScript(() => {
      Object.defineProperty(window.navigator, 'onLine', {
        configurable: true,
        get: () => false,
      });
    });

    let failUserState = true;
    await contextB.route('**/api/user-state', async (route: Route) => {
      if (failUserState) {
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Temporarily unavailable' }),
        });
        return;
      }
      await route.fallback();
    });

    const pageErrors: Error[] = [];
    const pageB = await contextB.newPage();
    pageB.on('pageerror', (error) => {
      pageErrors.push(error);
    });

    await pageB.goto('/en/tcg/collection');
    await expect(pageB.getByRole('heading', { name: 'Collection synchronization' })).toBeVisible({ timeout: 15_000 });
    const retryButton = pageB.getByRole('button', { name: /retry synchronization/i });
    await expect(retryButton).toBeVisible();

    failUserState = false;
    await retryButton.click();

    await waitForCollectionReady(pageB);
    await expect(pageB.getByRole('heading', { name: 'Collection synchronization' })).toHaveCount(0);
    expect(pageErrors).toEqual([]);
    await contextB.close();
  });
});
