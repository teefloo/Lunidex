import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSitemapEntries: vi.fn(),
}));

vi.mock('@/lib/sitemap-data', () => ({
  getSitemapEntries: mocks.getSitemapEntries,
}));

import { GET } from './route';
import { renderUrlset } from '@/lib/sitemap';
import { createSitemapSnapshotStore } from '@/lib/sitemap-snapshot';

const pageEntry = {
  url: 'https://lunidex.app/en/tcg/cards/base1-1',
  alternates: {
    en: 'https://lunidex.app/en/tcg/cards/base1-1',
    'x-default': 'https://lunidex.app/en/tcg/cards/base1-1',
  },
};

describe('sitemap fragments', () => {
  let snapshotDirectory: string;
  const previousSnapshotDirectory = process.env.LUNIDEX_SITEMAP_CACHE_DIR;

  beforeEach(() => {
    vi.resetAllMocks();
    snapshotDirectory = join(tmpdir(), `lunidex-fragment-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    process.env.LUNIDEX_SITEMAP_CACHE_DIR = snapshotDirectory;
  });

  afterEach(async () => {
    await rm(snapshotDirectory, { recursive: true, force: true });
    if (previousSnapshotDirectory === undefined) delete process.env.LUNIDEX_SITEMAP_CACHE_DIR;
    else process.env.LUNIDEX_SITEMAP_CACHE_DIR = previousSnapshotDirectory;
  });

  it('serves complete rendered fragments from the cacheable generator', async () => {
    mocks.getSitemapEntries.mockResolvedValue({ entries: [pageEntry], sourceFetchedAt: new Date().toISOString() });

    const response = await GET(new Request('https://lunidex.app/sitemaps/tcg-cards.xml'), {
      params: Promise.resolve({ name: 'tcg-cards.xml' }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('s-maxage=');
    expect(response.headers.get('X-Lunidex-Sitemap')).toBe('generated');
    const body = await response.text();
    expect(body).toBe(renderUrlset([pageEntry]));
    await expect(createSitemapSnapshotStore(snapshotDirectory).read('tcg-cards')).resolves.toMatchObject({ xml: body });
  });

  it('returns 503 when TCGdex fails before a valid fragment has been saved', async () => {
    mocks.getSitemapEntries.mockRejectedValue(new Error('TCGdex 503'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await GET(new Request('https://lunidex.app/sitemaps/tcg-cards.xml'), {
      params: Promise.resolve({ name: 'tcg-cards.xml' }),
    });

    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Retry-After')).toBe('60');
  });

  it('serves a saved complete fragment as no-store stale content during an outage', async () => {
    const staleXml = renderUrlset([pageEntry]);
    await createSitemapSnapshotStore(snapshotDirectory).write(
      'tcg-cards',
      staleXml,
      new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString(),
    );
    mocks.getSitemapEntries.mockRejectedValue(new Error('TCGdex timeout'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await GET(new Request('https://lunidex.app/sitemaps/tcg-cards.xml'), {
      params: Promise.resolve({ name: 'tcg-cards.xml' }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Lunidex-Sitemap')).toBe('fallback');
    expect(await response.text()).toBe(staleXml);
  });

  it('returns 404 and removes an old fragment when PostgreSQL confirms an empty catalog', async () => {
    const staleXml = renderUrlset([pageEntry]);
    await createSitemapSnapshotStore(snapshotDirectory).write(
      'sealed-products',
      staleXml,
      new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString(),
    );
    mocks.getSitemapEntries.mockResolvedValue({ entries: [], sourceFetchedAt: new Date().toISOString() });

    const response = await GET(new Request('https://lunidex.app/sitemaps/sealed-products.xml'), {
      params: Promise.resolve({ name: 'sealed-products.xml' }),
    });

    expect(response.status).toBe(404);
    await expect(createSitemapSnapshotStore(snapshotDirectory).read('sealed-products')).resolves.toBeNull();
    await expect(createSitemapSnapshotStore(snapshotDirectory).hasEmptyMarker('sealed-products')).resolves.toBe(true);
  });

  it('does not use a stale cached empty result to revive an old sealed fragment', async () => {
    const staleXml = renderUrlset([pageEntry]);
    await createSitemapSnapshotStore(snapshotDirectory).write(
      'sealed-products',
      staleXml,
      new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString(),
    );
    mocks.getSitemapEntries.mockResolvedValue({
      entries: [],
      sourceFetchedAt: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString(),
    });

    const response = await GET(new Request('https://lunidex.app/sitemaps/sealed-products.xml'), {
      params: Promise.resolve({ name: 'sealed-products.xml' }),
    });

    expect(response.status).toBe(503);
    expect(response.headers.get('X-Lunidex-Sitemap')).toBe('error');
    expect(await response.text()).not.toContain('base1-1');
  });

  it('returns 404 for names that are not published in the sitemap index', async () => {
    const response = await GET(new Request('https://lunidex.app/sitemaps/no-such-map.xml'), {
      params: Promise.resolve({ name: 'no-such-map.xml' }),
    });

    expect(response.status).toBe(404);
    expect(mocks.getSitemapEntries).not.toHaveBeenCalled();
  });
});
