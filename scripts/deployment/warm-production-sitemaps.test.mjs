import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';

import { runSitemapWarmup } from './warm-production-sitemaps.mjs';

const sitemapXml = (root, locations) => `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locations.map((location) => `<${root === 'sitemapindex' ? 'sitemap' : 'url'}><loc>${location}</loc></${root === 'sitemapindex' ? 'sitemap' : 'url'}>`).join('')}</${root}>`;
const childUrls = Array.from({ length: 88 }, (_, index) => `https://lunidex.app/sitemaps/static-${index}.xml`);
const childXml = sitemapXml('urlset', ['https://lunidex.app/en/about']);

test('prewarms the exact linked 88 children sequentially and validates complete XML', async () => {
  let activeRequests = 0;
  let maxActiveRequests = 0;
  const requests = [];
  const fetchImpl = async (input) => {
    activeRequests += 1;
    maxActiveRequests = Math.max(maxActiveRequests, activeRequests);
    const url = new URL(input);
    requests.push(url.pathname);
    await new Promise((resolve) => setTimeout(resolve, 1));
    activeRequests -= 1;
    if (url.pathname === '/sitemap.xml') {
      return new Response(sitemapXml('sitemapindex', childUrls), {
        headers: { 'Content-Type': 'application/xml', 'X-Lunidex-Sitemap': 'generated' },
      });
    }
    return new Response(childXml, {
      headers: { 'Content-Type': 'application/xml', 'X-Lunidex-Sitemap': 'hit' },
    });
  };

  const progress = [];
  const result = await runSitemapWarmup({
    origin: 'http://localhost:3000',
    runId: 'test-run',
    fetchImpl,
    onProgress: (message) => progress.push(message),
  });

  assert.equal(result.childCount, 88);
  assert.equal(result.totalUrls, 88);
  assert.equal(result.childIds.length, 88);
  assert.equal(maxActiveRequests, 1);
  assert.equal(requests.length, 89);
  assert.equal(requests[0], '/sitemap.xml');
  assert.equal(progress.length, 89);
});

test('accepts 96 children only when all eight sealed product fragments are linked', async () => {
  const urls = [...childUrls.slice(0, 88), ...Array.from({ length: 8 }, (_, index) => (
    `https://lunidex.app/sitemaps/sealed-products${index === 0 ? '' : `-${['fr', 'es', 'de', 'it', 'ja', 'ko', 'zh'][index - 1]}`}.xml`
  ))];
  let childCount = 0;
  const result = await runSitemapWarmup({
    origin: 'http://localhost:3000',
    fetchImpl: async (input) => {
      const { pathname } = new URL(input);
      if (pathname === '/sitemap.xml') {
        return new Response(sitemapXml('sitemapindex', urls), {
          headers: { 'Content-Type': 'application/xml', 'X-Lunidex-Sitemap': 'hit' },
        });
      }
      childCount += 1;
      return new Response(childXml, {
        headers: { 'Content-Type': 'application/xml', 'X-Lunidex-Sitemap': 'fallback' },
      });
    },
    onProgress: () => {},
  });

  assert.equal(result.childCount, 96);
  assert.equal(result.totalUrls, 96);
  assert.equal(childCount, 96);
});

test('fails closed on an incomplete index before requesting any child', async () => {
  let childRequests = 0;
  await assert.rejects(runSitemapWarmup({
    origin: 'http://localhost:3000',
    fetchImpl: async () => new Response(sitemapXml('sitemapindex', childUrls.slice(1)), {
      headers: { 'Content-Type': 'application/xml', 'X-Lunidex-Sitemap': 'hit' },
    }),
    onProgress: () => { childRequests += 1; },
  }), /Expected 88 children/);
  assert.equal(childRequests, 0);
});

test('aborts a stalled child request within the configured request bound', async (context) => {
  const server = createServer((request, response) => {
    if (request.url?.startsWith('/sitemap.xml')) {
      response.writeHead(200, { 'Content-Type': 'application/xml', 'X-Lunidex-Sitemap': 'hit' });
      response.end(sitemapXml('sitemapindex', childUrls));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert(address && typeof address === 'object');

  await assert.rejects(runSitemapWarmup({
    origin: `http://127.0.0.1:${address.port}`,
    requestTimeoutMs: 40,
    totalTimeoutMs: 500,
    onProgress: () => {},
  }), /timed out|abort/i);
});
