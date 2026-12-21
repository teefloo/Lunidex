import { randomUUID } from 'node:crypto';
import type {
  SealedBoosterEntry,
  SealedCardAppearance,
  SealedProduct,
  SealedProductMetadata,
  SealedPromoCardEntry,
  SealedReleasePrecision,
} from '@primedex/core/types/sealed';
import { emitPublicCacheInvalidation } from '@/lib/cache/public-cache-events';
import type { PostgresSql } from '@/lib/database/postgres';
import {
  computePokepediaContentHash,
  downloadPokepediaSealedCatalog,
} from '@/lib/tcg-sealed-pokepedia';
import {
  matchPokepediaToCardmarket,
  type MatchedPokepediaProduct,
} from '@/lib/tcg-sealed-pokepedia-matcher';

const POKEPEDIA_LOCK_KEY = 'pokepedia_sync_lock';
const POKEPEDIA_LAST_SYNC_KEY = 'pokepedia_last_sync';
const POKEPEDIA_LOCK_TTL_MS = 15 * 60_000;
const UPSERT_BATCH_SIZE = 100;

const VALID_PRECISIONS = new Set<SealedReleasePrecision>([
  'day',
  'month',
  'quarter',
  'year',
  'unknown',
]);

interface MetadataRow {
  cardmarket_product_id: number | string;
  source: string;
  market: string;
  variant_key: string;
  pokepedia_page_id: number | string;
  pokepedia_revision_id: number | string;
  pokepedia_title: string;
  source_url: string;
  license: string;
  name_fr: string | null;
  name_en: string | null;
  product_type: string | null;
  ean: string | null;
  release_date_fr: string | null;
  release_date_precision: string;
  expansions: unknown;
  booster_count: number | string | null;
  boosters: unknown;
  promo_cards: unknown;
  is_french_exclusive: boolean;
  has_jumbo_card: boolean;
  has_stamped_card: boolean;
  notes: unknown;
  match_status: string;
  match_method: string;
  match_confidence: number | string;
  matched_at: string | Date;
  updated_at: string | Date;
}

interface ExistingMetadataKeyRow {
  cardmarket_product_id: number | string;
  pokepedia_page_id: number | string;
  variant_key: string;
  pokepedia_revision_id: number | string;
  content_hash: string;
}

interface CardAppearanceRow {
  cardmarket_product_id: number | string;
  name: string;
  name_fr: string | null;
  category_name: string;
  expansion_id: number | string;
  release_date_fr: string | null;
  release_date_precision: string;
  source_url: string;
  image_available?: boolean | null;
  latest_trend_cents?: number | string | null;
  matched_promo: unknown;
}

interface CardmarketProductDbRow {
  cardmarket_product_id: number | string;
  name: string;
  category_id: number | string;
  category_name: string;
  expansion_id: number | string;
}

export interface PokepediaSyncOptions {
  now?: Date;
  fetchImpl?: typeof fetch;
  cardmarketProducts?: readonly Pick<
    SealedProduct,
    'cardmarketProductId' | 'name' | 'categoryId' | 'categoryName' | 'expansionId'
  >[];
  politeDelayMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
}

export type PokepediaSyncResult =
  | { status: 'skipped'; reason: 'locked' }
  | { status: 'unavailable'; reason: 'metadata_table_missing' }
  | {
      status: 'success';
      runId: string;
      fetchedAt: string;
      pagesFetched: number;
      unchangedPages: number;
      productsParsed: number;
      certainCount: number;
      ambiguousCount: number;
      unmatchedCount: number;
      rowsWritten: number;
      rowsRemoved: number;
      downloadErrors: number;
    };

export type IsolatedPokepediaSyncResult =
  | PokepediaSyncResult
  | { status: 'failed'; error: string };

function isUndefinedTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; cause?: unknown };
  if (candidate.code === '42P01') return true;
  if (candidate.cause && typeof candidate.cause === 'object') {
    return (candidate.cause as { code?: unknown }).code === '42P01';
  }
  return false;
}

