import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { Pool } from 'pg';

const root = process.cwd();
const standaloneServerPath = resolve('.next/standalone/server.js');
const staleHours = 7 * 60 * 60 * 1000;
const staleDays = 31 * 24 * 60 * 60 * 1000;
const cardIds = Array.from({ length: 12_001 }, (_, index) => `smoke-${index}-${'x'.repeat(90)}`);

let temporaryRoot;
let serverProcess;
let serverOutput = '';
let tcgMode = 'ok';
const requestCounts = { tcg: 0 };

function sitemapXml(id, loc) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${loc}</loc></url></urlset>`;
}

async function seedSnapshot(directory, id, xml, generatedAt) {
  const record = {
    formatVersion: 2,
    id,
    generatedAt,
    sha256: createHash('sha256').update(xml, 'utf8').digest('hex'),
    xml,
  };
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, `sitemap-${id}.json.gz`), gzipSync(Buffer.from(JSON.stringify(record))));
}

async function rewriteSnapshotDate(directory, id, generatedAt) {
  const file = join(directory, `sitemap-${id}.json.gz`);
  const record = JSON.parse(gunzipSync(await readFile(file)).toString('utf8'));
  record.generatedAt = generatedAt;
  await writeFile(file, gzipSync(Buffer.from(JSON.stringify(record))));
}

async function startUpstreamStub() {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/v2/en/cards') {
      requestCounts.tcg += 1;
      if (tcgMode === 'down') {
        response.writeHead(503, { 'Content-Type': 'text/plain' });
        response.end('local TCGdex outage fixture');
        return;
      }
      const page = Number(url.searchParams.get('pagination:page') ?? '1');
      const cards = page === 1 ? cardIds.map((id) => ({ id })) : [];
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(cards));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  server.listen(0, '127.0.0.1');
  await new Promise((resolveListen) => server.once('listening', resolveListen));
  return { server, port: server.address().port };
}

async function createStandaloneRuntime(snapshotDirectory, upstreamPort, databaseUrl) {
  const runtimeRoot = await mkdtemp(join(temporaryRoot, 'runtime-'));
  const runtimeNext = join(runtimeRoot, '.next');
  const builtNext = join(root, '.next');
  await mkdir(runtimeNext, { recursive: true });
  for (const entry of await readdir(builtNext, { withFileTypes: true })) {
    if (entry.name === 'cache') continue;
    await symlink(join(builtNext, entry.name), join(runtimeNext, entry.name), entry.isDirectory() ? 'dir' : 'file');
  }
  await mkdir(join(runtimeNext, 'cache'), { recursive: true });
  await copyFile(standaloneServerPath, join(runtimeRoot, 'server.js'));
  await symlink(join(root, '.next', 'standalone', 'node_modules'), join(runtimeRoot, 'node_modules'), 'dir');
  await symlink(join(root, 'public'), join(runtimeRoot, 'public'), 'dir');

  const preloadPath = join(runtimeRoot, 'upstream-preload.cjs');
  await writeFile(preloadPath, `
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const port = process.env.LUNIDEX_SITEMAP_UPSTREAM_PORT;
  if (url.hostname === 'api.tcgdex.net') {
    return originalFetch(new URL(url.pathname + url.search, 'http://127.0.0.1:' + port), init);
  }
  return originalFetch(input, init);
};
`);

  return { runtimeRoot, preloadPath, snapshotDirectory, upstreamPort, databaseUrl };
}

async function waitForServer(port) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (serverProcess?.exitCode !== null && serverProcess?.exitCode !== undefined) break;
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/healthz`, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) return;
    } catch {}
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 200));
  }
  throw new Error(`Standalone sitemap server did not start.\n${serverOutput}`);
}

