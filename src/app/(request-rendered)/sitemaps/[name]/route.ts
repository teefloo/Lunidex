import { unstable_cache } from 'next/cache';

import {
  renderUrlset,
  SITEMAP_FILE_DESCRIPTORS,
  SITEMAP_REVALIDATE_SECONDS,
} from '@/lib/sitemap';
import { getSitemapEntries } from '@/lib/sitemap-data';
import { getSitemapSnapshotStore, getSitemapXmlResolver } from '@/lib/sitemap-snapshot';

export const dynamic = 'force-dynamic';

const SITEMAP_CACHE_CONTROL = 'public, max-age=0, s-maxage=21600, stale-while-revalidate=86400';

type CachedSitemap = { kind: 'xml'; xml: string } | { kind: 'empty' };

async function buildSitemapDocument(id: string): Promise<CachedSitemap> {
  const descriptor = SITEMAP_FILE_DESCRIPTORS.find((candidate) => candidate.id === id);
  if (!descriptor) throw new Error(`Unknown sitemap descriptor: ${id}`);

  const entries = await getSitemapEntries(descriptor.family, descriptor.language, descriptor.chunk);
  if (descriptor.family === 'sealed-products' && entries.length === 0) return { kind: 'empty' };

  const xml = renderUrlset(entries);
  try {
    await getSitemapSnapshotStore().write(id, xml);
  } catch (error) {
    console.error(`[sitemap:${id}] unable to persist the last valid fragment snapshot`, error);
  }
  return { kind: 'xml', xml };
}

const getCachedSitemapDocument = unstable_cache(
  buildSitemapDocument,
  ['lunidex:sitemap:fragment-xml:v1'],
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

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ name: string }> },
): Promise<Response> {
  const { name: rawName } = await params;
  const name = rawName.endsWith('.xml') ? rawName.slice(0, -4) : rawName;
  const descriptor = SITEMAP_FILE_DESCRIPTORS.find((candidate) => candidate.id === name);
  if (!descriptor) return new Response('Not found', { status: 404 });

  try {
    const result = await getSitemapXmlResolver().resolve(
      descriptor.id,
      descriptor.family === 'sealed-products' ? 'neon-sealed-products' : descriptor.family,
      async () => {
        const document = await getCachedSitemapDocument(descriptor.id);
        return document.kind === 'empty' ? null : document.xml;
      },
    );

    if (result.kind === 'empty') return new Response('Not found', { status: 404 });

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
    console.error(`[sitemap:${name}] failed integrity or data checks`, error);
    return unavailableResponse();
  }
}
