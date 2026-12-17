#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  args: process.argv.slice(2),
  options: {
    sizes: { type: 'string', default: '0,100,1000,5000' },
    runs: { type: 'string', default: '5' },
    'remote-delay-ms': { type: 'string', default: '1000' },
  },
  allowPositionals: true,
});
if (positionals.length !== 1) {
  throw new Error('Usage: node scripts/performance-personal-collection.mjs <http://127.0.0.1:port> [--sizes 0,100,1000,5000] [--runs 5] [--remote-delay-ms 1000]');
}

const origin = new URL(positionals[0]).origin;
assert.match(origin, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
const sizes = values.sizes.split(',').map((size) => Number(size.trim()));
const runs = Number(values.runs);
const remoteDelayMs = Number(values['remote-delay-ms']);
assert(sizes.length > 0 && sizes.every((size) => Number.isSafeInteger(size) && size >= 0), 'Sizes must be non-negative integers.');
assert(Number.isInteger(runs) && runs >= 1, '--runs must be a positive integer.');
assert(Number.isInteger(remoteDelayMs) && remoteDelayMs >= 0, '--remote-delay-ms must be a non-negative integer.');

const { chromium } = createRequire(process.cwd() + '/package.json')('playwright');
const userId = '00000000-0000-4000-8000-000000000001';
const collectionId = '126e8648-39da-4fc9-88b2-fd194d28cc5a';
const timestamp = '2026-10-19T10:00:00.000Z';
const name = 'Benchmark Binder';
const sets = [{
  id: 'base1', name: 'Base Set', cardCount: { total: 102, official: 102 },
  releaseDate: '1999-01-09', serie: { id: 'base', name: 'Base' },
}];

function makeState(cardCount) {
  return {
    favorites: [25], caughtPokemon: [], tcgOwnedCards: [], tcgLegacyOwnedCards: [],
    tcgCollections: [], tcgCollectionCards: [], tcgActiveCollections: [],
    tcgCollectionModelVersion: 3, tcgBrowseLanguage: 'en', tcgDisplayCurrency: 'EUR',
    tcgWishlistCards: [], tcgCustomCollectionLayouts: [],
    tcgCustomCollections: [{ id: collectionId, name, createdAt: timestamp, updatedAt: timestamp }],
    tcgCustomCollectionCards: Array.from({ length: cardCount }, (_, index) => ({
      collectionId,
      cardId: `base1-${String(index + 1).padStart(5, '0')}`,
      language: 'en',
      cardName: `Fixture Card ${index + 1}`,
      addedAt: timestamp,
    })),
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function readUserStateCacheCount(page) {
  return page.evaluate(async (key) => {
    // A brand-new Playwright page starts on about:blank, whose opaque origin
    // cannot access IndexedDB. That is an empty cache by definition. Once the
    // page is same-origin, IndexedDB errors are allowed to fail the benchmark.
    if (location.origin === 'null' || location.protocol === 'about:') return null;
    const databases = await indexedDB.databases();
    if (!databases.some((database) => database.name === 'keyval-store')) return null;
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open('keyval-store');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      if (!database.objectStoreNames.contains('keyval')) return null;
      return await new Promise((resolve, reject) => {
        const request = database.transaction('keyval', 'readonly').objectStore('keyval').get(key);
        request.onsuccess = () => resolve(request.result?.data?.tcgCustomCollectionCards?.length ?? null);
        request.onerror = () => reject(request.error);
      });
    } finally {
      database.close();
    }
  }, `lunidex-user-state-v1:${userId}`);
}

const browser = await chromium.launch();
const rows = [];
try {
  // The RSC route fetches a set catalog even for the custom collection view.
  // Measure the first server response separately, then warm that existing
  // server cache so client rows isolate browser work.
  const serverCatalogWarmupStartedAt = performance.now();
  const warmup = await fetch(`${origin}/en/tcg/collection?view=custom`);
  assert.equal(warmup.status, 200, 'The local collection route must be available.');
  await warmup.text();
  const serverCatalogWarmup = {
    path: '/en/tcg/collection?view=custom',
    status: warmup.status,
    durationMs: Number((performance.now() - serverCatalogWarmupStartedAt).toFixed(2)),
    scope: 'first full local response before server-cache warmup; excluded from client rows',
  };

  for (const cardCount of sizes) {
    const state = makeState(cardCount);
    const stateBytes = Buffer.byteLength(JSON.stringify(state));
    for (let run = 1; run <= runs; run += 1) {
      const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' });
      await context.addInitScript(() => {
        // Avoid including an interactive consent decision in the navigation measurement.
        // The rejected legacy value also keeps optional browser measurement disabled.
        try { localStorage.setItem('primedex-cookie-consent', 'rejected'); } catch { /* unavailable */ }
        window.benchmarkLcp = 0;
        window.benchmarkLongTasks = { supported: false, count: 0, totalDurationMs: 0 };
        new PerformanceObserver((list) => {
          window.benchmarkLcp = list.getEntries().at(-1)?.startTime ?? 0;
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        try {
          const longTaskObserver = new PerformanceObserver((list) => {
            window.benchmarkLongTasks.count += list.getEntries().length;
            window.benchmarkLongTasks.totalDurationMs += list.getEntries()
              .reduce((total, entry) => total + entry.duration, 0);
          });
          longTaskObserver.observe({ type: 'longtask', buffered: true });
          window.benchmarkLongTasks.supported = true;
        } catch { /* Long Task API is not supported by this browser. */ }
      });

      let totalRequests = 0;
      let activeMode = 'setup';
      let modeStartedAt = 0;
      const userStateRequests = [];
      const remoteCompleted = new Map();

      await context.route('**/*', async (route) => {
        totalRequests += 1;
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin || url.pathname === '/_next/image') return route.abort();
        if (url.pathname === '/api/auth/get-session') {
          return route.fulfill({ json: {
            user: { id: userId, email: 'trainer@example.test', name: 'Benchmark Trainer', createdAt: timestamp },
            session: { id: 'synthetic-session', token: 'synthetic-token', expiresAt: '2027-10-19T10:00:00.000Z' },
          } });
        }
        if (url.pathname === '/api/user-state') {
          const startedAt = performance.now();
          const requestIndex = userStateRequests.filter((row) => row.mode === activeMode).length;
          const row = {
            mode: activeMode,
            method: request.method(),
            requestIndex: requestIndex + 1,
            startOffsetMs: Number((startedAt - modeStartedAt).toFixed(2)),
            fixtureCards: state.tcgCustomCollectionCards.length,
            responseBytes: stateBytes,
          };
          if (request.method() === 'GET' && remoteDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, remoteDelayMs));
          }
          const response = request.method() === 'GET'
            ? { accountId: userId, data: state, updatedAt: timestamp }
            : { accountId: userId, data: state, updatedAt: timestamp };
          await route.fulfill({ json: response });
          row.durationMs = Number((performance.now() - startedAt).toFixed(2));
          row.completeOffsetMs = Number((performance.now() - modeStartedAt).toFixed(2));
          userStateRequests.push(row);
          remoteCompleted.get(activeMode)?.resolve(row);
          return;
        }
        if (url.pathname === '/api/tcg/sets') return route.fulfill({ json: { sets } });
        if (url.pathname === '/api/tcg/collection/set-cards') return route.fulfill({ json: { cards: [] } });
        return route.continue();
      });

      const page = await context.newPage();
      page.setDefaultTimeout(15000);

      for (const mode of ['cold', 'warm']) {
        activeMode = mode;
        const completion = deferred();
        remoteCompleted.set(mode, completion);
        const initialRequests = totalRequests;
        const initialStateRequestCount = userStateRequests.length;
        if (mode === 'cold') {
          const preexistingCacheCount = await readUserStateCacheCount(page);
          assert.equal(preexistingCacheCount, null, 'A cold browser context must not contain a prior user-state cache.');
        }
        const startedAt = performance.now();
        modeStartedAt = startedAt;
        const response = mode === 'cold'
          ? await page.goto(`${origin}/en/tcg/collection?view=custom`, { waitUntil: 'domcontentloaded' })
          : await page.reload({ waitUntil: 'domcontentloaded' });
        assert.equal(response.status(), 200);
        assert.equal(await page.getByRole('region', { name: 'Cookie consent' }).count(), 0, 'Cookie consent must not add interaction work to the measured navigation.');
        const heading = page.getByRole('heading', { name, exact: true }).first();
        if (!await heading.isVisible()) await page.getByRole('button', { name: 'Custom', exact: true }).click();
        await heading.waitFor({ state: 'visible' });
        const countBadge = heading.locator('xpath=..').locator('span').first();
        await countBadge.waitFor({ state: 'visible' });
        const displayedCountText = await countBadge.innerText();
        const displayedCardCount = Number(displayedCountText.replace(/\D/g, ''));
        assert.equal(displayedCardCount, cardCount, `Displayed card count must match the ${cardCount}-card fixture (${mode}, run ${run}).`);
        const readyAt = performance.now();
        const readyMs = Number((readyAt - startedAt).toFixed(2));
        const client = await page.evaluate(() => {
          const nav = performance.getEntriesByType('navigation')[0];
          return {
            ttfbMs: nav.responseStart - nav.requestStart,
            lcpMs: window.benchmarkLcp,
            htmlBytes: nav.decodedBodySize,
            longTaskCount: window.benchmarkLongTasks.count,
            longTaskDurationMs: Number(window.benchmarkLongTasks.totalDurationMs.toFixed(2)),
            longTaskApiSupported: window.benchmarkLongTasks.supported,
          };
        });
        const stateRequestsBeforeWait = userStateRequests.slice(initialStateRequestCount);
        const stateRequestPromise = stateRequestsBeforeWait.length > 0
          ? Promise.resolve(stateRequestsBeforeWait[0])
          : completion.promise;
        let timeoutId;
        const requestCompletion = await Promise.race([
          stateRequestPromise,
          new Promise((_, rejectPromise) => {
            timeoutId = setTimeout(() => rejectPromise(new Error(`/api/user-state did not complete in ${mode} mode.`)), 15000);
          }),
        ]).finally(() => clearTimeout(timeoutId));

        rows.push({
          cardCount,
          payloadBytes: stateBytes,
          run,
          mode,
          remoteDelayMs,
          readyMs,
          displayedCardCount,
          displayedCountText,
          firstDataRenderedBeforeRemote: readyMs < requestCompletion.completeOffsetMs,
          remoteCompletedAfterReadyMs: Number((requestCompletion.completeOffsetMs - readyMs).toFixed(2)),
          ...client,
          requests: totalRequests - initialRequests,
          userStateRequests: userStateRequests.slice(initialStateRequestCount),
        });

        if (mode === 'cold') {
          // Verify the exact fixture was persisted to the existing idb-keyval cache before testing warm startup.
          const cacheDeadline = performance.now() + 5000;
          let cacheCount = null;
          while (performance.now() < cacheDeadline) {
            cacheCount = await readUserStateCacheCount(page);
            if (cacheCount === cardCount) break;
            await page.waitForTimeout(20);
          }
          assert.equal(cacheCount, cardCount, `Cold response must be persisted in IndexedDB before the warm reload (run ${run}).`);
        }
      }
      await context.close();
    }
  }
  console.log(JSON.stringify({
    profile: 'desktop',
    sizes,
    runs,
    remoteDelayMs,
    serverCatalogWarmup,
    serverCache: 'prewarmed once after the separate first-response measurement',
    authentication: 'mocked fixed authenticated user/session',
    userState: 'mocked GET /api/user-state; deterministic delay applied before the synthetic response',
    network: 'all off-origin browser requests aborted; service workers blocked; request interception disables the browser HTTP cache',
    cache: 'cold context checks IndexedDB fixture absence implicitly; cold response is verified in idb-keyval, then warm reload uses the same browser context',
    primaryMetric: 'time from navigation start to visible binder card-count matching the fixture',
    scopeNote: 'The custom collections overview displays binder summaries, not individual card tiles; the validated card count is the actual visible summary badge.',
    rows,
  }, null, 2));
} finally {
  await browser.close();
}