async function startStandalone(runtime, port) {
  assert.equal(serverProcess, undefined, 'Standalone server should be stopped before restart');
  serverOutput = '';
  const nodeOptions = `${process.env.NODE_OPTIONS ?? ''} --require=${runtime.preloadPath}`.trim();
  serverProcess = spawn(process.execPath, [join(runtime.runtimeRoot, 'server.js')], {
    cwd: runtime.runtimeRoot,
    env: {
      ...process.env,
      PORT: String(port),
      HOSTNAME: '127.0.0.1',
      NODE_OPTIONS: nodeOptions,
      DATABASE_URL: runtime.databaseUrl,
      LUNIDEX_SITEMAP_CACHE_DIR: runtime.snapshotDirectory,
      LUNIDEX_SITEMAP_UPSTREAM_PORT: String(runtime.upstreamPort),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const activeProcess = serverProcess;
  activeProcess.stdout.on('data', (chunk) => { serverOutput = (serverOutput + chunk.toString()).slice(-12_000); });
  activeProcess.stderr.on('data', (chunk) => { serverOutput = (serverOutput + chunk.toString()).slice(-12_000); });
  await waitForServer(port);
}

async function stopStandalone() {
  if (!serverProcess) return;
  const activeProcess = serverProcess;
  activeProcess.kill('SIGTERM');
  await new Promise((resolveExit) => {
    const timeout = setTimeout(() => { activeProcess.kill('SIGKILL'); resolveExit(); }, 3_000);
    activeProcess.once('exit', () => { clearTimeout(timeout); resolveExit(); });
  });
  serverProcess = undefined;
}

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await new Promise((resolveListen) => server.once('listening', resolveListen));
  const port = server.address().port;
  await new Promise((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()));
  return port;
}

function validateTestDatabaseUrl(value) {
  assert.equal(typeof value, 'string', 'CI must provide a local PostgreSQL sitemap test URL.');
  const parsed = new URL(value);
  assert(['postgres:', 'postgresql:'].includes(parsed.protocol), 'Sitemap smoke database must use PostgreSQL.');
  assert(['127.0.0.1', 'localhost'].includes(parsed.hostname), 'Sitemap smoke database must be local.');
  assert.equal(parsed.username, 'lunidex_smoke', 'Sitemap smoke database must use its isolated test role.');
  assert.equal(parsed.password, '', 'Sitemap smoke database must not require a credential.');
  assert.equal(parsed.pathname, '/lunidex_sitemap_smoke', 'Sitemap smoke database must use its dedicated test database.');
  return value;
}

async function waitForPostgres(pool) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    let result;
    try {
      result = await pool.query('select current_setting(\'server_version_num\') as version_num');
    } catch {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
      continue;
    }
    assert.match(String(result.rows[0]?.version_num), /^17\d+$/, 'Sitemap smoke requires PostgreSQL 17.');
    return;
  }
  throw new Error('The ephemeral PostgreSQL 17 sitemap service did not become ready.');
}

async function unavailableLocalDatabaseUrl(databaseUrl) {
  const unavailableUrl = new URL(databaseUrl);
  unavailableUrl.port = String(await freePort());
  return unavailableUrl.toString();
}

