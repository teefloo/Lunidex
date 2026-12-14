import {
  renderUrlset,
  SITEMAP_FILE_DESCRIPTORS,
} from '@/lib/sitemap';
import { getSitemapEntries } from '@/lib/sitemap-data';
import {
  DEFAULT_SITEMAP_FRESHNESS_MS,
  getSitemapXmlResolver,
  type SitemapXmlSource,
} from '@/lib/sitemap-snapshot';

export const dynamic = 'force-dynamic';

async function buildSitemapDocument(id: string): Promise<{ xml: string | null; sourceFetchedAt: string }> {
  const descriptor = SITEMAP_FILE_DESCRIPTORS.find((candidate) => candidate.id === id);
  if (!descriptor) throw new Error(`Unknown sitemap descriptor: ${id}`);

  const source = await getSitemapEntries(descriptor.family, descriptor.language, descriptor.chunk);
  if (descriptor.family === 'sealed-products' && source.entries.length === 0) {
    return { xml: null, sourceFetchedAt: source.sourceFetchedAt };
  }
  return { xml: renderUrlset(source.entries), sourceFetchedAt: source.sourceFetchedAt };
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

function emptyResponse(): Response {
  return new Response('Not found', {
    status: 404,
    headers: { 'Cache-Control': 'no-store', 'X-Lunidex-Sitemap': 'empty' },
  });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ name: string }> },
): Promise<Response> {
  const { name: rawName } = await params;
  const name = rawName.endsWith('.xml') ? rawName.slice(0, -4) : rawName;
  const descriptor = SITEMAP_FILE_DESCRIPTORS.find((candidate) => candidate.id === name);
  if (!descriptor) return new Response('Not found', { status: 404 });

  try {
    const resolver = getSitemapXmlResolver();
    let preloadedSource: SitemapXmlSource | undefined;
    let sourceError: unknown;
    if (descriptor.family === 'sealed-products') {
      try {
        const source = await getSitemapEntries(descriptor.family, descriptor.language, descriptor.chunk);
        preloadedSource = {
          xml: source.entries.length === 0 ? null : renderUrlset(source.entries),
          sourceFetchedAt: source.sourceFetchedAt,
        };
        if (preloadedSource.xml === null) {
          const age = Date.now() - Date.parse(preloadedSource.sourceFetchedAt);
          if (age < 0 || age > DEFAULT_SITEMAP_FRESHNESS_MS) {
            await resolver.confirmEmpty(descriptor.id);
            return unavailableResponse();
          }
          await resolver.confirmEmpty(descriptor.id);
          console.info(`[sitemap:${name}] confirmed empty sealed-product catalogue`);
          return emptyResponse();
        }
      } catch (error) {
        sourceError = error;
      }
    }

    const result = await getSitemapXmlResolver().resolve(
      descriptor.id,
      descriptor.family === 'sealed-products' ? 'postgres-sealed-products' : descriptor.family,
      async () => {
        if (sourceError) throw sourceError;
        return preloadedSource ?? buildSitemapDocument(descriptor.id);
      },
    );

    if (result.kind === 'empty') return emptyResponse();

    const headers = new Headers({ 'Content-Type': 'application/xml; charset=utf-8' });
    headers.set('X-Lunidex-Sitemap', result.kind === 'stale' ? 'fallback' : result.kind);
    if (result.kind === 'hit' || result.kind === 'generated') {
      headers.set('Cache-Control', `public, max-age=0, s-maxage=${Math.floor(result.freshnessRemainingMs / 1000)}, must-revalidate`);
      headers.set('X-Lunidex-Sitemap-Generated-At', result.generatedAt);
    } else {
      headers.set('Cache-Control', 'no-store');
    }
    if (result.kind === 'hit') {
      console.info(`[sitemap:${name}] served persistent snapshot hit`);
    } else if (result.kind === 'stale') {
      headers.set('Retry-After', '60');
      console.warn(`[sitemap:${name}] serving the last valid snapshot during a source outage`);
    } else if (result.kind === 'generated') {
      console.info(`[sitemap:${name}] generated and persisted from fresh source data`);
    } else if (result.kind === 'generated-uncached') {
      console.warn(`[sitemap:${name}] generated from fresh source data but could not persist the snapshot`);
    }
    return new Response(result.xml, { headers });
  } catch (error) {
    console.error(`[sitemap:${name}] source, snapshot, or integrity check failed`, {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    return unavailableResponse();
  }
}
