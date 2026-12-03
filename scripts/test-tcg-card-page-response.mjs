import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const standaloneServerPath = resolve('.next/standalone/server.js');
const port = Number(process.env.TCG_CARD_SMOKE_PORT ?? 4317);
const upstreamPort = port + 1;
const origin = `http://127.0.0.1:${port}`;
const calls = [];
const runId = randomUUID().slice(0, 8);
const legacyCardId = `legacy-summary-${runId}-1`;
const legacySetId = `legacy-summary-${runId}`;
const legacySummaryName = `Legacy Summary Sentinel ${runId}`;
const persistentCardId = `restart-cache-${runId}`;
let recoveryGetRequests = 0;
let persistentCardShouldFail = false;

const cardFor = (id) => ({
  id,
  localId: id.split('-').at(-1) ?? '1',
  name: 'Smoke Test Card',
  category: 'Pokemon',
  hp: 100,
  set: { id: 'smoke', name: 'Smoke Test Set' },
});

const supportedLocales = ['en', 'fr', 'es', 'de', 'it', 'ja', 'ko', 'zh'];

function htmlTags(html, name) {
  return [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map(([tag]) => tag);
}

function htmlAttribute(tag, name) {
  return new RegExp(`\\b${name}="([^"]*)"`, 'i').exec(tag)?.[1];
}

function assertIndexableCardSEO(html, locale, id, tcgLanguage = 'en') {
  const dataLanguageQuery = tcgLanguage === 'en' ? '' : `?tcgLang=${tcgLanguage}`;
  const expectedCanonical = `https://lunidex.app/${locale}/tcg/cards/${id}${dataLanguageQuery}`;
  const links = htmlTags(html, 'link');
  const canonical = links.find((tag) => htmlAttribute(tag, 'rel') === 'canonical');
  assert.equal(htmlAttribute(canonical ?? '', 'href'), expectedCanonical, 'Card HTML should expose its self-canonical URL');

  const robots = htmlTags(html, 'meta').find((tag) => htmlAttribute(tag, 'name') === 'robots');
  const robotsContent = htmlAttribute(robots ?? '', 'content') ?? '';
  assert.match(robotsContent, /\bindex\b/i, 'Card HTML should allow indexing');
  assert.match(robotsContent, /\bfollow\b/i, 'Card HTML should allow following links');
  assert.doesNotMatch(robotsContent, /\bnoindex\b/i, 'Card HTML must not include noindex');

  const expectedAlternates = new Map([
    ...supportedLocales.map((language) => [
      language,
      `https://lunidex.app/${language}/tcg/cards/${id}${dataLanguageQuery}`,
    ]),
    ['x-default', `https://lunidex.app/en/tcg/cards/${id}${dataLanguageQuery}`],
  ]);
  const alternateTags = links.filter((tag) => htmlAttribute(tag, 'rel') === 'alternate');
  assert.equal(alternateTags.length, 9, 'Card HTML should contain exactly nine hreflang links');
  const actualAlternates = new Map(alternateTags
    .map((tag) => [htmlAttribute(tag, 'hreflang'), htmlAttribute(tag, 'href')]));
  assert.deepEqual(
    [...actualAlternates].sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
    [...expectedAlternates].sort((left, right) => left[0].localeCompare(right[0])),
    'Card HTML should expose eight locale alternates and x-default with the same data language',
  );
}

const upstream = createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://127.0.0.1:${upstreamPort}`);
  const id = decodeURIComponent(url.pathname.split('/').at(-1) ?? '');
  const language = url.pathname.split('/').filter(Boolean).at(-3);
  calls.push(`${request.method} ${language}/${id}`);

  if (id === persistentCardId && url.pathname.includes('/cards/')) {
    if (request.method === 'HEAD') {
      response.writeHead(200, { 'content-type': 'application/json' }).end();
      return;
    }
    if (persistentCardShouldFail) {
      response.writeHead(503).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(cardFor(id)));
    return;
  }
  if (id === legacyCardId && url.pathname.includes('/cards/')) {
    response.writeHead(503).end();
    return;
  }
  if (request.method === 'GET' && url.pathname.includes('/sets/') && id === legacySetId) {
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      id: legacySetId,
      name: 'Legacy Summary Set',
      cards: [{ id: legacyCardId, localId: '1', name: legacySummaryName }],
    }));
    return;
  }
  if (id.startsWith('deferred-missing-')) {
    response.writeHead(request.method === 'HEAD' ? 503 : 404).end();
    return;
  }
  if (id.startsWith('missing-') || (id.startsWith('localized-') && language === 'fr')) {
    response.writeHead(404).end();
    return;
  }
  if (id.startsWith('rate-limit-')) {
    response.writeHead(429).end();
    return;
  }
  if (id.startsWith('unavailable-')) {
    response.writeHead(503).end();
    return;
  }
  if (id.startsWith('recovery-smoke-') && request.method === 'GET' && recoveryGetRequests++ === 0) {
    response.writeHead(503).end();
    return;
  }
  if (request.method === 'HEAD') {
    response.writeHead(200, { 'content-type': 'application/json' }).end();
    return;
  }
  if (id.startsWith('timeout-')) {
    setTimeout(() => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(cardFor(id))), 12_000);
    return;
  }
  if (id === 'swsh5-44') {
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      ...cardFor(id),
      name: 'Electabuzz',
      category: 'Pokémon',
      set: { id: 'swsh5', name: 'Estilos de Combate' },
    }));
    return;
  }
  if (id.startsWith('detail-without-category-')) {
    const detail = cardFor(id);
    delete detail.category;
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(detail));
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(
    id.startsWith('invalid-') ? { id, name: 'Partial response' } : cardFor(id),
  ));
});