async function ageNextSourceCache(runtimeRoot, generatedAt) {
  const directory = join(runtimeRoot, '.next', 'cache', 'fetch-cache');
  let modified = 0;
  const staleMtime = new Date(Date.now() - staleDays);
  async function visit(path) {
    let entries;
    try { entries = await readdir(path, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const childPath = join(path, entry.name);
      if (entry.isDirectory()) {
        await visit(childPath);
        continue;
      }
      let contents;
      try { contents = await readFile(childPath, 'utf8'); } catch { continue; }
      if (!contents.includes('sourceFetchedAt')) continue;
      const rewritten = contents.replace(/(sourceFetchedAt.{0,12}?)(\d{4}-\d{2}-\d{2}T[^"\\]+Z)/g, `$1${generatedAt}`);
      if (rewritten === contents) continue;
      await writeFile(childPath, rewritten);
      await utimes(childPath, staleMtime, staleMtime);
      modified += 1;
    }
  }
  await visit(directory);
  assert(modified > 0, 'Expected a persisted Next data-cache entry containing sourceFetchedAt');
  return modified;
}

async function main() {
  assert(await readFile(standaloneServerPath), 'Production standalone build is required before sitemap smoke.');
  const databaseUrl = validateTestDatabaseUrl(process.env.LUNIDEX_SITEMAP_TEST_DATABASE_URL);
  const databasePool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 1_000 });
  try {
    await waitForPostgres(databasePool);
  } catch (error) {
    await databasePool.end();
    throw error;
  }
  await databasePool.query('drop table if exists public.tcg_sealed_products');
  await databasePool.query(`
    create table public.tcg_sealed_products (
      cardmarket_product_id integer primary key,
      active boolean not null,
      category_id integer not null
    )
  `);
  temporaryRoot = await mkdtemp(join(tmpdir(), 'lunidex-sitemap-standalone-'));
  const snapshotDirectory = join(temporaryRoot, 'persistent-snapshots');
  const sealedXml = sitemapXml('sealed-products', 'https://lunidex.app/en/tcg/sealed/market/123');
  await seedSnapshot(snapshotDirectory, 'sealed-products', sealedXml, new Date(Date.now() - staleHours).toISOString());
  const upstream = await startUpstreamStub();
  const runtimeOne = await createStandaloneRuntime(snapshotDirectory, upstream.port, databaseUrl);
  const portOne = await freePort();

  try {
    tcgMode = 'ok';
    await startStandalone(runtimeOne, portOne);

    const indexResponse = await fetch(`http://127.0.0.1:${portOne}/sitemap.xml`);
    const indexXml = await indexResponse.text();
    assert.equal(indexResponse.status, 200);
    assert.equal(indexResponse.headers.get('x-lunidex-sitemap'), 'generated');
    assert.equal([...indexXml.matchAll(/<sitemap>/g)].length, 88, 'A confirmed empty sealed catalogue should publish 88 children.');
    console.log('Standalone: fresh PostgreSQL empty state generated an 88-child sitemap index -> 200.');

    const sealedResponse = await fetch(`http://127.0.0.1:${portOne}/sitemaps/sealed-products.xml`);
    assert.equal(sealedResponse.status, 404, 'A confirmed empty PostgreSQL catalogue must not resurrect the old fragment.');
    assert.equal(sealedResponse.headers.get('x-lunidex-sitemap'), 'empty');
    console.log('Standalone: confirmed empty sealed catalogue purged the previous fragment -> 404.');

    const staticResponse = await fetch(`http://127.0.0.1:${portOne}/sitemaps/static.xml`);
    const staticXml = await staticResponse.text();
    assert.equal(staticResponse.status, 200);
    assert.equal(staticResponse.headers.get('x-lunidex-sitemap'), 'generated');
    assert.match(staticXml, /<urlset\b/);
    assert.match(staticXml, /<loc>/);

    const guideGenerated = await fetch(`http://127.0.0.1:${portOne}/sitemaps/guides.xml`);
    const guideXml = await guideGenerated.text();
    assert.equal(guideGenerated.status, 200);
    assert.equal(guideGenerated.headers.get('x-lunidex-sitemap'), 'generated');
    const guideHit = await fetch(`http://127.0.0.1:${portOne}/sitemaps/guides.xml`);
    assert.equal(guideHit.status, 200);
    assert.equal(guideHit.headers.get('x-lunidex-sitemap'), 'hit');
    assert.equal(await guideHit.text(), guideXml);
    await rewriteSnapshotDate(snapshotDirectory, 'guides', new Date(Date.now() - staleHours).toISOString());
    const guideRefresh = await fetch(`http://127.0.0.1:${portOne}/sitemaps/guides.xml`);
    assert.equal(guideRefresh.status, 200);
    assert.equal(guideRefresh.headers.get('x-lunidex-sitemap'), 'generated');
    console.log('Standalone: fresh guides snapshot hit and 7-hour stale guides source regenerated successfully.');

    const cardResponse = await fetch(`http://127.0.0.1:${portOne}/sitemaps/tcg-cards.xml`);
    const cardXml = await cardResponse.text();
    assert.equal(cardResponse.status, 200, `${serverOutput}`);
    assert.equal(cardResponse.headers.get('x-lunidex-sitemap'), 'generated');
    assert(Buffer.byteLength(cardXml) > 2 * 1024 * 1024, `TCG sitemap fixture was only ${Buffer.byteLength(cardXml)} bytes.`);
    const cardTwoResponse = await fetch(`http://127.0.0.1:${portOne}/sitemaps/tcg-cards-2.xml`);
    const cardTwoXml = await cardTwoResponse.text();
    assert.equal(cardTwoResponse.status, 200);
    assert.equal(cardTwoResponse.headers.get('x-lunidex-sitemap'), 'generated');
    const cardsAtFirstStart = requestCounts.tcg;
    console.log(`Standalone: generated a ${Buffer.byteLength(cardXml)}-byte TCG fragment and persisted it outside Next's 2 MiB data-cache limit.`);

    // Make the empty-catalogue purge fail at the filesystem boundary. The Next
    // source cache still records the successful empty PostgreSQL result across restart.
    await seedSnapshot(snapshotDirectory, 'sealed-products', sealedXml, new Date(Date.now() - staleHours).toISOString());
    await chmod(snapshotDirectory, 0o500);
    const sealedReadOnlyResponse = await fetch(`http://127.0.0.1:${portOne}/sitemaps/sealed-products.xml`);
    assert.equal(sealedReadOnlyResponse.status, 404);
    await stopStandalone();

    runtimeOne.databaseUrl = await unavailableLocalDatabaseUrl(databaseUrl);
    await startStandalone(runtimeOne, portOne);
    const sealedAfterRestart = await fetch(`http://127.0.0.1:${portOne}/sitemaps/sealed-products.xml`);
    assert.equal(sealedAfterRestart.status, 404, 'A persisted empty source must keep old XML blocked after restart during PostgreSQL outage.');
    console.log('Standalone: read-only volume purge failure stayed fail-closed after restart with PostgreSQL unavailable -> 404.');
    await chmod(snapshotDirectory, 0o700);

    await ageNextSourceCache(runtimeOne.runtimeRoot, new Date(Date.now() - staleDays).toISOString());
    await rewriteSnapshotDate(snapshotDirectory, 'index', new Date(Date.now() - staleDays).toISOString());
    await stopStandalone();
    await startStandalone(runtimeOne, portOne);
    const staleIndexResponse = await fetch(`http://127.0.0.1:${portOne}/sitemap.xml`);
    assert.equal(staleIndexResponse.status, 503, 'A stale Next source value must not refresh a 31-day-old sitemap snapshot.');
    assert.equal(staleIndexResponse.headers.get('cache-control'), 'no-store');
    console.log('Standalone: Next SWR source cache older than 30 days did not renew the XML snapshot -> 503.');
    await stopStandalone();

    const runtimeTwo = await createStandaloneRuntime(snapshotDirectory, upstream.port, databaseUrl);
    const portTwo = await freePort();
    tcgMode = 'down';
    await startStandalone(runtimeTwo, portTwo);

    const cardRestartHit = await fetch(`http://127.0.0.1:${portTwo}/sitemaps/tcg-cards.xml`);
    assert.equal(cardRestartHit.status, 200);
    assert.equal(cardRestartHit.headers.get('x-lunidex-sitemap'), 'hit');
    assert.equal(await cardRestartHit.text(), cardXml);
    assert.equal(requestCounts.tcg, cardsAtFirstStart, 'A fresh LKG snapshot should survive restart without a TCGdex request.');
    await rewriteSnapshotDate(snapshotDirectory, 'tcg-cards', new Date(Date.now() - staleHours).toISOString());

    const cardFallback = await fetch(`http://127.0.0.1:${portTwo}/sitemaps/tcg-cards.xml`);
    const cardRestartXml = await cardFallback.text();
    assert.equal(cardFallback.status, 200);
    assert.equal(cardFallback.headers.get('x-lunidex-sitemap'), 'fallback');
    assert.equal(cardFallback.headers.get('cache-control'), 'no-store');
    assert.equal(cardRestartXml, cardXml);
    assert(requestCounts.tcg > cardsAtFirstStart, 'The stale source path should attempt local TCGdex before using the LKG snapshot.');
    const staticDuringTcgFailure = await fetch(`http://127.0.0.1:${portTwo}/sitemaps/static.xml`);
    assert.equal(staticDuringTcgFailure.status, 200);
    assert.equal(staticDuringTcgFailure.headers.get('x-lunidex-sitemap'), 'hit');
    const siblingCardHit = await fetch(`http://127.0.0.1:${portTwo}/sitemaps/tcg-cards-2.xml`);
    assert.equal(siblingCardHit.status, 200);
    assert.equal(siblingCardHit.headers.get('x-lunidex-sitemap'), 'hit');
    assert.equal(await siblingCardHit.text(), cardTwoXml);
    console.log('Standalone: fragment 2 remained a fresh hit while fragment 1 used outage fallback.');
    console.log('Standalone: TCGdex local outage served the same complete disk snapshot after restart -> 200 no-store.');

    await rewriteSnapshotDate(snapshotDirectory, 'tcg-cards', new Date(Date.now() - staleDays).toISOString());
    const expiredCardResponse = await fetch(`http://127.0.0.1:${portTwo}/sitemaps/tcg-cards.xml`);
    assert.equal(expiredCardResponse.status, 503, 'A snapshot older than 30 days must be unavailable.');
    assert.equal(expiredCardResponse.headers.get('cache-control'), 'no-store');
    console.log('Standalone: the same fragment older than 30 days returned 503/no-store.');

    tcgMode = 'ok';
    await stopStandalone();
    await startStandalone(runtimeTwo, portTwo);
    const recoveredCard = await fetch(`http://127.0.0.1:${portTwo}/sitemaps/tcg-cards.xml`);
    assert.equal(recoveredCard.status, 200, `${serverOutput}`);
    assert.equal(recoveredCard.headers.get('x-lunidex-sitemap'), 'generated');
    console.log('Standalone: TCGdex recovery replaced the expired snapshot with a freshly validated generation.');

    await chmod(snapshotDirectory, 0o500);
    const guideResponse = await fetch(`http://127.0.0.1:${portTwo}/sitemaps/guides-fr.xml`);
    assert.equal(guideResponse.status, 200);
    assert.equal(guideResponse.headers.get('x-lunidex-sitemap'), 'generated-uncached');
    assert.equal(guideResponse.headers.get('cache-control'), 'no-store');
    console.log('Standalone: a read-only cache volume served a complete live document without pretending it was persisted.');
    await chmod(snapshotDirectory, 0o700);
  } finally {
    await stopStandalone();
    upstream.server.close();
    await chmod(snapshotDirectory, 0o700).catch(() => {});
    await rm(temporaryRoot, { recursive: true, force: true });
    await databasePool.query('drop table if exists public.tcg_sealed_products').catch(() => {});
    await databasePool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
