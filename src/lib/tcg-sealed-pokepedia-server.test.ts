import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostgresSql } from '@/lib/database/postgres';

const emitPublicCacheInvalidationMock = vi.fn();

vi.mock('@/lib/cache/public-cache-events', () => ({
  emitPublicCacheInvalidation: (...args: unknown[]) =>
    emitPublicCacheInvalidationMock(...args),
}));

import {
  getSealedProductMetadata,
  getSealedProductsByTcgdexCard,
  runIsolatedPokepediaSync,
  synchronizeSealedPokepedia,
} from './tcg-sealed-pokepedia-server';

function makePgError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

function createFakeSql(
  handler: (text: string, values: readonly unknown[]) => Promise<unknown[]>,
): PostgresSql {
  const query = async (text: string, values: readonly unknown[] = []) => handler(text, values);
  const sql = (async (strings: TemplateStringsArray, ...interpolations: unknown[]) => {
    let text = strings[0] ?? '';
    const values: unknown[] = [];
    for (let i = 0; i < interpolations.length; i += 1) {
      values.push(interpolations[i]);
      text += `$${values.length}${strings[i + 1] ?? ''}`;
    }
    return handler(text, values);
  }) as unknown as PostgresSql;

  sql.query = query as PostgresSql['query'];
  sql.unsafe = ((rawSql: string) => ({ text: rawSql })) as PostgresSql['unsafe'];
  sql.transaction = async (callback) => Promise.all(callback(sql));
  return sql;
}

