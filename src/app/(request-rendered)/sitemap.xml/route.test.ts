import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getPostgresClient: vi.fn(),
  query: vi.fn(),
  sql: { query: vi.fn() },
}));

vi.mock('next/cache', () => ({
  unstable_cache: (callback: unknown) => callback,
}));

vi.mock('@/lib/database/postgres', () => ({
  getPostgresClient: mocks.getPostgresClient,
  isPostgresConfigured: true,
}));

import { GET } from './route';
import { createSitemapSnapshotStore } from '@/lib/sitemap-snapshot';
import { renderSitemapIndex } from '@/lib/sitemap';

describe('sitemap index', () => {
  let snapshotDirectory: string;
  const previousSnapshotDirectory = process.env.LUNIDEX_SITEMAP_CACHE_DIR;

  beforeEach(() => {
    vi.resetAllMocks();
    snapshotDirectory = join(tmpdir(), `lunidex-index-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    process.env.LUNIDEX_SITEMAP_CACHE_DIR = snapshotDirectory;
    mocks.sql.query = mocks.query;
    mocks.getPostgresClient.mockReturnValue(mocks.sql);
  });

  afterEach(async () => {
    await rm(snapshotDirectory, { recursive: true, force: true });
    if (previousSnapshotDirectory === undefined) delete process.env.LUNIDEX_SITEMAP_CACHE_DIR;
    else process.env.LUNIDEX_SITEMAP_CACHE_DIR = previousSnapshotDirectory;
  });

  it('returns 503 instead of publishing an incomplete index when no snapshot exists', async () => {
    const error = new Error('Database unavailable');
    mocks.query.mockRejectedValue(error);
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await GET();
    const sitemap = await response.text();

    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(sitemap).toContain('temporarily unavailable');
  });

  it('serves the last complete index during a temporary database failure', async () => {
    const snapshot = renderSitemapIndex([
      'https://lunidex.app/sitemaps/static.xml',
      'https://lunidex.app/sitemaps/sealed-products.xml',
    ]);
    await createSitemapSnapshotStore(snapshotDirectory).write(
      'index',
      snapshot,
      new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString(),
    );
    mocks.query.mockRejectedValue(new Error('PostgreSQL unavailable'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await GET();

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Lunidex-Sitemap')).toBe('fallback');
    expect(await response.text()).toBe(snapshot);
  });

  it('omits sealed-product sitemaps only when a successful query confirms the catalogue is empty', async () => {
    mocks.query.mockResolvedValue([]);

    const response = await GET();
    const sitemap = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('X-Lunidex-Sitemap')).toBe('generated');
    expect(sitemap).not.toContain('/sitemaps/sealed-products');
    expect(sitemap).toContain('/sitemaps/pokemon.xml');
  });

  it('includes sealed-product sitemaps when the source query returns products', async () => {
    mocks.query.mockResolvedValue([{ cardmarket_product_id: 123 }]);

    const response = await GET();
    const sitemap = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('X-Lunidex-Sitemap')).toBe('generated');
    expect(sitemap).toContain('/sitemaps/sealed-products.xml');
    expect(sitemap).toContain('/sitemaps/sealed-products-fr.xml');
  });
});
