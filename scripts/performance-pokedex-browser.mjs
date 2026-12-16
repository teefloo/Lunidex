/**
 * Local-only browser benchmark for Pokédex search and URL state.
 *
 * Run against a local production server with:
 *   node scripts/performance-pokedex-browser.mjs --base http://127.0.0.1:3160
 *
 * PokéAPI GraphQL is replaced with deterministic fixtures. Every other
 * off-origin request is blocked so the benchmark never calls production APIs.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const { chromium } = require('@playwright/test');
const { values } = parseArgs({ options: {
  base: { type: 'string' },
  runs: { type: 'string', default: '3' },
} });

if (!values.base) throw new Error('--base is required');
const runs = Number(values.runs);
if (!Number.isInteger(runs) || runs < 1) throw new Error('--runs must be a positive integer');

const baseUrl = new URL(values.base);
if (baseUrl.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(baseUrl.hostname)) {
  throw new Error('--base must point to a local HTTP server on loopback');
}
const origin = baseUrl.origin;
const pokedexPath = '/fr/pokedex';
const pokedexUrl = `${origin}${pokedexPath}`;
const languages = ['en', 'fr', 'es', 'de', 'it', 'ja', 'ko', 'zh-Hans'];
const pokemon = Array.from({ length: 1025 }, (_, index) => {
  const id = index + 1;
  return {
    id,
    name: `perf-fixture-${id}`,
    height: id % 120,
    weight: id * 4,
    pokemon_v2_pokemontypes: [{ pokemon_v2_type: { name: 'grass' } }],
    pokemon_v2_pokemonspecy: {
      generation_id: 1,
      pokemon_v2_pokemonspeciesnames: languages.map((language) => ({
        name: language === 'ja'
          ? `フシギ${id}`
          : language === 'fr'
            ? `Pokémon témoin ${id}`
            : `Fixture ${id}`,
        pokemon_v2_language: { name: language },
      })),
    },
  };
});

const searches = [
  ['pokemon temoin 637', 637],
  ['フシギ204', 204],
  ['#810', 810],
  ['perf-fixture-417', 417],
  ['pokemon temoin 990', 990],
  ['フシギ782', 782],
  ['#603', 603],
  ['perf-fixture-341', 341],
];

const browser = await chromium.launch({
  timeout: 15_000,
  ...(process.env.LUNIDEX_CHROMIUM_PATH
    ? { executablePath: process.env.LUNIDEX_CHROMIUM_PATH }
    : {}),
});

try {
  const results = [];

  for (let run = 1; run <= runs; run += 1) {
    const context = await browser.newContext({ serviceWorkers: 'block', locale: 'fr-FR' });
    const page = await context.newPage();
    const pageErrors = [];
    const fixtureBatches = [];
    const flightResponses = [];
    const pendingFlightBodies = [];

    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('response', (response) => {
      const url = new URL(response.url());
      if (url.pathname !== pokedexPath || !url.searchParams.has('_rsc')) return;

      const filterParams = [
        'types', 'gen', 'sort', 'view', 'fav', 'legendary', 'mythical',
        'eggs', 'colors', 'shapes', 'bst', 'atk', 'def', 'spd', 'hp', 'height', 'weight',
      ];
      const classification = filterParams.some((parameter) => url.searchParams.has(parameter))
        ? 'filter'
        : url.searchParams.has('q')
          ? 'query'
          : 'other';
      const entry = {
        classification,
        query: url.searchParams.get('q'),
        types: url.searchParams.get('types'),
        status: response.status(),
        decodedBytes: 0,
      };
      flightResponses.push(entry);
      pendingFlightBodies.push(response.body().then((body) => {
        entry.decodedBytes = body.byteLength;
      }).catch(() => undefined));
    });

    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        if (url.pathname === '/_next/image') return route.abort();
        return route.continue();
      }

      if (url.origin === 'https://graphql.pokeapi.co' && route.request().method() === 'POST') {
        const { query, variables } = route.request().postDataJSON();
        const { offset = 0, limit = 80 } = variables ?? {};
        if (query.includes('GetAllPokemonSummary')) fixtureBatches.push(offset);
        return route.fulfill({
          json: { data: { pokemon_v2_pokemon: pokemon.slice(offset, offset + limit) } },
          headers: { 'Access-Control-Allow-Origin': origin },
        });
      }

      return route.abort();
    });

    const initialResponse = await page.goto(pokedexUrl, { waitUntil: 'domcontentloaded' });
    assert.equal(initialResponse?.status(), 200, 'Pokédex HTML should load successfully');
    assert.equal(new URL(page.url()).pathname, pokedexPath, 'locale-prefixed route should be retained');

    const rejectCookies = page.getByRole('button', { name: 'Tout refuser', exact: true });
    if (await rejectCookies.isVisible()) await rejectCookies.click();

    const input = page.locator('#pokemon-search');
    await input.waitFor();

    const searchResults = [];
    const searchFlightStart = flightResponses.length;
    for (const [query, id] of searches) {
      const started = performance.now();
      await input.fill(query);
      await page.waitForFunction(
        (number) => Boolean(document.querySelector(
          `.pokedex-redesign-main a[href*="/pokemon/perf-fixture-${number}?"]`,
        )),
        id,
        { timeout: 10_000 },
      );
      const resultMs = performance.now() - started;
      await page.waitForFunction(
        (expectedQuery) => new URL(location.href).searchParams.get('q') === expectedQuery,
        query,
        { timeout: 10_000 },
      );
      assert.equal(new URL(page.url()).pathname, pokedexPath, 'search should update only the query string');
      searchResults.push({ query, id, resultMs, urlMs: performance.now() - started });
    }
    const searchFlightEnd = flightResponses.length;

    const finalQuery = searches.at(-1)?.[0];
    assert.ok(finalQuery);

    await page.locator('.pokedex-filter-trigger').click();
    const filterSheet = page.locator('.pokedex-filter-sheet');
    const kantoFilter = filterSheet.locator('button[aria-pressed]').filter({ hasText: 'Kanto' }).first();
    const johtoFilter = filterSheet.locator('button[aria-pressed]').filter({ hasText: 'Johto' }).first();
    await kantoFilter.waitFor();

    const filterResponseStart = flightResponses.length;
    await kantoFilter.click();
    await page.waitForFunction(
      (query) => {
        const url = new URL(location.href);
        return url.pathname === '/fr/pokedex'
          && url.searchParams.get('q') === query
          && url.searchParams.get('gen') === '1';
      },
      finalQuery,
      { timeout: 10_000 },
    );
    await page.waitForFunction(
      () => [...document.querySelectorAll('.pokedex-filter-sheet button[aria-pressed]')]
        .some((button) => button.textContent?.includes('Kanto') && button.getAttribute('aria-pressed') === 'true'),
    );

    await johtoFilter.click();
    await page.waitForFunction(
      (query) => new URL(location.href).searchParams.get('gen') === '2'
        && new URL(location.href).searchParams.get('q') === query,
      finalQuery,
      { timeout: 10_000 },
    );
    await page.waitForFunction(
      () => [...document.querySelectorAll('.pokedex-filter-sheet button[aria-pressed]')]
        .some((button) => button.textContent?.includes('Johto') && button.getAttribute('aria-pressed') === 'true'),
    );

    await page.evaluate(() => window.history.back());
    await page.waitForFunction(
      (query) => new URL(location.href).searchParams.get('gen') === '1'
        && new URL(location.href).searchParams.get('q') === query,
      finalQuery,
      { timeout: 10_000 },
    );
    await page.waitForFunction(
      () => [...document.querySelectorAll('.pokedex-filter-sheet button[aria-pressed]')]
        .some((button) => button.textContent?.includes('Kanto') && button.getAttribute('aria-pressed') === 'true')
        && [...document.querySelectorAll('.pokedex-filter-sheet button[aria-pressed]')]
          .some((button) => button.textContent?.includes('Johto') && button.getAttribute('aria-pressed') === 'false'),
    );

    await page.evaluate(() => window.history.forward());
    await page.waitForFunction(
      (query) => new URL(location.href).searchParams.get('gen') === '2'
        && new URL(location.href).searchParams.get('q') === query,
      finalQuery,
      { timeout: 10_000 },
    );
    await page.waitForFunction(
      () => [...document.querySelectorAll('.pokedex-filter-sheet button[aria-pressed]')]
        .some((button) => button.textContent?.includes('Johto') && button.getAttribute('aria-pressed') === 'true'),
    );
    assert.equal(new URL(page.url()).pathname, pokedexPath, 'Back and Forward should retain the locale path');

    await johtoFilter.click();
    await page.waitForFunction(
      (query) => !new URL(location.href).searchParams.has('gen')
        && new URL(location.href).searchParams.get('q') === query,
      finalQuery,
      { timeout: 10_000 },
    );
    await page.keyboard.press('Escape');
    await filterSheet.waitFor({ state: 'hidden' });

    const staleSearchStarted = performance.now();
    const staleSearchResponseStart = flightResponses.length;
    await input.fill('stale pending search');
    await page.waitForTimeout(80);
    await input.fill('perf-fixture-417');
    await page.waitForFunction(
      () => Boolean(document.querySelector('.pokedex-redesign-main a[href*="/pokemon/perf-fixture-417?"]')),
      null,
      { timeout: 10_000 },
    );
    await page.waitForFunction(
      () => new URL(location.href).searchParams.get('q') === 'perf-fixture-417',
      null,
      { timeout: 10_000 },
    );
    await page.waitForTimeout(700);
    const currentQuery = new URL(page.url()).searchParams.get('q');
    assert.equal(currentQuery, 'perf-fixture-417', 'the pending stale search must not replace the latest query');
    assert.equal(new URL(page.url()).pathname, pokedexPath, 'search updates should retain the browser path');

    await Promise.all(pendingFlightBodies);
    assert.deepEqual(
      fixtureBatches.filter((offset) => offset < 1025).sort((left, right) => left - right),
      [0, 200, 400, 600, 800, 1000],
      'the benchmark should load all six deterministic fixture batches',
    );
    assert.deepEqual(pageErrors, [], 'the page should have no uncaught browser errors');

    const queryResponses = flightResponses.filter((entry) => entry.classification === 'query');
    const searchLoopResponses = flightResponses
      .slice(searchFlightStart, searchFlightEnd)
      .filter((entry) => entry.classification === 'query');
    const filterResponses = flightResponses
      .slice(filterResponseStart)
      .filter((entry) => entry.classification === 'filter');
    const staleSearchResponses = flightResponses.slice(staleSearchResponseStart);
    results.push({
      run,
      searchResults,
      staleSearchMs: performance.now() - staleSearchStarted,
      browserPath: new URL(page.url()).pathname,
      history: 'filter Back and Forward restored the URL and pressed states',
      searchLoopRscRequests: searchLoopResponses.length,
      searchLoopDecodedFlightBytes: searchLoopResponses.reduce((total, entry) => total + entry.decodedBytes, 0),
      queryRscRequests: queryResponses.length,
      queryDecodedFlightBytes: queryResponses.reduce((total, entry) => total + entry.decodedBytes, 0),
      filterRscRequests: filterResponses.length,
      filterDecodedFlightBytes: filterResponses.reduce((total, entry) => total + entry.decodedBytes, 0),
      otherRscRequests: flightResponses.filter((entry) => entry.classification === 'other').length,
      staleSearchRscRequests: staleSearchResponses.filter((entry) => entry.query === 'stale pending search').length,
      latestSearchRscRequests: staleSearchResponses.filter((entry) => entry.query === 'perf-fixture-417').length,
      rscResponses: flightResponses,
      fixtureBatchCount: fixtureBatches.length,
    });

    await context.close();
  }

  console.log(JSON.stringify({
    browser: browser.version(),
    base: origin,
    route: pokedexPath,
    runs,
    fixture: 'local deterministic PokéAPI data; all other external requests blocked',
    results,
    summary: {
      searchLoopRscRequests: results.reduce((total, result) => total + result.searchLoopRscRequests, 0),
      searchLoopDecodedFlightBytes: results.reduce((total, result) => total + result.searchLoopDecodedFlightBytes, 0),
      queryRscRequests: results.reduce((total, result) => total + result.queryRscRequests, 0),
      queryDecodedFlightBytes: results.reduce((total, result) => total + result.queryDecodedFlightBytes, 0),
      filterRscRequests: results.reduce((total, result) => total + result.filterRscRequests, 0),
      filterDecodedFlightBytes: results.reduce((total, result) => total + result.filterDecodedFlightBytes, 0),
    },
  }, null, 2));
} finally {
  await browser.close();
}