const tempDir = await mkdtemp(join(tmpdir(), 'lunidex-tcg-smoke-'));
const preloadPath = join(tempDir, 'tcgdex-preload.cjs');
await writeFile(preloadPath, `
const http = require('node:http');
const https = require('node:https');
const originalRequest = https.request;
https.request = function (...args) {
  const first = args[0];
  const url = first instanceof URL ? first : (typeof first === 'string' ? new URL(first) : null);
  const inputOptions = url
    ? { protocol: url.protocol, hostname: url.hostname, port: url.port || 443, path: url.pathname + url.search }
    : { ...first };
  const extraOptions = url && typeof args[1] === 'object' ? args[1] : {};
  const options = { ...inputOptions, ...extraOptions };
  const callback = args.find((value) => typeof value === 'function');
  if ((options.hostname || options.host) !== 'api.tcgdex.net') return originalRequest.apply(this, args);
  const { host: _host, socketPath: _socketPath, ...rewritten } = options;
  return http.request({
    ...rewritten,
    protocol: 'http:',
    hostname: '127.0.0.1',
    port: process.env.TCGDEX_STUB_PORT,
    agent: undefined,
    servername: undefined,
  }, callback);
};

const originalFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.hostname !== 'api.tcgdex.net') return originalFetch(input, init);
  url.protocol = 'http:';
  url.hostname = '127.0.0.1';
  url.port = process.env.TCGDEX_STUB_PORT;
  return originalFetch(url, init);
};
`);

let serverProcess;
let serverOutput = '';

