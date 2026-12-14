import { unstable_cache } from 'next/cache';

import {
  assertSitemapIntegrity,
  buildAbilitiesSitemapEntries,
  buildGuidesSitemapEntries,
  buildItemsSitemapEntries,
  buildMovesSitemapEntries,
  buildPokemonSitemapEntries,
  buildStaticSitemapEntries,
  buildSealedProductSitemapEntries,
  buildTcgCardSitemapEntries,
  buildTcgSetSitemapEntries,
  splitSitemapEntries,
  TCG_CARD_SITEMAP_CHUNKS,
  type SitemapEntry,
  type SitemapFamily,
  SITEMAP_REVALIDATE_SECONDS,
} from '@/lib/sitemap';
import {
  getAllAbilityNamesForSitemap,
  getAllItemNamesForSitemap,
  getAllMoveNamesForSitemap,
  getAllPokemonNamesForSitemap,
} from '@/lib/api/rest';
import { getAllSets, getCardsBySet } from '@/lib/api/tcg';
import { isIndexableTCGSetCardList } from '@/lib/tcg-seo';
import type { TCGSet } from '@/types/tcg';
import type { SupportedLanguage } from '@/lib/languages';
import { getPostgresClient } from '@/lib/database/postgres';
import { SEALED_PRODUCT_CATEGORY_IDS } from '@primedex/core/types/sealed';

const TCG_CARD_LIST_URL = 'https://api.tcgdex.net/v2/en/cards';
const TCG_CARD_PAGE_SIZE = 250;
const TCG_CARD_MAX_PAGES = 200;
const TCG_CARD_BATCH_SIZE = 8;
const TCG_CARD_PAGE_RETRIES = 3;
const TCG_CARD_PAGE_TIMEOUT_MS = 10_000;

type NamedPokemon = { name: string; url: string };

export interface SitemapDataSource<T> {
  value: T;
  /** Timestamp of the source-cache entry, preserved when Next returns stale data. */
  sourceFetchedAt: string;
}

export interface SitemapEntriesResult {
  entries: SitemapEntry[];
  sourceFetchedAt: string;
}

function sourced<T>(value: T): SitemapDataSource<T> {
  return { value, sourceFetchedAt: new Date().toISOString() };
}

function earliestSourceTimestamp(timestamps: string[]): string {
  const parsed = timestamps.map((timestamp) => Date.parse(timestamp));
  if (parsed.length === 0 || parsed.some((timestamp) => !Number.isFinite(timestamp))) {
    throw new Error('Sitemap source data did not include valid retrieval timestamps.');
  }
  return new Date(Math.min(...parsed)).toISOString();
}

const sitemapSourceFlights = new Map<string, Promise<unknown>>();

function singleFlight<T>(key: string, load: () => Promise<T>): Promise<T> {
  const pending = sitemapSourceFlights.get(key);
  if (pending) return pending as Promise<T>;

  const flight = load();
  sitemapSourceFlights.set(key, flight);
  return flight.finally(() => {
    if (sitemapSourceFlights.get(key) === flight) sitemapSourceFlights.delete(key);
  });
}

function assertNonEmpty<T>(family: SitemapFamily, value: T[], label: string): T[] {
  if (value.length === 0) throw new Error(`Sitemap ${family}: ${label} returned no data.`);
  return value;
}

function validateNames(family: SitemapFamily, names: string[], label: string): string[] {
  const uniqueNames = [...new Set(names.filter((name) => typeof name === 'string' && name.length > 0))];
  assertNonEmpty(family, uniqueNames, label);
  return uniqueNames;
}

