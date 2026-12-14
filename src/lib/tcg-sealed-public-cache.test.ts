import { describe, expect, it } from 'vitest';
import { subscribeToPublicCacheEvents } from '@/lib/cache/public-cache-events';
import type { PostgresSql } from '@/lib/database/postgres';
import {
  getPublicSealedProductCached,
  publicSealedCatalogueCacheKey,
  publicSealedProductCacheKey,
  searchPublicSealedCatalogueCached,
} from './tcg-sealed-public-cache';

const publicProduct = (id: number) => ({
  cardmarket_product_id: id,
  name: `Public sealed product ${id}`,
  category_id: 53,
  category_name: 'Display',
  expansion_id: 6569,
  cardmarket_url: '',
  image_available: false,
  source_at: '2026-09-01',
  updated_at: '2026-09-01',
  active: true,
  alias: null,
});

describe('public sealed read cache', () => {
  it('keys catalogue entries by every query and filter dimension', () => {
    const base = publicSealedCatalogueCacheKey('box', 1, 24, { sort: 'release-newest' });
    const alternatives = [
      publicSealedCatalogueCacheKey('box 2', 1, 24, { sort: 'release-newest' }),
      publicSealedCatalogueCacheKey('box', 2, 24, { sort: 'release-newest' }),
      publicSealedCatalogueCacheKey('box', 1, 48, { sort: 'release-newest' }),
      publicSealedCatalogueCacheKey('box', 1, 24, { category: 53, sort: 'release-newest' }),
      publicSealedCatalogueCacheKey('box', 1, 24, { expansion: 6569, sort: 'release-newest' }),
      publicSealedCatalogueCacheKey('box', 1, 24, { sort: 'name-asc' }),
      publicSealedCatalogueCacheKey('box', 1, 24, { minPriceCents: 500, sort: 'release-newest' }),
      publicSealedCatalogueCacheKey('box', 1, 24, { maxPriceCents: 500, sort: 'release-newest' }),
      publicSealedCatalogueCacheKey('box', 1, 24, { pricedOnly: true, sort: 'release-newest' }),
    ];

    expect(new Set([base, ...alternatives]).size).toBe(alternatives.length + 1);
    expect(publicSealedProductCacheKey(100)).not.toBe(publicSealedProductCacheKey(101));
  });

  it('avoids repeated catalogue SQL on a real cached public read', async () => {
    const cacheEvents: Array<{ family: string; outcome: string; method: string }> = [];
    const unsubscribe = subscribeToPublicCacheEvents((event) => cacheEvents.push(event));
    const statements: string[] = [];
    const sql = {
      query: async (query: string) => {
        statements.push(query);
        if (query.includes('select p.cardmarket_product_id')) return [publicProduct(900001)];
        if (query.includes('count(latest.trend_cents)::int as priced_count')) {
          return [{ count: 1, priced_count: 0, median_cents: null }];
        }
        return [];
      },
    } as unknown as PostgresSql;

    const first = await searchPublicSealedCatalogueCached(sql, 'cache-hit-proof-2026-12-02', 0, 24, { sort: 'name-asc' });
    const statementCountAfterMiss = statements.length;
    const second = await searchPublicSealedCatalogueCached(sql, 'cache-hit-proof-2026-12-02', 0, 24, { sort: 'name-asc' });

    expect(first.products[0]?.cardmarketProductId).toBe(900001);
    expect(second).toBe(first);
    expect(statementCountAfterMiss).toBeGreaterThan(1);
    expect(statements).toHaveLength(statementCountAfterMiss);
    expect(cacheEvents).toEqual([
      { family: 'sealed_catalogue_cache', outcome: 'miss', method: 'GET' },
      { family: 'sealed_catalogue_cache', outcome: 'hit', method: 'GET' },
    ]);
    unsubscribe();
  });

  it('avoids duplicate public product SQL across route and page reads', async () => {
    const cacheEvents: Array<{ family: string; outcome: string; method: string }> = [];
    const unsubscribe = subscribeToPublicCacheEvents((event) => cacheEvents.push(event));
    const statements: string[] = [];
    const sql = {
      query: async (query: string) => {
        statements.push(query);
        return query.includes('select p.cardmarket_product_id') ? [publicProduct(900002)] : [];
      },
    } as unknown as PostgresSql;

    const first = await getPublicSealedProductCached(sql, 900002);
    const statementCountAfterMiss = statements.length;
    const second = await getPublicSealedProductCached(sql, 900002);

    expect(first.product.name).toBe('Public sealed product 900002');
    expect(second).toBe(first);
    expect(statementCountAfterMiss).toBe(2);
    expect(statements).toHaveLength(statementCountAfterMiss);
    expect(cacheEvents).toEqual([
      { family: 'sealed_product_cache', outcome: 'miss', method: 'GET' },
      { family: 'sealed_product_cache', outcome: 'hit', method: 'GET' },
    ]);
    unsubscribe();
  });
});