async function startStandaloneServer() {
  assert.equal(serverProcess, undefined, 'Standalone server should be stopped before it is restarted');
  serverProcess = spawn(process.execPath, [standaloneServerPath], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      HOSTNAME: '127.0.0.1',
      PORT: String(port),
      TCGDEX_STUB_PORT: String(upstreamPort),
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require ${preloadPath}`.trim(),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const activeProcess = serverProcess;
  activeProcess.stdout.on('data', (chunk) => { serverOutput = (serverOutput + chunk.toString()).slice(-8000); });
  activeProcess.stderr.on('data', (chunk) => { serverOutput = (serverOutput + chunk.toString()).slice(-8000); });

  let ready = false;
  const startupDeadline = Date.now() + 30_000;
  while (Date.now() < startupDeadline && activeProcess.exitCode === null) {
    try {
      const response = await fetch(`${origin}/robots.txt`, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
    }
  }
  assert(ready, `Standalone server did not start. Output:\n${serverOutput}`);
}

async function stopStandaloneServer() {
  if (!serverProcess || serverProcess.exitCode !== null) {
    serverProcess = undefined;
    return;
  }
  const activeProcess = serverProcess;
  activeProcess.kill('SIGTERM');
  await new Promise((resolveExit) => {
    const timeout = setTimeout(() => { activeProcess.kill('SIGKILL'); resolveExit(); }, 2_000);
    activeProcess.once('exit', () => { clearTimeout(timeout); resolveExit(); });
  });
  serverProcess = undefined;
}

try {
  await new Promise((resolveListen, rejectListen) => {
    upstream.once('error', rejectListen);
    upstream.listen(upstreamPort, '127.0.0.1', resolveListen);
  });

  await startStandaloneServer();

  const userAgents = [
    ['browser', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36'],
    ['Googlebot', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'],
  ];
  const scenarios = [
    { prefix: 'valid', expectedStatus: 200, hasCard: true },
    { prefix: 'detail-without-category', expectedStatus: 200, hasCard: true },
    { prefix: 'missing', expectedStatus: 404 },
    { prefix: 'deferred-missing', expectedStatus: 404 },
    { prefix: 'rate-limit', expectedStatus: 500, localized: true },
    { prefix: 'unavailable', expectedStatus: 500, localized: true },
    { prefix: 'invalid', expectedStatus: 500, localized: true },
    { prefix: 'timeout', expectedStatus: 500, localized: true },
  ];

  for (const [agentName, userAgent] of userAgents) {
    for (const scenario of scenarios) {
      if (scenario.prefix === 'timeout' && agentName !== 'Googlebot') continue;
      const id = `${scenario.prefix}-${agentName.toLowerCase()}-${runId}`;
      const locale = scenario.localized ? 'fr' : 'en';
      const query = scenario.localized ? '?tcgLang=fr' : '';
      const response = await fetch(`${origin}/${locale}/tcg/cards/${id}${query}`, {
        headers: { accept: 'text/html', 'user-agent': userAgent },
      });
      const body = await response.text();
      assert.equal(
        response.status,
        scenario.expectedStatus,
        `${agentName} ${scenario.prefix} response was ${response.status}; expected ${scenario.expectedStatus}.\n${serverOutput}`,
      );
      if (scenario.hasCard) {
        assert.match(body, /Smoke Test Card/);
        assertIndexableCardSEO(body, locale, id);
      }
      if (scenario.prefix === 'missing') assert.match(body, /noindex/i);
      if (scenario.localized) {
        assert(!calls.some((call) => call.endsWith(`en/${id}`)), `${agentName} ${scenario.prefix} made an unexpected English upstream request`);
        assert.equal(calls.filter((call) => call === `GET fr/${id}`).length, 1, `${agentName} ${scenario.prefix} made more than one card-detail GET`);
      }
      console.log(`${agentName}: ${scenario.prefix} -> ${response.status}`);
    }
  }

  const recoveryId = `recovery-smoke-${runId}`;
  const recoveryUrl = `${origin}/en/tcg/cards/${recoveryId}`;
  const recoveryHeaders = { accept: 'text/html', 'user-agent': userAgents[1][1] };
  const failedRecovery = await fetch(recoveryUrl, { headers: recoveryHeaders });
  assert.equal(failedRecovery.status, 500, 'Transient 503 should fail the first page response with a 5xx');
  assert.equal(calls.filter((call) => call === `GET en/${recoveryId}`).length, 1, 'One page render should make only one detail GET');
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 600));
  const recoveredResponse = await fetch(recoveryUrl, { headers: recoveryHeaders });
  assert.equal(recoveredResponse.status, 200, 'The same card URL should recover after TCGdex returns 200');
  assert.match(await recoveredResponse.text(), /Smoke Test Card/);
  assert.equal(calls.filter((call) => call === `GET en/${recoveryId}`).length, 2);
  console.log('Googlebot: transient 503 then retry of same URL -> 500, 200');

  const localizedId = `localized-fallback-smoke-${runId}`;
  const localizedFallback = await fetch(`${origin}/fr/tcg/cards/${localizedId}?tcgLang=fr`, {
    headers: { accept: 'text/html', 'user-agent': userAgents[1][1] },
  });
  assert.equal(localizedFallback.status, 200);
  const localizedFallbackBody = await localizedFallback.text();
  assert.match(localizedFallbackBody, /Smoke Test Card/);
  assertIndexableCardSEO(localizedFallbackBody, 'fr', localizedId, 'fr');
  assert(calls.includes(`GET en/${localizedId}`), 'Confirmed localized 404 did not use the English detail fallback');
  console.log('Googlebot: localized 404 with English detail -> 200');

  const spanishCard = await fetch(`${origin}/es/tcg/cards/swsh5-44?tcgLang=es`, {
    headers: { accept: 'text/html', 'user-agent': userAgents[1][1] },
  });
  assert.equal(spanishCard.status, 200);
  const spanishCardBody = await spanishCard.text();
  assert.match(spanishCardBody, /Electabuzz/);
  assertIndexableCardSEO(spanishCardBody, 'es', 'swsh5-44', 'es');
  console.log('Googlebot: Spanish swsh5-44 (`Pokémon`) -> 200');

  const cachedSummary = await fetch(`${origin}/api/tcg/cards/${legacyCardId}?tcgLang=en`, {
    headers: { accept: 'application/json' },
  });
  assert.equal(cachedSummary.status, 200);
  const cachedSummaryBody = await cachedSummary.json();
  assert.equal(cachedSummaryBody.card?.name, legacySummaryName, 'Interactive API should retain its set-summary fallback');
  assert(calls.includes(`GET en/${legacySetId}`), 'The generic API should fetch the summary from the stub set endpoint');
  console.log('Interactive API: detail 503 then set summary -> 200');

  const strictPage = await fetch(`${origin}/en/tcg/cards/${legacyCardId}`, {
    headers: { accept: 'text/html', 'user-agent': userAgents[1][1] },
  });
  assert.equal(strictPage.status, 500, 'Public detail page should fail with 5xx instead of using the interactive summary');
  assert.doesNotMatch(await strictPage.text(), new RegExp(legacySummaryName));
  console.log('Googlebot: cached interactive summary is rejected by public page -> 500');

  const persistentPageUrl = `${origin}/en/tcg/cards/${persistentCardId}`;
  const persistentPageHeaders = { accept: 'text/html', 'user-agent': userAgents[1][1] };
  const warmedPage = await fetch(persistentPageUrl, { headers: persistentPageHeaders });
  assert.equal(warmedPage.status, 200);
  assert.match(await warmedPage.text(), /Smoke Test Card/);
  assert.equal(calls.filter((call) => call === `GET en/${persistentCardId}`).length, 1);

  await stopStandaloneServer();
  persistentCardShouldFail = true;
  await startStandaloneServer();
  const restartedPage = await fetch(persistentPageUrl, { headers: persistentPageHeaders });
  assert.equal(restartedPage.status, 200, 'A complete validated card cache should survive a server restart');
  assert.match(await restartedPage.text(), /Smoke Test Card/);
  assert.equal(calls.filter((call) => call === `GET en/${persistentCardId}`).length, 1, 'The restart fallback should not refetch the failed TCGdex card');
  console.log('Googlebot: validated card detail survives standalone restart with TCGdex unavailable -> 200');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await stopStandaloneServer();
  await new Promise((resolveClose) => upstream.close(resolveClose));
  await rm(tempDir, { recursive: true, force: true });
}
