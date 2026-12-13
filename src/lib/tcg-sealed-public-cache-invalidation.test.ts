import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostgresSql } from '@/lib/database/postgres';

const mocks = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock('./tcg-sealed-cardmarket', async (importOriginal) => {
  const original = await importOriginal<typeof import('./tcg-sealed-cardmarket')>();
  return { ...original, downloadAndParseSealedCardmarketData: mocks.download };
});

import { subscribeToPublicCacheInvalidations } from '@/lib/cache/public-cache-events';
import {
  getPublicSealedProductCached,
  invalidatePublicSealedMarketCaches,
  searchPublicSealedCatalogueCached,
} from './tcg-sealed-public-cache';
import { synchronizeSealedCardmarket } from './tcg-sealed-server';

const sourceAt = '2026-12-01T04:47:00.000Z';
const productRow = {
  cardmarket_product_id: 998877,
  name: 'Cache invalidation probe product',
  category_id: 53,
  category_name: 'Display',
  expansion_id: 1,
  cardmarket_url: '',
  image_available: false,
  source_at: sourceAt,
  updated_at: sourceAt,
  active: true,
  alias: null,
};

const downloadedData = () => ({
  products: [{
    cardmarketProductId: 998877,
    name: 'Cache invalidation probe product',
    categoryId: 53,
    categoryName: 'Display',
    expansionId: 1,
    cardmarketUrl: '',
    imageAvailable: false,
    sourceAt,
    updatedAt: sourceAt,
    active: true,
  }],
  prices: [],
  catalogueCount: 1,
  priceGuideCount: 1,
  matchedCount: 0,
  catalogueSourceAt: sourceAt,
  priceSourceAt: sourceAt,
  catalogueBytes: new Uint8Array(),
  priceBytes: new Uint8Array(),
  catalogueSha256: 'new-catalogue-publication',
  priceSha256: 'new-price-publication',
});

function createCacheSql() {
  const statements: string[] = [];
  const sql = {
    query: async (query: string) => {
      statements.push(query);
      if (query.includes('select p.cardmarket_product_id')) return [productRow];
      if (query.includes('count(latest.trend_cents)::int as priced_count')) {
        return [{ count: 1, priced_count: 0, median_cents: null }];
      }
      return [];
    },
  } as unknown as PostgresSql;
  return { sql, statements };
}

function createSyncSql(lastSync: Record<string, unknown>, priceRevision: number) {
  let committed = false;
  const sql = (async (strings: TemplateStringsArray) => {
    const statement = strings.join(' ');
    if (statement.includes("values ('sync_lock'")) return [{ key: 'sync_lock' }];
    if (statement.includes('select key, value')) {
      return [
        { key: 'last_sync', value: lastSync },
        { key: 'price_revision', value: priceRevision },
      ];
    }
    if (statement.includes("key = 'sealed_guide_basket_launch_v1'")) return [{ key: 'sealed_guide_basket_launch_v1' }];
    return [];
  }) as unknown as {
    (strings: TemplateStringsArray, ...values: unknown[]): Promise<unknown[]>;
    transaction: (callback: (tx: PostgresSql) => unknown[]) => Promise<unknown[]>;
    query: (query: string, params: unknown[]) => Promise<unknown[]>;
    wasCommitted: () => boolean;
  };
  sql.transaction = async (callback) => {
    const tx = (async () => []) as unknown as PostgresSql;
    const operations = callback(tx);
    const result = await Promise.all(operations.map((operation) => Promise.resolve(operation)));
    committed = true;
    return result;
  };
  sql.query = async () => [];
  sql.wasCommitted = () => committed;
  return sql as unknown as PostgresSql & { wasCommitted: () => boolean };
}

async function primeBothPublicCaches() {
  const { sql, statements } = createCacheSql();
  await searchPublicSealedCatalogueCached(sql, 'sync-invalidation-probe', 0, 24, { sort: 'name-asc' });
  await getPublicSealedProductCached(sql, 998877);
  return { sql, statements, warmedQueryCount: statements.length };
}

describe('sealed public cache invalidation after catalogue publication', () => {
  beforeEach(() => {
    invalidatePublicSealedMarketCaches();
    mocks.download.mockReset();
    mocks.download.mockResolvedValue(downloadedData());
  });

  it('invalidates catalogue and product cache only after a changed publication transaction commits', async () => {
    const cache = await primeBothPublicCaches();
    const committedStatesAtInvalidation: boolean[] = [];
    const sql = createSyncSql({
      catalogue_source_at: '2026-11-30T04:47:00.000Z',
      price_source_at: '2026-11-30T04:47:00.000Z',
      catalogue_sha256: 'old-catalogue-publication',
      price_sha256: 'old-price-publication',
    }, 3);
    const unsubscribe = subscribeToPublicCacheInvalidations(() => {
      committedStatesAtInvalidation.push(sql.wasCommitted());
    });

    await synchronizeSealedCardmarket(sql, new Date('2026-12-01T05:00:00.000Z'));

    expect(committedStatesAtInvalidation).toEqual([true]);
    const queryCountBeforeReload = cache.statements.length;
    await searchPublicSealedCatalogueCached(cache.sql, 'sync-invalidation-probe', 0, 24, { sort: 'name-asc' });
    await getPublicSealedProductCached(cache.sql, 998877);
    expect(cache.statements.length).toBeGreaterThan(queryCountBeforeReload);
    expect(cache.statements.length).toBeGreaterThan(cache.warmedQueryCount);
    unsubscribe();
  });

  it('keeps warmed catalogue and product entries for an identical publication', async () => {
    const cache = await primeBothPublicCaches();
    const invalidations: string[] = [];
    const unsubscribe = subscribeToPublicCacheInvalidations((family) => invalidations.push(family));
    const sql = createSyncSql({
      catalogue_source_at: sourceAt,
      price_source_at: sourceAt,
      catalogue_sha256: 'new-catalogue-publication',
      price_sha256: 'new-price-publication',
    }, 4);

    await synchronizeSealedCardmarket(sql, new Date('2026-12-01T05:00:00.000Z'));

    const queryCountAfterSync = cache.statements.length;
    await searchPublicSealedCatalogueCached(cache.sql, 'sync-invalidation-probe', 0, 24, { sort: 'name-asc' });
    await getPublicSealedProductCached(cache.sql, 998877);
    expect(cache.statements).toHaveLength(queryCountAfterSync);
    expect(invalidations).toEqual([]);
    unsubscribe();
  });
});
