import type { NeonSql } from '@/lib/neon/server';
import { createPublicReadCache } from '@/lib/neon/public-read-cache';
import { emitPublicCacheEvent, subscribeToPublicCacheInvalidations } from '@/lib/neon/public-cache-events';
import type { PublicMarketFilters } from '@/lib/tcg-sealed-public-market';
import { getPublicSealedProduct, searchPublicSealedCatalogue } from '@/lib/tcg-sealed-server';

type PublicMarketCacheFilters = Pick<PublicMarketFilters,
  'category' | 'expansion' | 'sort' | 'minPriceCents' | 'maxPriceCents' | 'pricedOnly'>;

const catalogueCache = createPublicReadCache<Awaited<ReturnType<typeof searchPublicSealedCatalogue>>>({
  ttlMs: 5 * 60 * 1000,
  maxEntries: 128,
  onEvent: (outcome) => emitPublicCacheEvent({ family: 'sealed_catalogue_cache', outcome, method: 'GET' }),
});

const productCache = createPublicReadCache<Awaited<ReturnType<typeof getPublicSealedProduct>>>({
  ttlMs: 10 * 60 * 1000,
  maxEntries: 256,
  onEvent: (outcome) => emitPublicCacheEvent({ family: 'sealed_product_cache', outcome, method: 'GET' }),
});

export function invalidatePublicSealedMarketCaches(): void {
  catalogueCache.clear();
  productCache.clear();
}

subscribeToPublicCacheInvalidations((family) => {
  if (family === 'sealed_public_market') invalidatePublicSealedMarketCaches();
});

export function publicSealedCatalogueCacheKey(
  queryText: string,
  page: number,
  pageSize: number,
  filters: PublicMarketCacheFilters = {},
): string {
  const boundedQuery = Array.from(queryText).slice(0, 150).join('');
  return JSON.stringify([
    'tcg-sealed-public-catalogue:v1',
    boundedQuery,
    page,
    pageSize,
    filters.category ?? null,
    filters.expansion ?? null,
    filters.sort ?? 'release-newest',
    filters.minPriceCents ?? null,
    filters.maxPriceCents ?? null,
    filters.pricedOnly === true,
  ]);
}

export function publicSealedProductCacheKey(id: number): string {
  return JSON.stringify(['tcg-sealed-public-product:v1', id]);
}

export function searchPublicSealedCatalogueCached(
  sql: NeonSql,
  queryText: string,
  page: number,
  pageSize = 24,
  filters: PublicMarketCacheFilters = { sort: 'release-newest' },
) {
  const key = publicSealedCatalogueCacheKey(queryText, page, pageSize, filters);
  return catalogueCache.getOrLoad(key, () => searchPublicSealedCatalogue(sql, queryText, page, pageSize, filters));
}

export function getPublicSealedProductCached(sql: NeonSql, id: number) {
  const key = publicSealedProductCacheKey(id);
  return productCache.getOrLoad(key, () => getPublicSealedProduct(sql, id));
}