async function fetchTcgCardPage(page: number): Promise<string[]> {
  const params = new URLSearchParams({
    'pagination:page': String(page),
    'pagination:itemsPerPage': String(TCG_CARD_PAGE_SIZE),
    'sort:field': 'id',
    'sort:order': 'ASC',
  });

  let lastError: unknown;
  for (let attempt = 0; attempt < TCG_CARD_PAGE_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TCG_CARD_PAGE_TIMEOUT_MS);

    try {
      const response = await fetch(`${TCG_CARD_LIST_URL}?${params.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`TCGdex page ${page} returned ${response.status}`);

      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error(`TCGdex page ${page} did not return an array`);

      const ids = data.map((card) => {
        if (!card || typeof card !== 'object' || !('id' in card) || typeof card.id !== 'string' || card.id.length === 0) {
          throw new Error(`TCGdex page ${page} contains a card without a valid id`);
        }
        return card.id;
      });

      return ids;
    } catch (error) {
      lastError = error;
      if (attempt < TCG_CARD_PAGE_RETRIES - 1) {
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
      }
    } finally {
      clearTimeout(timeoutId);
    }
  }

  throw new Error(`Unable to fetch the complete TCG card listing at page ${page}: ${String(lastError)}`);
}

async function fetchCompleteTcgCardIds(): Promise<string[]> {
  const ids: string[] = [];

  for (let batchStart = 1; batchStart <= TCG_CARD_MAX_PAGES; batchStart += TCG_CARD_BATCH_SIZE) {
    const batchEnd = Math.min(batchStart + TCG_CARD_BATCH_SIZE - 1, TCG_CARD_MAX_PAGES);
    // Promise.all is intentional: any failed page fails this family instead
    // of allowing a partial card inventory to become a valid sitemap.
    const pages = await Promise.all(
      Array.from({ length: batchEnd - batchStart + 1 }, (_, index) => fetchTcgCardPage(batchStart + index)),
    );

    for (const page of pages) ids.push(...page);

    const shortPageIndex = pages.findIndex((page) => page.length < TCG_CARD_PAGE_SIZE);
    if (shortPageIndex !== -1) break;

    if (batchEnd === TCG_CARD_MAX_PAGES) {
      throw new Error(`TCG card listing exceeded the ${TCG_CARD_MAX_PAGES}-page safety limit`);
    }
  }

  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length < 10_000) {
    throw new Error(`TCG card listing is suspiciously small: ${uniqueIds.length} cards`);
  }
  return uniqueIds;
}

const getCompleteTcgCardIdsCached = unstable_cache(
  async (): Promise<SitemapDataSource<string[]>> => sourced(await fetchCompleteTcgCardIds()),
  ['lunidex:sitemap:tcg-card-ids:v2'],
  { revalidate: SITEMAP_REVALIDATE_SECONDS },
);

const getValidatedPokemonNames = unstable_cache(
  async (): Promise<SitemapDataSource<NamedPokemon[]>> => {
    const data = await getAllPokemonNamesForSitemap();
    const valid = data.filter((entry): entry is NamedPokemon => (
      typeof entry?.name === 'string' && entry.name.length > 0 && typeof entry.url === 'string'
    ));
    if (valid.length < 900) throw new Error(`Pokémon listing is suspiciously small: ${valid.length} entries`);
    return sourced(valid);
  },
  ['lunidex:sitemap:pokemon:v2'],
  { revalidate: SITEMAP_REVALIDATE_SECONDS },
);

const getValidatedMoveNames = unstable_cache(
  async () => sourced(validateNames('moves', await getAllMoveNamesForSitemap(), 'PokéAPI moves')),
  ['lunidex:sitemap:moves:v2'],
  { revalidate: SITEMAP_REVALIDATE_SECONDS },
);

const getValidatedAbilityNames = unstable_cache(
  async () => sourced(validateNames('abilities', await getAllAbilityNamesForSitemap(), 'PokéAPI abilities')),
  ['lunidex:sitemap:abilities:v2'],
  { revalidate: SITEMAP_REVALIDATE_SECONDS },
);

const getValidatedItemNames = unstable_cache(
  async () => sourced(validateNames('items', await getAllItemNamesForSitemap(), 'PokéAPI items')),
  ['lunidex:sitemap:items:v2'],
  { revalidate: SITEMAP_REVALIDATE_SECONDS },
);

const getValidatedSets = unstable_cache(
  async (): Promise<SitemapDataSource<TCGSet[]>> => {
    const sets = await getAllSets('en', { allowStaleFallback: false });
    if (sets.length < 50) throw new Error(`TCG set listing is suspiciously small: ${sets.length} sets`);
    return sourced(sets.filter((set) => typeof set.id === 'string' && set.id.length > 0));
  },
  ['lunidex:sitemap:tcg-sets:v2'],
  { revalidate: SITEMAP_REVALIDATE_SECONDS },
);

const getValidatedIndexableSets = unstable_cache(
  async (): Promise<SitemapDataSource<TCGSet[]>> => {
    const sets = await getValidatedSets();
    const verified: TCGSet[] = [];
    const sourceTimestamps = [sets.sourceFetchedAt];

    for (let offset = 0; offset < sets.value.length; offset += 8) {
      const batch = sets.value.slice(offset, offset + 8);
      // A set is included only after the same completeness gate used by the
      // route metadata. Known incomplete sets are intentionally omitted: the
      // page marks those URLs noindex, so publishing them would contradict
      // the page's own indexability decision. Promise.all still ensures an
      // unexpected loader failure cannot produce a partial batch silently.
      const verifiedBatch = await Promise.all(batch.map(async (set) => {
        const cards = await getSitemapSetCardsCached(set.id);
        sourceTimestamps.push(cards.sourceFetchedAt);
        return isIndexableTCGSetCardList(set, cards.value) ? set : null;
      }));
      verified.push(...verifiedBatch.filter((set): set is TCGSet => set !== null));
    }

    return { value: verified, sourceFetchedAt: earliestSourceTimestamp(sourceTimestamps) };
  },
  ['lunidex:sitemap:tcg-sets-indexable:v2'],
  { revalidate: SITEMAP_REVALIDATE_SECONDS },
);

const getSitemapSetCardsCached = unstable_cache(
  async (setId: string): Promise<SitemapDataSource<Awaited<ReturnType<typeof getCardsBySet>>>> => sourced(
    await getCardsBySet(setId, 'en', undefined, {
      allowEnglishFallback: false,
      allowStaleFallback: false,
    }),
  ),
  ['lunidex:sitemap:tcg-set-cards:v1'],
  { revalidate: 60 * 60 },
);

function getIndexableSetsForSitemap(): Promise<SitemapDataSource<TCGSet[]>> {
  return singleFlight('tcg-indexable-sets', getValidatedIndexableSets);
}

const getSealedProductSitemapIdsCached = unstable_cache(
  async (): Promise<SitemapDataSource<number[]>> => {
    const sql = getPostgresClient();
    if (!sql) throw new Error('Public sealed product sitemap requires the catalogue data service.');

    const rows = await sql.query(`
      select cardmarket_product_id
      from public.tcg_sealed_products
      where active = true and category_id = any($1::int[])
      order by cardmarket_product_id asc
    `, [[...SEALED_PRODUCT_CATEGORY_IDS]]) as unknown as Array<{ cardmarket_product_id: number | string }>;
    const ids = rows.map((row) => Number(row.cardmarket_product_id));
    if (ids.some((id) => !Number.isSafeInteger(id) || id < 1)) {
      throw new Error('PostgreSQL returned an invalid cardmarket product id for the public sitemap.');
    }
    return sourced([...new Set(ids)]);
  },
  ['lunidex:sitemap:sealed-product-ids:v1'],
  { revalidate: SITEMAP_REVALIDATE_SECONDS },
);

const hasSealedProductSitemapDataCached = unstable_cache(
  async (): Promise<SitemapDataSource<boolean>> => {
    const sql = getPostgresClient();
    if (!sql) throw new Error('Public sealed product sitemap requires the catalogue data service.');

    const rows = await sql.query(`
      select cardmarket_product_id
      from public.tcg_sealed_products
      where active = true and category_id = any($1::int[])
      order by cardmarket_product_id asc
      limit 1
    `, [[...SEALED_PRODUCT_CATEGORY_IDS]]) as unknown as Array<{ cardmarket_product_id: number | string }>;
    return sourced(rows.length > 0);
  },
  ['lunidex:sitemap:sealed-product-availability:v1'],
  { revalidate: SITEMAP_REVALIDATE_SECONDS },
);

function getCompleteTcgCardIdsForSitemap(): Promise<SitemapDataSource<string[]>> {
  return singleFlight('tcg-card-ids', getCompleteTcgCardIdsCached);
}

function getSealedProductSitemapIdsForSitemap(): Promise<SitemapDataSource<number[]>> {
  return singleFlight('postgres-sealed-product-ids', getSealedProductSitemapIdsCached);
}

export async function getSealedProductSitemapProductIds(): Promise<number[]> {
  return (await getSealedProductSitemapIdsForSitemap()).value;
}

export async function hasSealedProductSitemapData(): Promise<boolean> {
  return (await hasSealedProductSitemapDataCached()).value;
}

export async function getSealedProductSitemapAvailability(): Promise<SitemapDataSource<boolean>> {
  return singleFlight('postgres-sealed-product-availability', hasSealedProductSitemapDataCached);
}

export async function getSitemapEntries(
  family: SitemapFamily,
  language: SupportedLanguage = 'en',
  chunk = 1,
): Promise<SitemapEntriesResult> {
  if (!Number.isInteger(chunk) || chunk < 1 || (family === 'tcg-cards' && chunk > TCG_CARD_SITEMAP_CHUNKS) || (family !== 'tcg-cards' && chunk !== 1)) {
    throw new Error(`Invalid sitemap fragment ${chunk} for ${family}.`);
  }

  let entries: SitemapEntry[];
  let sourceFetchedAt = new Date().toISOString();

  switch (family) {
    case 'static':
      entries = buildStaticSitemapEntries(language);
      break;
    case 'guides':
      entries = buildGuidesSitemapEntries(language);
      break;
    case 'pokemon':
      {
        const source = await getValidatedPokemonNames();
        sourceFetchedAt = source.sourceFetchedAt;
        entries = buildPokemonSitemapEntries(source.value, language);
      }
      break;
    case 'tcg-sets':
      {
        const source = await getIndexableSetsForSitemap();
        sourceFetchedAt = source.sourceFetchedAt;
        entries = buildTcgSetSitemapEntries(source.value, language);
      }
      break;
    case 'tcg-cards':
      {
        const source = await getCompleteTcgCardIdsForSitemap();
        sourceFetchedAt = source.sourceFetchedAt;
        entries = buildTcgCardSitemapEntries(source.value, language);
      }
      break;
    case 'sealed-products': {
      const source = await getSealedProductSitemapIdsForSitemap();
      sourceFetchedAt = source.sourceFetchedAt;
      entries = buildSealedProductSitemapEntries(source.value, language);
      break;
    }
    case 'moves':
      {
        const source = await getValidatedMoveNames();
        sourceFetchedAt = source.sourceFetchedAt;
        entries = buildMovesSitemapEntries(source.value, language);
      }
      break;
    case 'abilities':
      {
        const source = await getValidatedAbilityNames();
        sourceFetchedAt = source.sourceFetchedAt;
        entries = buildAbilitiesSitemapEntries(source.value, language);
      }
      break;
    case 'items':
      {
        const source = await getValidatedItemNames();
        sourceFetchedAt = source.sourceFetchedAt;
        entries = buildItemsSitemapEntries(source.value, language);
      }
      break;
  }

  if (family === 'sealed-products' && entries.length === 0) return { entries: [], sourceFetchedAt };

  assertSitemapIntegrity(entries, family);
  if (family === 'tcg-cards') {
    return {
      entries: splitSitemapEntries(entries, TCG_CARD_SITEMAP_CHUNKS)[chunk - 1] ?? [],
      sourceFetchedAt,
    };
  }
  return { entries, sourceFetchedAt };
}
