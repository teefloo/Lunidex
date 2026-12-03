import { unstable_cache } from 'next/cache';

import { renderSitemapIndex, sitemapIndexUrls, SITEMAP_REVALIDATE_SECONDS } from '@/lib/sitemap';
import { hasSealedProductSitemapData } from '@/lib/sitemap-data';
import { getSitemapSnapshotStore, getSitemapXmlResolver } from '@/lib/sitemap-snapshot';

export const dynamic = 'force-dynamic';

const SITEMAP_CACHE_CONTROL = 'public, max-age=0, s-maxage=21600, stale-while-revalidate=86400';

async function buildSitemapIndex(): Promise<string> {
  const includeSealedProducts = await hasSealedProductSitemapData();
  const urls = sitemapIndexUrls().filter((url) => includeSealedProducts || !url.includes('/sitemaps/sealed-products'));
  const xml = renderSitemapIndex(urls);

  try {
    await getSitemapSnapshotStore().write('index', xml);
  } catch (error) {
    console.error('[sitemap-index] unable to persist the last valid index snapshot', error);
  }

  return xml;
}

const getCachedSitemapIndex = unstable_cache(
  buildSitemapIndex,
  ['lunidex:sitemap:index-xml:v1'],
  { revalidate: SITEMAP_REVALIDATE_SECONDS },
);

function unavailableResponse(): Response {
  return new Response('Sitemap temporarily unavailable', {
    status: 503,
    headers: {
      'Cache-Control': 'no-store',
      'Retry-After': '60',
    },
  });
}

export async function GET(): Promise<Response> {
  try {
    const result = await getSitemapXmlResolver().resolve(
      'index',
      'neon-sealed-products',
      () => getCachedSitemapIndex(),
    );

    if (result.kind === 'empty') return unavailableResponse();

    const headers = new Headers({
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': result.kind === 'stale' ? 'no-store' : SITEMAP_CACHE_CONTROL,
    });
    if (result.kind === 'stale') {
      headers.set('Retry-After', '60');
      headers.set('X-Lunidex-Sitemap', 'stale');
    }
    return new Response(result.xml, { headers });
  } catch (error) {
    console.error('[sitemap-index] failed integrity or data checks', error);
    return unavailableResponse();
  }
}
