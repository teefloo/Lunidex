import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
const { chromium } = createRequire(process.cwd() + '/package.json')('playwright');
const origin = new URL(process.argv[2]).origin;
assert.match(origin, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
const userId = '00000000-0000-4000-8000-000000000001';
const collectionId = '126e8648-39da-4fc9-88b2-fd194d28cc5a';
const timestamp = '2026-10-19T10:00:00.000Z';
const name = 'Benchmark Binder';
const state = {
  favorites: [25], caughtPokemon: [], tcgOwnedCards: [], tcgLegacyOwnedCards: [],
  tcgCollections: [], tcgCollectionCards: [], tcgActiveCollections: [],
  tcgCollectionModelVersion: 3, tcgBrowseLanguage: 'en', tcgDisplayCurrency: 'EUR',
  tcgWishlistCards: [], tcgCustomCollectionLayouts: [],
  tcgCustomCollections: [{ id: collectionId, name, createdAt: timestamp, updatedAt: timestamp }],
  tcgCustomCollectionCards: Array.from({ length: 100 }, (_, index) => ({
    collectionId, cardId: 'base1-' + (index + 1), language: 'en',
    cardName: 'Fixture Card ' + (index + 1), addedAt: timestamp,
  })),
};
const sets = [{ id:'base1',name:'Base Set',cardCount:{total:102,official:102},releaseDate:'1999-01-09',serie:{id:'base',name:'Base'} }];
const browser = await chromium.launch();
const rows = [];
try {
  for (let run = 1; run <= 5; run++) {
    const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' });
    await context.addInitScript(() => {
      window.benchmarkLcp = 0;
      new PerformanceObserver(list => { window.benchmarkLcp = list.getEntries().at(-1)?.startTime ?? 0; })
        .observe({ type: 'largest-contentful-paint', buffered: true });
    });
    let requests = 0, syncRequests = 0;
    await context.route('**/*', async route => {
      requests++;
      const url = new URL(route.request().url());
      if (url.origin !== origin || url.pathname === '/_next/image') return route.abort();
      if (url.pathname === '/api/auth/get-session') {
        return route.fulfill({ json:{ user: { id:userId,email:'trainer@example.test',name:'Benchmark Trainer',createdAt:timestamp },session:{ id:'synthetic-session',token:'synthetic-token',expiresAt:'2027-10-19T10:00:00.000Z' } } });
      }
      if (url.pathname === '/api/user-state') {
        syncRequests++;
        assert.equal(route.request().method(), 'GET');
        return route.fulfill({ json:{ accountId:userId,data:state,updatedAt:timestamp } });
      }
      if (url.pathname === '/api/tcg/sets') return route.fulfill({ json:{ sets } });
      if (url.pathname === '/api/tcg/collection/set-cards') return route.fulfill({ json:{ cards:[] } });
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    for (const mode of ['cold', 'warm']) {
      const initialRequests = requests, initialSyncRequests = syncRequests;
      const start = performance.now();
      const response = await page.goto(origin + '/en/tcg/collection?view=custom', { waitUntil: 'domcontentloaded' });
      assert.equal(response.status(), 200);
      const reject = page.getByRole('button', { name:'Reject all',exact:true });
      if (await reject.isVisible()) await reject.click();
      const target = page.getByText(name,{exact:true}).first();
      if (!await target.isVisible()) await page.getByRole('button',{name:'Custom',exact:true}).click();
      await target.waitFor();
      const readyMs = performance.now() - start;
      const client = await page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0];
        return { ttfbMs: nav.responseStart - nav.requestStart, lcpMs: window.benchmarkLcp, htmlBytes:nav.decodedBodySize };
      });
      const { metrics } = await cdp.send('Performance.getMetrics');
      const metric = key => metrics.find(m=>m.name===key)?.value;
      rows.push({run,mode,readyMs,...client,requests:requests-initialRequests,syncRequests:syncRequests-initialSyncRequests,taskMs:1000*metric('TaskDuration'),heapBytes:metric('JSHeapUsedSize')});
    }
    await context.close();
  }
  console.log(JSON.stringify({profile:'desktop',fixtureCards:100, serviceWorkers:'blocked', httpCache:'disabled by request interception', rows},null,2));
} finally { await browser.close(); }