function toSafeInt(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function toRequiredInt(value: number | string): number {
  const parsed = toSafeInt(value);
  if (parsed === null) {
    throw new Error('Invalid integer value in tcg_sealed_product_metadata.');
  }
  return parsed;
}

function toIsoText(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function parsePrecision(value: string): SealedReleasePrecision {
  return VALID_PRECISIONS.has(value as SealedReleasePrecision)
    ? (value as SealedReleasePrecision)
    : 'unknown';
}

function parseJsonValue(value: unknown): unknown {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  return value;
}

function parseStringArray(value: unknown): string[] {
  const parsed = parseJsonValue(value);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((entry): entry is string => typeof entry === 'string');
}

function parseBoosters(value: unknown): SealedBoosterEntry[] {
  const parsed = parseJsonValue(value);
  if (!Array.isArray(parsed)) return [];
  const entries: SealedBoosterEntry[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.setNameFr !== 'string' || typeof obj.count !== 'number') continue;
    entries.push({
      setNameFr: obj.setNameFr,
      count: obj.count,
      ...(typeof obj.setCode === 'string' ? { setCode: obj.setCode } : {}),
      ...(typeof obj.setNameEn === 'string' ? { setNameEn: obj.setNameEn } : {}),
      ...(typeof obj.raw === 'string' ? { raw: obj.raw } : {}),
    });
  }
  return entries;
}

function parsePromoCards(value: unknown): SealedPromoCardEntry[] {
  const parsed = parseJsonValue(value);
  if (!Array.isArray(parsed)) return [];
  const entries: SealedPromoCardEntry[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.name !== 'string') continue;
    entries.push({
      name: obj.name,
      ...(typeof obj.setCode === 'string' ? { setCode: obj.setCode } : {}),
      ...(typeof obj.cardNumber === 'string' ? { cardNumber: obj.cardNumber } : {}),
      ...(typeof obj.tcgdexCardId === 'string' || obj.tcgdexCardId === null
        ? { tcgdexCardId: obj.tcgdexCardId }
        : {}),
      ...(typeof obj.isJumbo === 'boolean' ? { isJumbo: obj.isJumbo } : {}),
      ...(typeof obj.isStamped === 'boolean' ? { isStamped: obj.isStamped } : {}),
      ...(typeof obj.stampText === 'string' ? { stampText: obj.stampText } : {}),
      ...(typeof obj.variantNote === 'string' ? { variantNote: obj.variantNote } : {}),
      ...(typeof obj.raw === 'string' ? { raw: obj.raw } : {}),
    });
  }
  return entries;
}

function mapMetadataRow(row: MetadataRow): SealedProductMetadata {
  const confidenceRaw =
    typeof row.match_confidence === 'number'
      ? row.match_confidence
      : Number(row.match_confidence);

  return {
    cardmarketProductId: toRequiredInt(row.cardmarket_product_id),
    source: 'pokepedia',
    market: row.market,
    variantKey: row.variant_key,
    pokepediaPageId: toRequiredInt(row.pokepedia_page_id),
    pokepediaRevisionId: toRequiredInt(row.pokepedia_revision_id),
    pokepediaTitle: row.pokepedia_title,
    sourceUrl: row.source_url,
    license: 'CC BY-NC-SA 3.0',
    nameFr: row.name_fr,
    nameEn: row.name_en,
    productType: row.product_type,
    ean: row.ean,
    releaseDateFr: row.release_date_fr,
    releaseDatePrecision: parsePrecision(row.release_date_precision),
    expansions: parseStringArray(row.expansions),
    boosterCount: toSafeInt(row.booster_count),
    boosters: parseBoosters(row.boosters),
    promoCards: parsePromoCards(row.promo_cards),
    isFrenchExclusive: Boolean(row.is_french_exclusive),
    hasJumboCard: Boolean(row.has_jumbo_card),
    hasStampedCard: Boolean(row.has_stamped_card),
    notes: parseStringArray(row.notes),
    matchStatus: 'certain',
    matchMethod: row.match_method,
    matchConfidence: Number.isFinite(confidenceRaw) ? confidenceRaw : 1,
    matchedAt: toIsoText(row.matched_at),
    updatedAt: toIsoText(row.updated_at),
  };
}

