import type { PostgresSql } from '@/lib/database/postgres';
import { createPublicReadCache } from '@/lib/cache/public-read-cache';
import { emitPublicCacheEvent, subscribeToPublicCacheInvalidations } from '@/lib/cache/public-cache-events';
import type { PublicMarketFilters } from '@/lib/tcg-sealed-public-market';
import {
  getPublicSealedFacets,
  getPublicSealedProduct,
  searchPublicSealedCatalogue,
  type PublicSealedCatalogueFacets,
} from '@/lib/tcg-sealed-server';

type PublicMarketCacheFilters = Pick<PublicMarketFilters,
  'category' | 'expansion' | 'sort' | 'minPriceCents' | 'maxPriceCents' | 'pricedOnly'>;

const PUBLIC_SEALED_FACETS_CACHE_KEY = 'tcg-sealed-public-facets:v1';

const facetsCache = createPublicReadCache<PublicSealedCatalogueFacets>({
  ttlMs: 5 * 60 * 1000,
  maxEntries: 1,
});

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
  facetsCache.clear();
  catalogueCache.clear();
  productCache.clear();
}

export function getPublicSealedFacetsCached(sql: PostgresSql): Promise<PublicSealedCatalogueFacets> {
  return facetsCache.getOrLoad(PUBLIC_SEALED_FACETS_CACHE_KEY, () => getPublicSealedFacets(sql));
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
  sql: PostgresSql,
  queryText: string,
  page: number,
  pageSize = 24,
  filters: PublicMarketCacheFilters = { sort: 'release-newest' },
) {
  const key = publicSealedCatalogueCacheKey(queryText, page, pageSize, filters);
  return catalogueCache.getOrLoad(
    key,
    () => searchPublicSealedCatalogue(sql, queryText, page, pageSize, filters, {
      loadFacets: () => getPublicSealedFacetsCached(sql),
    }),
  );
}

export function getPublicSealedProductCached(sql: PostgresSql, id: number) {
  const key = publicSealedProductCacheKey(id);
  return productCache.getOrLoad(key, () => getPublicSealedProduct(sql, id));
}