function makeMediaWikiFetch(pages: Array<{ pageid: number; revid: number; title: string; wikitext: string }>): typeof fetch {
  return vi.fn(async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    const list = url.searchParams.get('list');
    const rvprop = url.searchParams.get('rvprop');

    if (list === 'embeddedin') {
      return new Response(
        JSON.stringify({
          query: {
            embeddedin: pages.map((p) => ({ pageid: p.pageid, title: p.title })),
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (rvprop === 'ids') {
      return new Response(
        JSON.stringify({
          query: {
            pages: pages.map((p) => ({
              pageid: p.pageid,
              title: p.title,
              revisions: [{ revid: p.revid }],
            })),
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response(
      JSON.stringify({
        query: {
          pages: pages.map((p) => ({
            pageid: p.pageid,
            title: p.title,
            revisions: [
              {
                revid: p.revid,
                timestamp: '2026-12-01T10:00:00Z',
                slots: { main: { content: p.wikitext } },
              },
            ],
          })),
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as unknown as typeof fetch;
}

const ETB_WIKITEXT = `{{Infobox Produit JCC
| nom = Coffret Dresseur d'élite Écarlate et Violet - 151
| nomEn = Scarlet & Violet 151 Elite Trainer Box
| type = Coffret
| ean = 0820650557040
| date-france = 22 septembre 2023
| extension = Écarlate et Violet 151
| nombre de boosters = 9
}}
== Contenu ==
* 9 boosters de l'extension [[Écarlate et Violet 151]]
== Cartes promo ==
* {{Carte JCC|Ronflex (Promo SVP 051)}}
`;

const UNMATCHED_WIKITEXT = `{{Infobox Produit JCC
| nom = Coffret Mystère Introuvable
| nomEn = Mystery Unmatched Box XYZ
| type = Coffret
}}
`;

const AMBIGUOUS_WIKITEXT = `{{Infobox Produit JCC
| nom = Duplicate Box FR
| nomEn = Duplicate Test Box
| type = Coffret
}}
`;

describe('tcg-sealed-pokepedia-server', () => {
  beforeEach(() => {
    emitPublicCacheInvalidationMock.mockReset();
  });

  it('maps database row to SealedProductMetadata', async () => {
    const sql = createFakeSql(async () => [
      {
        cardmarket_product_id: 720001,
        source: 'pokepedia',
        market: 'FR',
        variant_key: 'default',
        pokepedia_page_id: 101,
        pokepedia_revision_id: 5001,
        pokepedia_title: 'Coffret Dresseur d’élite 151',
        source_url: 'https://www.pokepedia.fr/Coffret_151',
        license: 'CC BY-NC-SA 3.0',
        name_fr: 'Coffret 151',
        name_en: 'Scarlet & Violet 151 Elite Trainer Box',
        product_type: 'Coffret',
        ean: '0820650557040',
        release_date_fr: '2023-09-22',
        release_date_precision: 'day',
        expansions: ['Écarlate et Violet 151'],
        booster_count: 9,
        boosters: [{ setNameFr: 'Écarlate et Violet 151', count: 9 }],
        promo_cards: [{ name: 'Ronflex', setCode: 'SVP', cardNumber: '051', isJumbo: false, isStamped: true, stampText: "Logo de l'extension" }],
        is_french_exclusive: false,
        has_jumbo_card: false,
        has_stamped_card: true,
        notes: [],
        match_status: 'certain',
        match_method: 'exact-en-name',
        match_confidence: '0.960',
        matched_at: '2026-12-20T00:00:00.000Z',
        updated_at: '2026-12-20T00:00:00.000Z',
      },
    ]);

    const metadata = await getSealedProductMetadata(sql, 720001);
    expect(metadata).not.toBeNull();
    expect(metadata?.cardmarketProductId).toBe(720001);
    expect(metadata?.source).toBe('pokepedia');
    expect(metadata?.license).toBe('CC BY-NC-SA 3.0');
    expect(metadata?.releaseDateFr).toBe('2023-09-22');
    expect(metadata?.releaseDatePrecision).toBe('day');
    expect(metadata?.boosterCount).toBe(9);
    expect(metadata?.hasStampedCard).toBe(true);
    expect(metadata?.matchConfidence).toBe(0.96);
    expect(metadata?.promoCards).toHaveLength(1);
  });

  it('returns null cleanly when metadata table does not exist (42P01)', async () => {
    const sql = createFakeSql(async () => {
      throw makePgError('42P01', 'relation "public.tcg_sealed_product_metadata" does not exist');
    });

    const result = await getSealedProductMetadata(sql, 720001);
    expect(result).toBeNull();
  });

  it('matches promo appearances strictly and preserves jumbo/stamped metadata', async () => {
    let capturedSql = '';
    let capturedParams: readonly unknown[] = [];
    const sql = createFakeSql(async (text, values) => {
      capturedSql = text;
      capturedParams = values;
      return [
        {
          cardmarket_product_id: 895577,
          name: '30th Anniversary Day Ultra-Premium Collection',
          name_fr: 'Collection Ultra-Premium 30e Anniversaire Journée',
          category_name: 'Box Set',
          expansion_id: 9999,
          release_date_fr: '2026-11-06',
          release_date_precision: 'day',
          source_url: 'https://www.pokepedia.fr/Collection_Ultra-Premium_30e_Anniversaire_Journ%C3%A9e',
          image_available: true,
          latest_trend_cents: '18999',
          matched_promo: {
            name: 'Mentali-ex',
            setCode: 'ME',
            cardNumber: '108',
            isJumbo: true,
            isStamped: true,
            stampText: '30e Anniversaire',
          },
        },
        {
          cardmarket_product_id: 895578,
          name: 'Sample Mini Tin',
          name_fr: null,
          category_name: 'Tins',
          expansion_id: 9999,
          release_date_fr: '2026-11-01',
          release_date_precision: 'day',
          source_url: 'https://www.pokepedia.fr/Sample_Mini_Tin',
          image_available: null,
          latest_trend_cents: null,
          matched_promo: {
            name: 'Mentali-ex',
            setCode: 'ME',
            cardNumber: '108',
            isJumbo: false,
            isStamped: false,
          },
        },
      ];
    });

    const products = await getSealedProductsByTcgdexCard(sql, {
      tcgdexCardId: 'me-108',
      setCode: 'me',
      cardNumber: '0108',
    });

    expect(capturedSql).toContain('left join lateral');
    expect(capturedSql).toContain('p.image_available');
    expect(capturedSql).toContain('latest_price.trend_cents as latest_trend_cents');
    expect(capturedParams).toEqual(['me-108', true, 'me', '108']);
    expect(products).toHaveLength(2);
    expect(products[0]).toEqual({
      cardmarketProductId: 895577,
      name: '30th Anniversary Day Ultra-Premium Collection',
      nameFr: 'Collection Ultra-Premium 30e Anniversaire Journée',
      categoryName: 'Box Set',
      expansionId: 9999,
      releaseDateFr: '2026-11-06',
      releaseDatePrecision: 'day',
      isJumbo: true,
      isStamped: true,
      stampText: '30e Anniversaire',
      sourceUrl: 'https://www.pokepedia.fr/Collection_Ultra-Premium_30e_Anniversaire_Journ%C3%A9e',
      imageAvailable: true,
      latestTrendCents: 18999,
    });
    expect(products[1]?.imageAvailable).toBe(false);
    expect(products[1]?.latestTrendCents).toBeNull();
  });

  it('returns empty array on 42P01 in getSealedProductsByTcgdexCard', async () => {
    const sql = createFakeSql(async () => {
      throw makePgError('42P01', 'relation does not exist');
    });

    expect(await getSealedProductsByTcgdexCard(sql, { tcgdexCardId: 'sv1-1' })).toEqual([]);
  });

  it('skips synchronization when pokepedia_sync_lock is held', async () => {
    const sql = createFakeSql(async (text) => {
      if (text.includes('pokepedia_sync_lock') && text.includes('insert into')) {
        return [];
      }
      return [];
    });

    const res = await synchronizeSealedPokepedia(sql);
    expect(res).toEqual({ status: 'skipped', reason: 'locked' });
    expect(emitPublicCacheInvalidationMock).not.toHaveBeenCalled();
  });

  it('writes only certain matches and is idempotent on second run without invalidating cache', async () => {
    const stored = new Map<string, {
      cardmarketProductId: number;
      pokepediaPageId: number;
      variantKey: string;
      pokepediaRevisionId: number;
      contentHash: string;
    }>();

    const sql = createFakeSql(async (text, values) => {
      if (text.includes('insert into public.tcg_sealed_settings') && values[0] === 'pokepedia_sync_lock') {
        return [{ key: 'pokepedia_sync_lock' }];
      }
      if (text.includes('select cardmarket_product_id, pokepedia_page_id, variant_key, pokepedia_revision_id, content_hash')) {
        return [...stored.values()].map((r) => ({
          cardmarket_product_id: r.cardmarketProductId,
          pokepedia_page_id: r.pokepediaPageId,
          variant_key: r.variantKey,
          pokepedia_revision_id: r.pokepediaRevisionId,
          content_hash: r.contentHash,
        }));
      }
      if (text.includes('insert into public.tcg_sealed_product_metadata')) {
        const rows = JSON.parse(String(values[0])) as Array<{
          cardmarketProductId: number;
          pokepediaPageId: number;
          variantKey: string;
          pokepediaRevisionId: number;
          contentHash: string;
        }>;
        const written: Array<{ cardmarket_product_id: number }> = [];
        for (const r of rows) {
          const key = `${r.pokepediaPageId}::${r.variantKey}`;
          const prev = stored.get(key);
          if (
            !prev ||
            prev.contentHash !== r.contentHash ||
            prev.pokepediaRevisionId !== r.pokepediaRevisionId
          ) {
            stored.set(key, r);
            written.push({ cardmarket_product_id: r.cardmarketProductId });
          }
        }
        return written;
      }
      return [];
    });

    const cardmarketProducts = [
      {
        cardmarketProductId: 720001,
        name: 'Scarlet & Violet 151 Elite Trainer Box',
        categoryId: 1016,
        categoryName: 'Elite Trainer Box',
        expansionId: 5000,
      },
      {
        cardmarketProductId: 800001,
        name: 'Duplicate Test Box',
        categoryId: 1015,
        categoryName: 'Box Set',
        expansionId: 5001,
      },
      {
        cardmarketProductId: 800002,
        name: 'Duplicate Test Box',
        categoryId: 1015,
        categoryName: 'Box Set',
        expansionId: 5001,
      },
    ];

    const fetchImpl = makeMediaWikiFetch([
      { pageid: 101, revid: 5001, title: 'ETB 151', wikitext: ETB_WIKITEXT },
      { pageid: 102, revid: 5002, title: 'Mystery Box', wikitext: UNMATCHED_WIKITEXT },
      { pageid: 103, revid: 5003, title: 'Duplicate Box', wikitext: AMBIGUOUS_WIKITEXT },
    ]);

    const first = await synchronizeSealedPokepedia(sql, {
      now: new Date('2026-12-20T12:00:00Z'),
      fetchImpl,
      cardmarketProducts,
      politeDelayMs: 0,
    });

    expect(first.status).toBe('success');
    if (first.status === 'success') {
      expect(first.certainCount).toBe(1);
      expect(first.ambiguousCount).toBe(1);
      expect(first.unmatchedCount).toBe(1);
      expect(first.rowsWritten).toBe(1);
    }
    expect(stored.size).toBe(1);
    expect([...stored.values()][0]?.cardmarketProductId).toBe(720001);
    expect(emitPublicCacheInvalidationMock).toHaveBeenCalledTimes(1);

    emitPublicCacheInvalidationMock.mockReset();

    const second = await synchronizeSealedPokepedia(sql, {
      now: new Date('2026-12-20T13:00:00Z'),
      fetchImpl,
      cardmarketProducts,
      politeDelayMs: 0,
    });

    expect(second.status).toBe('success');
    if (second.status === 'success') {
      expect(second.unchangedPages).toBe(1);
      expect(second.rowsWritten).toBe(0);
    }
    expect(emitPublicCacheInvalidationMock).not.toHaveBeenCalled();
  });

  it('catches network/5xx/429 failures in runIsolatedPokepediaSync without throwing', async () => {
    const sql = createFakeSql(async (text, values) => {
      if (text.includes('insert into public.tcg_sealed_settings') && values[0] === 'pokepedia_sync_lock') {
        return [{ key: 'pokepedia_sync_lock' }];
      }
      if (text.includes('select pokepedia_page_id')) {
        return [];
      }
      return [];
    });

    const failingFetch = vi.fn(async () => new Response('Rate limited', { status: 429 })) as unknown as typeof fetch;

    const result = await runIsolatedPokepediaSync(sql, {
      fetchImpl: failingFetch,
      cardmarketProducts: [],
      maxRetries: 0,
      politeDelayMs: 0,
      baseBackoffMs: 0,
      sleepImpl: async () => {},
    });

    expect(result.status).toBe('failed');
    if (result.status === 'failed') {
      expect(result.error).toContain('429');
    }
  });

  it('prunes deleted or renamed Poképédia pages and invalidates caches on removal', async () => {
    const deletedBatches: Array<Array<{ cardmarketProductId: number; variantKey: string }>> = [];
    const sql = createFakeSql(async (text, values) => {
      if (text.includes('insert into public.tcg_sealed_settings') && values[0] === 'pokepedia_sync_lock') {
        return [{ key: 'pokepedia_sync_lock' }];
      }
      if (text.includes('select cardmarket_product_id, pokepedia_page_id')) {
        return [
          {
            cardmarket_product_id: 720001,
            pokepedia_page_id: 101,
            variant_key: 'default',
            pokepedia_revision_id: 5001,
            content_hash: 'existing-hash',
          },
          {
            cardmarket_product_id: 720002,
            pokepedia_page_id: 999, // deleted/renamed remotely
            variant_key: 'default',
            pokepedia_revision_id: 4000,
            content_hash: 'stale-hash',
          },
        ];
      }
      if (text.includes('delete from public.tcg_sealed_product_metadata')) {
        const batch = JSON.parse(String(values[0])) as Array<{ cardmarketProductId: number; variantKey: string }>;
        deletedBatches.push(batch);
        return batch.map((b) => ({ cardmarket_product_id: b.cardmarketProductId }));
      }
      return [];
    });

    // Only page 101 exists remotely now (page 999 is gone)
    const fetchImpl = makeMediaWikiFetch([
      { pageid: 101, revid: 5001, title: 'ETB 151', wikitext: ETB_WIKITEXT },
    ]);

    const res = await synchronizeSealedPokepedia(sql, {
      now: new Date('2026-12-20T14:00:00Z'),
      fetchImpl,
      cardmarketProducts: [],
      politeDelayMs: 0,
    });

    expect(res.status).toBe('success');
    if (res.status === 'success') {
      expect(res.rowsWritten).toBe(0);
      expect(res.rowsRemoved).toBe(1);
    }
    expect(deletedBatches).toEqual([[{ cardmarketProductId: 720002, variantKey: 'default' }]]);
    expect(emitPublicCacheInvalidationMock).toHaveBeenCalledWith('sealed_public_market');
  });

  it('guards against mass wipe when existing table is large and remote listing drops below 100', async () => {
    let deleteCalled = false;
    const sql = createFakeSql(async (text, values) => {
      if (text.includes('insert into public.tcg_sealed_settings') && values[0] === 'pokepedia_sync_lock') {
        return [{ key: 'pokepedia_sync_lock' }];
      }
      if (text.includes('select cardmarket_product_id, pokepedia_page_id')) {
        return Array.from({ length: 120 }, (_, i) => ({
          cardmarket_product_id: 700000 + i,
          pokepedia_page_id: 1000 + i,
          variant_key: 'default',
          pokepedia_revision_id: 1,
          content_hash: `hash-${i}`,
        }));
      }
      if (text.includes('delete from public.tcg_sealed_product_metadata')) {
        deleteCalled = true;
        return [];
      }
      return [];
    });

    const fetchImpl = makeMediaWikiFetch([
      { pageid: 1000, revid: 1, title: 'ETB 151', wikitext: ETB_WIKITEXT },
    ]);

    const res = await synchronizeSealedPokepedia(sql, {
      now: new Date('2026-12-20T15:00:00Z'),
      fetchImpl,
      cardmarketProducts: [],
      politeDelayMs: 0,
    });

    expect(res.status).toBe('success');
    if (res.status === 'success') {
      expect(res.rowsRemoved).toBe(0);
    }
    expect(deleteCalled).toBe(false);
    expect(emitPublicCacheInvalidationMock).not.toHaveBeenCalled();
  });
});