function normalizeCardNumber(raw: string): string {
  const trimmed = raw.trim();
  const base = trimmed.split('/')[0]?.trim() ?? trimmed;
  if (/^\d+$/.test(base)) {
    return base.replace(/^0+/, '') || '0';
  }
  return base.toLowerCase();
}

/**
 * Loads the canonical FR Poképédia metadata for a Cardmarket sealed product.
 * Returns `null` when absent or when the metadata table has not been migrated yet (42P01).
 */
export async function getSealedProductMetadata(
  sql: PostgresSql,
  cardmarketProductId: number,
): Promise<SealedProductMetadata | null> {
  if (!Number.isSafeInteger(cardmarketProductId) || cardmarketProductId <= 0) {
    return null;
  }
  try {
    const rows = (await sql.query(
      `
      select
        cardmarket_product_id, source, market, variant_key,
        pokepedia_page_id, pokepedia_revision_id, pokepedia_title,
        source_url, license, name_fr, name_en, product_type, ean,
        release_date_fr, release_date_precision, expansions,
        booster_count, boosters, promo_cards,
        is_french_exclusive, has_jumbo_card, has_stamped_card,
        notes, match_status, match_method, match_confidence,
        matched_at::text as matched_at, updated_at::text as updated_at
      from public.tcg_sealed_product_metadata
      where cardmarket_product_id = $1
        and source = 'pokepedia'
        and market = 'FR'
      order by case when variant_key = 'default' then 0 else 1 end, updated_at desc
      limit 1
      `,
      [cardmarketProductId],
    )) as unknown as MetadataRow[];
    const row = rows[0];
    return row ? mapMetadataRow(row) : null;
  } catch (error) {
    if (isUndefinedTableError(error)) {
      return null;
    }
    throw error;
  }
}

/**
 * Finds active sealed products containing a given TCGdex promo card.
 * Matches strictly by exact `tcgdexCardId` or by exact `setCode` + normalized `cardNumber`.
 * Returns `[]` cleanly when the metadata table has not been migrated yet (42P01).
 */
