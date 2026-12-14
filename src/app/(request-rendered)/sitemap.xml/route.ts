import { renderSitemapIndex, sitemapIndexUrls } from '@/lib/sitemap';
import { getSealedProductSitemapAvailability } from '@/lib/sitemap-data';
import { getSitemapXmlResolver } from '@/lib/sitemap-snapshot';

export const dynamic = 'force-dynamic';

async function buildSitemapIndex(): Promise<{ xml: string; sourceFetchedAt: string }> {
  const source = await getSealedProductSitemapAvailability();
  const urls = sitemapIndexUrls().filter((url) => source.value || !url.includes('/sitemaps/sealed-products'));
  return { xml: renderSitemapIndex(urls), sourceFetchedAt: source.sourceFetchedAt };
}

function unavailableResponse(): Response {
  return new Response('Sitemap temporarily unavailable', {
    status: 503,
    headers: {
      'Cache-Control': 'no-store',
      'Retry-After': '60',
      'X-Lunidex-Sitemap': 'error',
    },
  });
}

export async function GET(): Promise<Response> {
  try {
    const result = await getSitemapXmlResolver().resolve(
      'index',
      'postgres-sealed-products',
      buildSitemapIndex,
    );

    if (result.kind === 'empty') return unavailableResponse();

    const headers = new Headers({ 'Content-Type': 'application/xml; charset=utf-8' });
    headers.set('X-Lunidex-Sitemap', result.kind === 'stale' ? 'fallback' : result.kind);
    if (result.kind === 'hit' || result.kind === 'generated') {
      headers.set('Cache-Control', `public, max-age=0, s-maxage=${Math.floor(result.freshnessRemainingMs / 1000)}, must-revalidate`);
      headers.set('X-Lunidex-Sitemap-Generated-At', result.generatedAt);
    } else {
      headers.set('Cache-Control', 'no-store');
    }
    if (result.kind === 'hit') {
      console.info('[sitemap-index] served persistent snapshot hit');
    } else if (result.kind === 'stale') {
      headers.set('Retry-After', '60');
      console.warn('[sitemap-index] serving the last valid snapshot during a source outage');
    } else if (result.kind === 'generated') {
      console.info('[sitemap-index] generated and persisted from fresh source data');
    } else if (result.kind === 'generated-uncached') {
      console.warn('[sitemap-index] generated from fresh source data but could not persist the snapshot');
    }
    return new Response(result.xml, { headers });
  } catch (error) {
    console.error('[sitemap-index] source, snapshot, or integrity check failed', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    return unavailableResponse();
  }
}
