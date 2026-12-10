#!/usr/bin/env node

import { appendFile } from 'node:fs/promises';

const SITEMAP_ORIGIN = 'https://lunidex.app';
const MINIMUM_CHILD_COUNT = 88;
const MAXIMUM_CHILD_COUNT = 96;
const MAX_URLS_PER_SITEMAP = 50_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 180_000;
const DEFAULT_TOTAL_TIMEOUT_MS = 15 * 60_000;

function decodeXml(value) {
  return value.replace(/&(?:amp|lt|gt|quot|apos);/g, (entity) => ({
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&apos;': "'",
  })[entity]);
}

function readLocations(xml, rootName) {
  const document = xml.trim();
  if (
    !document.startsWith('<?xml version="1.0" encoding="UTF-8"?>')
    || document.includes('<!DOCTYPE')
    || document.includes('<!ENTITY')
    || !new RegExp(`^<\\?xml version="1\\.0" encoding="UTF-8"\\?>\\s*<${rootName}\\b[\\s\\S]*</${rootName}>$`).test(document)
  ) {
    throw new Error(`Expected a complete ${rootName} XML document.`);
  }

  const locations = [...document.matchAll(/<loc>([\s\S]*?)<\/loc>/g)]
    .map((match) => decodeXml(match[1].trim()));
  if (locations.length === 0 || locations.length > MAX_URLS_PER_SITEMAP) {
    throw new Error(`Invalid ${rootName} location count: ${locations.length}.`);
  }
  if (new Set(locations).size !== locations.length) throw new Error(`${rootName} contains duplicate locations.`);
  return locations;
}

function validateIndex(xml, sitemapOrigin = SITEMAP_ORIGIN) {
  const locations = readLocations(xml, 'sitemapindex');
  if (![MINIMUM_CHILD_COUNT, MAXIMUM_CHILD_COUNT].includes(locations.length)) {
    throw new Error(`Expected ${MINIMUM_CHILD_COUNT} children for an empty sealed catalogue or ${MAXIMUM_CHILD_COUNT} when it has products; found ${locations.length}.`);
  }

  const children = locations.map((location) => {
    const url = new URL(location);
    if (
      url.origin !== sitemapOrigin
      || url.search
      || url.hash
      || !/^\/sitemaps\/[a-z0-9-]+\.xml$/.test(url.pathname)
    ) {
      throw new Error(`Invalid sitemap child URL: ${location}`);
    }
    return url;
  });
  const sealed = children.filter((url) => /\/sealed-products(?:-[a-z]{2})?\.xml$/.test(url.pathname));
  if ((locations.length === MINIMUM_CHILD_COUNT && sealed.length !== 0)
    || (locations.length === MAXIMUM_CHILD_COUNT && sealed.length !== 8)) {
    throw new Error('The sitemap index has an inconsistent sealed-products family.');
  }
  return children;
}

function validateChild(xml) {
  const locations = readLocations(xml, 'urlset');
  for (const location of locations) {
    const url = new URL(location);
    if (url.origin !== SITEMAP_ORIGIN || url.search || url.hash) {
      throw new Error(`Invalid canonical URL in sitemap child: ${location}`);
    }
  }
  return locations.length;
}

async function fetchXml(fetchImpl, url, timeoutMs) {
  const response = await fetchImpl(url, {
    headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const xml = await response.text();
  if (!response.ok) throw new Error(`GET ${new URL(url).pathname} returned HTTP ${response.status}.`);
  if (!response.headers.get('content-type')?.includes('xml')) {
    throw new Error(`GET ${new URL(url).pathname} returned a non-XML content type.`);
  }
  return { response, xml };
}

export async function runSitemapWarmup({
  origin = SITEMAP_ORIGIN,
  runId = `${Date.now()}`,
  fetchImpl = fetch,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  totalTimeoutMs = DEFAULT_TOTAL_TIMEOUT_MS,
  onProgress = (message) => console.log(message),
} = {}) {
  const originUrl = new URL(origin);
  if (!['http:', 'https:'].includes(originUrl.protocol) || originUrl.pathname !== '/') {
    throw new Error('Sitemap warmup origin must be an HTTP(S) origin without a path.');
  }
  const deadline = Date.now() + totalTimeoutMs;
  const timeoutForNextRequest = () => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error(`Sitemap warmup exceeded its ${totalTimeoutMs}ms total deadline.`);
    return Math.min(requestTimeoutMs, remaining);
  };

  const indexUrl = new URL('/sitemap.xml', originUrl);
  indexUrl.searchParams.set('__lunidex_sitemap_warmup', runId);
  const { response: indexResponse, xml: indexXml } = await fetchXml(fetchImpl, indexUrl, timeoutForNextRequest());
  const children = validateIndex(indexXml);
  const indexCacheState = indexResponse.headers.get('x-lunidex-sitemap');
  if (!['hit', 'generated', 'fallback'].includes(indexCacheState ?? '')) {
    throw new Error(`Sitemap index cache state is not durable: ${indexCacheState ?? 'missing'}.`);
  }
  onProgress(`[sitemap-warmup] index verified (${children.length} children, ${indexCacheState}).`);

  let verifiedChildren = 0;
  let totalUrls = 0;
  for (const child of children) {
    const childUrl = new URL(child.pathname, originUrl);
    childUrl.searchParams.set('__lunidex_sitemap_warmup', runId);
    const { response, xml } = await fetchXml(fetchImpl, childUrl, timeoutForNextRequest());
    const state = response.headers.get('x-lunidex-sitemap');
    if (!['hit', 'generated', 'fallback'].includes(state ?? '')) {
      throw new Error(`Sitemap ${child.pathname} cache state is not durable: ${state ?? 'missing'}.`);
    }
    totalUrls += validateChild(xml);
    verifiedChildren += 1;
    onProgress(`[sitemap-warmup] ${verifiedChildren}/${children.length} verified (${state}).`);
  }

  return {
    childCount: verifiedChildren,
    totalUrls,
    childIds: children.map((child) => child.pathname.slice('/sitemaps/'.length, -'.xml'.length)),
  };
}

const isEntrypoint = process.argv[1] && new URL(`file://${process.argv[1]}`).href === import.meta.url;
if (isEntrypoint) {
  try {
    const result = await runSitemapWarmup({
      origin: process.env.LUNIDEX_SITEMAP_WARM_ORIGIN || SITEMAP_ORIGIN,
      runId: `${process.env.GITHUB_RUN_ID || 'deploy'}-${process.env.GITHUB_RUN_ATTEMPT || '1'}`,
    });
    if (process.env.GITHUB_OUTPUT) {
      await appendFile(process.env.GITHUB_OUTPUT, [
        `child_count=${result.childCount}`,
        `total_urls=${result.totalUrls}`,
        `snapshot_ids=${JSON.stringify(['index', ...result.childIds])}`,
        '',
      ].join('\n'));
    }
    console.log(`[sitemap-warmup] complete: ${result.childCount} children and ${result.totalUrls} canonical URLs verified.`);
  } catch (error) {
    console.error(`[sitemap-warmup] failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exitCode = 1;
  }
}