export async function getSealedProductsByTcgdexCard(
  sql: PostgresSql,
  query: { tcgdexCardId: string; setCode?: string; cardNumber?: string },
): Promise<SealedCardAppearance[]> {
  const tcgdexCardId = query.tcgdexCardId.trim();
  if (!tcgdexCardId) return [];

  const setCode = query.setCode?.trim() || null;
  const normalizedCardNumber =
    query.cardNumber?.trim() ? normalizeCardNumber(query.cardNumber) : null;
  const useSetAndNumber = Boolean(setCode && normalizedCardNumber);

  try {
    const rows = (await sql.query(
      `
      select
        m.cardmarket_product_id,
        p.name,
        m.name_fr,
        p.category_name,
        p.expansion_id,
        m.release_date_fr,
        m.release_date_precision,
        m.source_url,
        p.image_available,
        latest_price.trend_cents as latest_trend_cents,
        elem as matched_promo
      from public.tcg_sealed_product_metadata m
      inner join public.tcg_sealed_products p
        on p.cardmarket_product_id = m.cardmarket_product_id
      left join lateral (
        select s.trend_cents
        from public.tcg_sealed_price_snapshots s
        where s.cardmarket_product_id = p.cardmarket_product_id
          and s.trend_cents > 0
        order by s.day desc, s.source_at desc
        limit 1
      ) as latest_price on true
      cross join lateral jsonb_array_elements(m.promo_cards) as elem
      where p.active = true
        and m.match_status = 'certain'
        and (
          elem->>'tcgdexCardId' = $1
          or (
            $2::boolean = true
            and lower(coalesce(elem->>'setCode', '')) = lower($3::text)
            and (
              case
                when split_part(btrim(coalesce(elem->>'cardNumber', '')), '/', 1) ~ '^[0-9]+$'
                  then coalesce(nullif(ltrim(split_part(btrim(elem->>'cardNumber'), '/', 1), '0'), ''), '0')
                else lower(split_part(btrim(coalesce(elem->>'cardNumber', '')), '/', 1))
              end
            ) = $4::text
          )
        )
      order by m.release_date_fr desc nulls last, p.name asc, m.cardmarket_product_id asc
      `,
      [tcgdexCardId, useSetAndNumber, setCode ?? '', normalizedCardNumber ?? ''],
    )) as unknown as CardAppearanceRow[];

    const appearances: SealedCardAppearance[] = [];
    const seen = new Set<string>();

    for (const row of rows) {
      const cardmarketProductId = toRequiredInt(row.cardmarket_product_id);
      const promoObj = parseJsonValue(row.matched_promo);
      const promo =
        promoObj && typeof promoObj === 'object' && !Array.isArray(promoObj)
          ? (promoObj as Record<string, unknown>)
          : {};
      const isJumbo = promo.isJumbo === true;
      const isStamped = promo.isStamped === true;
      const stampText = typeof promo.stampText === 'string' ? promo.stampText : undefined;

      const dedupeKey = `${cardmarketProductId}:${isJumbo ? 'j' : 's'}:${isStamped ? 't' : 'f'}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      appearances.push({
        cardmarketProductId,
        name: row.name,
        nameFr: row.name_fr,
        categoryName: row.category_name,
        expansionId: toRequiredInt(row.expansion_id),
        releaseDateFr: row.release_date_fr,
        releaseDatePrecision: parsePrecision(row.release_date_precision),
        isJumbo,
        isStamped,
        ...(stampText ? { stampText } : {}),
        sourceUrl: row.source_url,
        imageAvailable: Boolean(row.image_available),
        latestTrendCents: toSafeInt(row.latest_trend_cents),
      });
    }

    return appearances;
  } catch (error) {
    if (isUndefinedTableError(error)) {
      return [];
    }
    throw error;
  }
}

interface UpsertMetadataRecord {
  cardmarketProductId: number;
  market: string;
  variantKey: string;
  pokepediaPageId: number;
  pokepediaRevisionId: number;
  pokepediaTitle: string;
  sourceUrl: string;
  license: string;
  nameFr: string | null;
  nameEn: string | null;
  productType: string | null;
  ean: string | null;
  releaseDateFr: string | null;
  releaseDatePrecision: SealedReleasePrecision;
  expansions: string[];
  boosterCount: number | null;
  boosters: SealedBoosterEntry[];
  promoCards: SealedPromoCardEntry[];
  isFrenchExclusive: boolean;
  hasJumboCard: boolean;
  hasStampedCard: boolean;
  notes: string[];
  matchMethod: string;
  matchConfidence: number;
  contentHash: string;
}

function toUpsertRecord(match: MatchedPokepediaProduct): UpsertMetadataRecord | null {
  if (match.status !== 'certain' || !match.cardmarketProduct) {
    return null;
  }
  const p = match.product;
  return {
    cardmarketProductId: match.cardmarketProduct.cardmarketProductId,
    market: match.market,
    variantKey: match.variantKey,
    pokepediaPageId: p.pokepediaPageId,
    pokepediaRevisionId: p.pokepediaRevisionId,
    pokepediaTitle: p.pokepediaTitle,
    sourceUrl: p.sourceUrl,
    license: p.license,
    nameFr: p.nameFr,
    nameEn: p.nameEn,
    productType: p.productType,
    ean: p.ean,
    releaseDateFr: p.releaseDateFr,
    releaseDatePrecision: p.releaseDatePrecision,
    expansions: p.expansions,
    boosterCount: p.boosterCount,
    boosters: p.boosters,
    promoCards: p.promoCards,
    isFrenchExclusive: p.isFrenchExclusive,
    hasJumboCard: p.hasJumboCard,
    hasStampedCard: p.hasStampedCard,
    notes: p.notes,
    matchMethod: match.method,
    matchConfidence: match.confidence,
    contentHash: computePokepediaContentHash(p),
  };
}

/**
 * Synchronizes Poképédia FR/EU metadata into `public.tcg_sealed_product_metadata`.
 * Uses its own lock (`pokepedia_sync_lock`) in `tcg_sealed_settings` and never mutates
 * Cardmarket product or price tables.
 */
export async function synchronizeSealedPokepedia(
  sql: PostgresSql,
  options: PokepediaSyncOptions = {},
): Promise<PokepediaSyncResult> {
  const now = options.now ?? new Date();
  const runId = randomUUID();
  const lockedUntil = new Date(now.getTime() + POKEPEDIA_LOCK_TTL_MS).toISOString();

  const lockRows = (await sql`
    insert into public.tcg_sealed_settings (key, value)
    values (${POKEPEDIA_LOCK_KEY}, ${JSON.stringify({ runId, lockedUntil })}::jsonb)
    on conflict (key) do update set value = excluded.value
    where (public.tcg_sealed_settings.value->>'lockedUntil') is null
      or (public.tcg_sealed_settings.value->>'lockedUntil')::timestamptz <= now()
    returning key
  `) as unknown as Array<{ key: string }>;

  if (!lockRows[0]) {
    return { status: 'skipped', reason: 'locked' };
  }

  try {
    let existingRows: ExistingMetadataKeyRow[];
    try {
      existingRows = (await sql.query(
        `
        select cardmarket_product_id, pokepedia_page_id, variant_key, pokepedia_revision_id, content_hash
        from public.tcg_sealed_product_metadata
        where source = 'pokepedia'
        `,
      )) as unknown as ExistingMetadataKeyRow[];
    } catch (error) {
      if (isUndefinedTableError(error)) {
        return { status: 'unavailable', reason: 'metadata_table_missing' };
      }
      throw error;
    }

    const existingByPageVariant = new Map<
      string,
      { pokepediaRevisionId: number; contentHash: string }
    >();
    const existingRevisions = new Map<number, number>();

    for (const row of existingRows) {
      const pageId = toRequiredInt(row.pokepedia_page_id);
      const revId = toRequiredInt(row.pokepedia_revision_id);
      existingByPageVariant.set(`${pageId}::${row.variant_key}`, {
        pokepediaRevisionId: revId,
        contentHash: row.content_hash,
      });
      const current = existingRevisions.get(pageId);
      if (current === undefined || revId > current) {
        existingRevisions.set(pageId, revId);
      }
    }

    const cardmarketProducts =
      options.cardmarketProducts ??
      (
        (await sql.query(
          `
          select cardmarket_product_id, name, category_id, category_name, expansion_id
          from public.tcg_sealed_products
          where active = true
          `,
        )) as unknown as CardmarketProductDbRow[]
      ).map((row) => ({
        cardmarketProductId: toRequiredInt(row.cardmarket_product_id),
        name: row.name,
        categoryId: toRequiredInt(row.category_id),
        categoryName: row.category_name,
        expansionId: toRequiredInt(row.expansion_id),
      }));

    const download = await downloadPokepediaSealedCatalog({
      fetchImpl: options.fetchImpl,
      existingRevisions,
      ...(options.politeDelayMs !== undefined ? { politeDelayMs: options.politeDelayMs } : {}),
      ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
      ...(options.baseBackoffMs !== undefined ? { baseBackoffMs: options.baseBackoffMs } : {}),
      ...(options.sleepImpl !== undefined ? { sleepImpl: options.sleepImpl } : {}),
    });

    const summary = matchPokepediaToCardmarket(download.products, cardmarketProducts);

    const recordsToUpsert: UpsertMetadataRecord[] = [];
    for (const matched of summary.certain) {
      const record = toUpsertRecord(matched);
      if (!record) continue;
      const existing = existingByPageVariant.get(
        `${record.pokepediaPageId}::${record.variantKey}`,
      );
      if (
        existing &&
        existing.pokepediaRevisionId === record.pokepediaRevisionId &&
        existing.contentHash === record.contentHash
      ) {
        continue;
      }
      recordsToUpsert.push(record);
    }

    const fetchedAt = now.toISOString();
    let rowsWritten = 0;

    for (let i = 0; i < recordsToUpsert.length; i += UPSERT_BATCH_SIZE) {
      const batch = recordsToUpsert.slice(i, i + UPSERT_BATCH_SIZE);
      const written = (await sql.query(
        `
        insert into public.tcg_sealed_product_metadata (
          cardmarket_product_id, source, market, variant_key,
          pokepedia_page_id, pokepedia_revision_id, pokepedia_title,
          source_url, license, name_fr, name_en, product_type, ean,
          release_date_fr, release_date_precision, expansions,
          booster_count, boosters, promo_cards,
          is_french_exclusive, has_jumbo_card, has_stamped_card,
          notes, match_status, match_method, match_confidence,
          content_hash, matched_at
        )
        select
          r."cardmarketProductId", 'pokepedia', r.market, r."variantKey",
          r."pokepediaPageId", r."pokepediaRevisionId", r."pokepediaTitle",
          r."sourceUrl", r.license, r."nameFr", r."nameEn", r."productType", r.ean,
          r."releaseDateFr", r."releaseDatePrecision", coalesce(r.expansions, '[]'::jsonb),
          r."boosterCount", coalesce(r.boosters, '[]'::jsonb), coalesce(r."promoCards", '[]'::jsonb),
          coalesce(r."isFrenchExclusive", false), coalesce(r."hasJumboCard", false), coalesce(r."hasStampedCard", false),
          coalesce(r.notes, '[]'::jsonb), 'certain', r."matchMethod", r."matchConfidence",
          r."contentHash", $2::timestamptz
        from jsonb_to_recordset($1::jsonb) as r(
          "cardmarketProductId" integer,
          market text,
          "variantKey" text,
          "pokepediaPageId" integer,
          "pokepediaRevisionId" bigint,
          "pokepediaTitle" text,
          "sourceUrl" text,
          license text,
          "nameFr" text,
          "nameEn" text,
          "productType" text,
          ean text,
          "releaseDateFr" text,
          "releaseDatePrecision" text,
          expansions jsonb,
          "boosterCount" integer,
          boosters jsonb,
          "promoCards" jsonb,
          "isFrenchExclusive" boolean,
          "hasJumboCard" boolean,
          "hasStampedCard" boolean,
          notes jsonb,
          "matchMethod" text,
          "matchConfidence" numeric,
          "contentHash" text
        )
        on conflict (cardmarket_product_id, source, market, variant_key) do update set
          pokepedia_page_id = excluded.pokepedia_page_id,
          pokepedia_revision_id = excluded.pokepedia_revision_id,
          pokepedia_title = excluded.pokepedia_title,
          source_url = excluded.source_url,
          license = excluded.license,
          name_fr = excluded.name_fr,
          name_en = excluded.name_en,
          product_type = excluded.product_type,
          ean = excluded.ean,
          release_date_fr = excluded.release_date_fr,
          release_date_precision = excluded.release_date_precision,
          expansions = excluded.expansions,
          booster_count = excluded.booster_count,
          boosters = excluded.boosters,
          promo_cards = excluded.promo_cards,
          is_french_exclusive = excluded.is_french_exclusive,
          has_jumbo_card = excluded.has_jumbo_card,
          has_stamped_card = excluded.has_stamped_card,
          notes = excluded.notes,
          match_status = excluded.match_status,
          match_method = excluded.match_method,
          match_confidence = excluded.match_confidence,
          content_hash = excluded.content_hash,
          matched_at = excluded.matched_at
        where public.tcg_sealed_product_metadata.content_hash is distinct from excluded.content_hash
          or public.tcg_sealed_product_metadata.pokepedia_revision_id is distinct from excluded.pokepedia_revision_id
        returning cardmarket_product_id
        `,
        [JSON.stringify(batch), fetchedAt],
      )) as unknown as Array<{ cardmarket_product_id: number | string }>;
      rowsWritten += written.length;
    }

    // Prune stale rows for deleted/renamed pages or changed pages that no longer match.
    // Guard against partial syncs, fetch errors, or unexpected mass wipes.
    let rowsRemoved = 0;
    const isCompleteSafeListing =
      download.errorCount === 0 &&
      download.isCompleteListing === true &&
      Array.isArray(download.activePageIds) &&
      (download.activePageIds.length >= 100 || existingRows.length < 100);

    if (isCompleteSafeListing) {
      const activePageIdSet = new Set<number>(download.activePageIds!);
      const fetchedPageIds = new Set<number>(download.products.map((p) => p.pokepediaPageId));
      const keptKeys = new Set<string>(
        summary.certain
          .filter((m) => m.cardmarketProduct)
          .map((m) => `${m.cardmarketProduct!.cardmarketProductId}::${m.variantKey}`),
      );

      const staleToDelete: Array<{ cardmarketProductId: number; variantKey: string }> = [];
      for (const row of existingRows) {
        const cmId = toRequiredInt(row.cardmarket_product_id);
        const pageId = toRequiredInt(row.pokepedia_page_id);
        const pairKey = `${cmId}::${row.variant_key}`;

        const pageDeletedOrRenamed = !activePageIdSet.has(pageId);
        const pageRefetchedAndUnmatched = fetchedPageIds.has(pageId) && !keptKeys.has(pairKey);

        if (pageDeletedOrRenamed || pageRefetchedAndUnmatched) {
          staleToDelete.push({ cardmarketProductId: cmId, variantKey: row.variant_key });
        }
      }

      for (let i = 0; i < staleToDelete.length; i += UPSERT_BATCH_SIZE) {
        const batch = staleToDelete.slice(i, i + UPSERT_BATCH_SIZE);
        const deleted = (await sql.query(
          `
          delete from public.tcg_sealed_product_metadata m
          using jsonb_to_recordset($1::jsonb) as r(
            "cardmarketProductId" integer,
            "variantKey" text
          )
          where m.source = 'pokepedia'
            and m.cardmarket_product_id = r."cardmarketProductId"
            and m.variant_key = r."variantKey"
          returning m.cardmarket_product_id
          `,
          [JSON.stringify(batch)],
        )) as unknown as Array<{ cardmarket_product_id: number | string }>;
        rowsRemoved += deleted.length;
      }
    }

    if (rowsWritten > 0 || rowsRemoved > 0) {
      emitPublicCacheInvalidation('sealed_public_market');
    }

    const result: PokepediaSyncResult = {
      status: 'success',
      runId,
      fetchedAt,
      pagesFetched: download.pageCount,
      unchangedPages: download.unchangedPageCount,
      productsParsed: download.products.length,
      certainCount: summary.certainCount,
      ambiguousCount: summary.ambiguousCount,
      unmatchedCount: summary.unmatchedCount,
      rowsWritten,
      rowsRemoved,
      downloadErrors: download.errorCount,
    };

    await sql`
      insert into public.tcg_sealed_settings (key, value)
      values (${POKEPEDIA_LAST_SYNC_KEY}, ${JSON.stringify(result)}::jsonb)
      on conflict (key) do update set value = excluded.value
    `;

    return result;
  } finally {
    try {
      await sql`
        delete from public.tcg_sealed_settings
        where key = ${POKEPEDIA_LOCK_KEY} and value->>'runId' = ${runId}
      `;
    } catch {
      // Lock has a TTL so a cleanup failure cannot block future runs indefinitely.
    }
  }
}

/**
 * Isolated wrapper around `synchronizeSealedPokepedia` that never throws,
 * ensuring Poképédia outages cannot fail the primary Cardmarket sync cron.
 */
export async function runIsolatedPokepediaSync(
  sql: PostgresSql,
  options: PokepediaSyncOptions = {},
): Promise<IsolatedPokepediaSyncResult> {
  try {
    return await synchronizeSealedPokepedia(sql, options);
  } catch (error) {
    return {
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
