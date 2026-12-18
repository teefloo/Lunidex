import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SealedPriceSnapshot, SealedProduct, SealedTransaction } from '@primedex/core';
import type { PostgresSql } from '@/lib/database/postgres';
import {
  getSealedOverview,
  getSealedPortfolioDaily,
  getSealedTransaction,
  getSealedTransactionPage,
  normalizeSealedDraft,
  mutateSealedTransaction,
  searchPublicSealedCatalogue,
  getPublicSealedProduct,
  SealedConflictError,
  SealedServerError,
  sealedExportCsv,
  summarizeSealedProductDetail,
} from './tcg-sealed-server';

const detailProduct = (cardmarketProductId: number, name: string): SealedProduct => ({
  cardmarketProductId,
  name,
  categoryId: 53,
  categoryName: 'Display',
  expansionId: 1,
  cardmarketUrl: `https://example.test/${cardmarketProductId}`,
  imageAvailable: false,
  sourceAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z',
  active: true,
});

const detailTransaction = (overrides: Partial<SealedTransaction>): SealedTransaction => ({
  id: 'detail-transaction',
  revision: 1,
  kind: 'buy',
  cardmarketProductId: 100,
  language: 'fr',
  date: '2026-09-01',
  quantity: 1,
  unitPriceCents: 1_000,
  feesCents: 0,
  shippingCents: 0,
  discountCents: 0,
  paymentFeesCents: 0,
  otherCostsCents: 0,
  platform: '',
  counterparty: '',
  notes: '',
  storage: '',
  allocationMethod: 'fifo',
  selections: [],
  createdAt: '2026-09-01T10:00:00.000Z',
  updatedAt: '2026-09-01T10:00:00.000Z',
  voided: false,
  ...overrides,
});

const detailPrice = (cardmarketProductId: number): SealedPriceSnapshot => ({
  cardmarketProductId,
  day: '2026-09-02',
  sourceAt: '2026-09-02T06:00:00.000Z',
  fetchedAt: '2026-09-02T07:00:00.000Z',
  metrics: {
    avgCents: 2_000,
    lowCents: 2_000,
    trendCents: 2_000,
    avg1Cents: 2_000,
    avg7Cents: 2_000,
    avg30Cents: 2_000,
  },
});

type TestSql = {
  (strings: TemplateStringsArray, ...values: unknown[]): Promise<unknown[]>;
  query: (query: string, params: unknown[]) => Promise<unknown[]>;
  transaction: (callback: (tx: PostgresSql) => unknown[]) => Promise<unknown[][]>;
};

function createOverviewSql(dailyRows: unknown[] = []) {
  const statements: string[] = [];
  const sql = (async (strings: TemplateStringsArray) => {
    const statement = strings.join('?');
    statements.push(statement);
    if (statement.includes('select day::text, data')) return dailyRows;
    return [];
  }) as unknown as TestSql;
  sql.query = async () => [];
  sql.transaction = async (callback) => {
    const tx = (async () => []) as unknown as PostgresSql;
    callback(tx);
    return [[], [{ revision: 0 }]];
  };
  return { sql: sql as unknown as PostgresSql, statements };
}

const validDailyPoint = {
  day: '2026-09-19',
  units: 0,
  costCents: 0,
  valueCents: 0,
  latentCents: 0,
  realizedCents: 0,
  totalCents: 0,
  spentCents: 0,
  grossSalesCents: 0,
  netSalesCents: 0,
  buyFeesCents: 0,
  sellFeesCents: 0,
  bought: 0,
  sold: 0,
  exchangeIn: 0,
  exchangeOut: 0,
  distinct: 0,
  missingPrices: 0,
  roi: null,
  cashFlowCents: 0,
  soldCostCents: 0,
  averageEntryCents: null,
  averageExitCents: null,
  holdingDays: null,
  winningSales: null,
  losingSales: null,
  profitPerSoldUnitCents: null,
  sellThrough: null,
};

afterEach(() => {
  vi.useRealTimers();
});

describe('sealed portfolio daily overview', () => {
  it('records the consulted current day even when there is no price snapshot', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-20T12:00:00.000Z'));
    const { sql, statements } = createOverviewSql();

    const overview = await getSealedOverview(sql, '00000000-0000-4000-8000-000000000001');

    expect(overview.history).toEqual([expect.objectContaining({ day: '2026-09-20', units: 0, valueCents: 0 })]);
    expect(statements.some((statement) => statement.includes('insert into public.tcg_sealed_portfolio_daily'))).toBe(true);
  });

  it('reads only valid daily rows and avoids casting the open-ended sentinel date', async () => {
    const dailyRows = [
      { day: '2026-09-19', data: validDailyPoint },
      { day: '2026-09-20', data: { day: '2026-09-20' } },
    ];
    const { sql, statements } = createOverviewSql(dailyRows);

    const allDays = await getSealedPortfolioDaily(sql, '00000000-0000-4000-8000-000000000001', '0000-01-01', '2026-09-20');

    expect(allDays).toEqual([validDailyPoint]);
    expect(statements[0]).toContain('day <=');
    expect(statements[0]).not.toContain('day >=');

    statements.length = 0;
    await getSealedPortfolioDaily(sql, '00000000-0000-4000-8000-000000000001', '2026-09-01', '2026-09-20');
    expect(statements[0]).toContain('day >=');
    expect(statements[0]).toContain('day <=');
  });

  it('merges persisted prior days while preferring the current calculation', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-20T12:00:00.000Z'));
    const { sql } = createOverviewSql([
      { day: '2026-09-19', data: validDailyPoint },
      { day: '2026-09-20', data: { ...validDailyPoint, day: '2026-09-20', valueCents: 9_999 } },
    ]);

    const overview = await getSealedOverview(sql, '00000000-0000-4000-8000-000000000001');

    expect(overview.history.map((point) => point.day)).toEqual(['2026-09-19', '2026-09-20']);
    expect(overview.history.find((point) => point.day === '2026-09-20')?.valueCents).toBe(0);
  });

  it('short-circuits replay and skips cache writes when today is already cached for the current revisions', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-20T12:00:00.000Z'));
    const cachedToday = { ...validDailyPoint, day: '2026-09-20', valueCents: 0 };
    const { sql, statements } = createOverviewSql([
      { day: '2026-09-19', data: validDailyPoint, transaction_revision: 0, price_revision: 0 },
      { day: '2026-09-20', data: cachedToday, transaction_revision: 0, price_revision: 0 },
    ]);

    const overview = await getSealedOverview(sql, '00000000-0000-4000-8000-000000000001');

    expect(overview.history).toEqual([validDailyPoint, cachedToday]);
    expect(statements.some((statement) => statement.includes('insert into public.tcg_sealed_portfolio_daily'))).toBe(false);
    expect(statements.filter((statement) => statement.includes('from public.tcg_sealed_portfolio_daily'))).toHaveLength(1);
  });
});

describe('public sealed catalogue search', () => {
  it('defaults to newest-first release dates when no sort is provided', async () => {
    const statements: string[] = [];
    const sql = { query: async (query: string) => {
      statements.push(query);
      return [];
    } } as unknown as PostgresSql;

    await searchPublicSealedCatalogue(sql, '', 0, 24, {});

    expect(statements[0]).toContain('coalesce(product_release.release_end, expansion_release.release_end) desc nulls last');
    expect(statements[0]).toContain("('expansion', 5402, '2023-09-22'::date, '2023-09-22'::date)");
  });

  it('preserves all 150 Unicode characters when bounding a query', async () => {
    const statements: Array<{ query: string; params: unknown[] }> = [];
    const sql = {
      query: async (query: string, params: unknown[]) => {
        statements.push({ query, params });
        return [];
      },
    } as unknown as PostgresSql;

    await searchPublicSealedCatalogue(sql, '𐐀'.repeat(150), 0);

    expect(statements[0]?.params[1]).toBe('𐐨'.repeat(150));
  });

  it('binds category and expansion filters and computes medians from positive recent prices', async () => {
    const statements: Array<{ query: string; params: unknown[] }> = [];
    const sql = { query: async (query: string, params: unknown[]) => {
      statements.push({ query, params });
      return statements.length === 2 ? [{ count: 3, priced_count: 2, median_cents: 1250 }] : [];
    } } as unknown as PostgresSql;

    const result = await searchPublicSealedCatalogue(sql, 'box', 1, 24, { category: 53, expansion: 6569 });
    expect(statements[0]?.params).toEqual([[53], 'box', 6569, 24, 24]);
    expect(statements[1]?.query).toContain('percentile_cont(0.5)');
    const latestPriceQueries = statements.filter((statement) => statement.query.includes('order by cardmarket_product_id, source_at desc'));
    expect(latestPriceQueries).toHaveLength(3);
    expect(latestPriceQueries.every((statement) => {
      const wherePosition = statement.query.indexOf('where source_at >= now()');
      const positivePricePosition = statement.query.indexOf('and trend_cents > 0', wherePosition);
      const orderingPosition = statement.query.indexOf('order by cardmarket_product_id, source_at desc', wherePosition);
      return wherePosition >= 0 && positivePricePosition > wherePosition && positivePricePosition < orderingPosition;
    })).toBe(true);
    expect(statements.map((statement) => statement.query).join(' ')).not.toMatch(/tcg_sealed_(aliases|transactions|portfolio)/);
    expect(result).toMatchObject({ total: 3, pricedCount: 2, medianCents: 1250 });
  });

  it('filters and sorts by fresh Cardmarket trend prices before applying the page window', async () => {
    const statements: Array<{ query: string; params: unknown[] }> = [];
    const sql = { query: async (query: string, params: unknown[]) => {
      statements.push({ query, params });
      return [];
    } } as unknown as PostgresSql;

    await searchPublicSealedCatalogue(sql, '', 2, 24, {
      sort: 'price-desc', minPriceCents: 1000, maxPriceCents: 9000, pricedOnly: true,
    });

    expect(statements[0]?.query).toContain('latest.trend_cents desc nulls last, p.name asc, p.cardmarket_product_id asc');
    expect(statements[0]?.query).toContain("source_at >= now() - interval '3 days'");
    expect(statements[0]?.query).toContain('latest.trend_cents is not null');
    expect(statements[0]?.query).toContain('latest.trend_cents >= $2');
    expect(statements[0]?.query).toContain('latest.trend_cents <= $3');
    expect(statements[0]?.params).toEqual([[52, 53, 54, 1013, 1014, 1015, 1016, 1083, 1654], 1000, 9000, 24, 48]);
    expect(statements[1]?.params).toEqual([[52, 53, 54, 1013, 1014, 1015, 1016, 1083, 1654], 1000, 9000]);
  });

  it.each([
    ['release-newest', 'coalesce(product_release.release_end, expansion_release.release_end) desc nulls last, coalesce(product_release.release_start, expansion_release.release_start) desc nulls last'],
    ['release-oldest', 'coalesce(product_release.release_start, expansion_release.release_start) asc nulls last, coalesce(product_release.release_end, expansion_release.release_end) asc nulls last'],
  ] as const)('sorts %s by verified dates before applying pagination', async (sort, orderBy) => {
    const statements: Array<{ query: string; params: unknown[] }> = [];
    const sql = { query: async (query: string, params: unknown[]) => {
      statements.push({ query, params });
      return [];
    } } as unknown as PostgresSql;

    await searchPublicSealedCatalogue(sql, '', 3, 24, { sort });

    const listingQuery = statements[0]?.query ?? '';
    expect(listingQuery).toContain('release_dates(kind, catalogue_id, release_start, release_end)');
    expect(listingQuery).toContain("('expansion', 5402, '2023-09-22'::date, '2023-09-22'::date)");
    expect(listingQuery).toContain(orderBy);
    const outerOrderStart = listingQuery.lastIndexOf('\n      order by');
    const limitStart = listingQuery.indexOf('\n      limit');
    expect(outerOrderStart).toBeGreaterThan(0);
    expect(outerOrderStart).toBeLessThan(limitStart);
    expect(listingQuery.slice(outerOrderStart, limitStart)).toContain(orderBy);
    expect(listingQuery.slice(outerOrderStart, limitStart)).not.toMatch(/source_at|updated_at/);
    expect(statements[0]?.params).toEqual([[52, 53, 54, 1013, 1014, 1015, 1016, 1083, 1654], 24, 72]);
  });

  it('searches reviewed expansion names through their source IDs', async () => {
    const statements: Array<{ query: string; params: unknown[] }> = [];
    const sql = { query: async (query: string, params: unknown[]) => {
      statements.push({ query, params });
      return [];
    } } as unknown as PostgresSql;

    await searchPublicSealedCatalogue(sql, 'Écarlate et Violet – 151', 0);

    expect(statements[0]?.params).toEqual([[52, 53, 54, 1013, 1014, 1015, 1016, 1083, 1654], 5402, 24, 0]);
    expect(statements[0]?.query).toContain('p.expansion_id = $2');
  });

  it('returns only active catalogue expansion IDs for the searchable filter', async () => {
    const statements: Array<{ query: string; params: unknown[] }> = [];
    const sql = { query: async (query: string, params: unknown[]) => {
      statements.push({ query, params });
      return query.includes('group by expansion_id') ? [{ expansion_id: 6569, product_count: 4 }] : [];
    } } as unknown as PostgresSql;

    const result = await searchPublicSealedCatalogue(sql, '', 0);

    expect(result.expansions).toEqual([{ id: 6569, productCount: 4 }]);
    const query = statements.find((statement) => statement.query.includes('group by expansion_id'));
    expect(query?.query).toContain('where active = true');
    expect(query?.params).toEqual([[52, 53, 54, 1013, 1014, 1015, 1016, 1083, 1654]]);
  });

  it('returns latest price snapshot inline from the rows query without running a 35-day snapshot fetch', async () => {
    const statements: string[] = [];
    const sql = { query: async (query: string) => {
      statements.push(query);
      if (query.includes('latest_source_at')) {
        return [{
          cardmarket_product_id: 9001, name: 'Test ETB', category_id: 52, category_name: 'Elite Trainer Box',
          expansion_id: 6569, cardmarket_url: '', image_available: false,
          source_at: '2026-09-01T00:00:00.000Z', updated_at: '2026-09-01T00:00:00.000Z', active: true, alias: null,
          latest_day: '2026-09-01', latest_source_at: '2026-09-01T10:00:00.000Z', latest_fetched_at: '2026-09-01T10:05:00.000Z',
          latest_avg_cents: 5000, latest_low_cents: 4500, latest_trend_cents: 4900,
          latest_avg1_cents: 4800, latest_avg7_cents: 4950, latest_avg30_cents: 5100,
        }];
      }
      return [];
    } } as unknown as PostgresSql;

    const result = await searchPublicSealedCatalogue(sql, '', 0, 24, {});

    expect(result.prices).toEqual([{
      cardmarketProductId: 9001,
      day: '2026-09-01',
      sourceAt: '2026-09-01T10:00:00.000Z',
      fetchedAt: '2026-09-01T10:05:00.000Z',
      metrics: {
        avgCents: 5000,
        lowCents: 4500,
        trendCents: 4900,
        avg1Cents: 4800,
        avg7Cents: 4950,
        avg30Cents: 5100,
      },
    }]);
    expect(statements.some((query) => query.includes('where cardmarket_product_id = any($1::int[])'))).toBe(false);
  });

  it('uses only global catalogue and snapshot tables for public detail', async () => {
    const statements: string[] = [];
    const sql = { query: async (query: string) => {
      statements.push(query);
      return statements.length === 1 ? [{
        cardmarket_product_id: 12, name: 'Test box', category_id: 53, category_name: 'Display',
        expansion_id: 6569, cardmarket_url: '', image_available: false,
        source_at: '2026-09-01', updated_at: '2026-09-01', active: true, alias: null,
      }] : [];
    } } as unknown as PostgresSql;

    const result = await getPublicSealedProduct(sql, 12);
    expect(result.product.name).toBe('Test box');
    expect(result.product.alias).toBeUndefined();
    expect(result.prices).toEqual([]);
    expect(statements[1]).toContain("source_at >= ($2::date::timestamp at time zone 'UTC')");
    expect(statements[1]).toContain('order by source_at asc');
    expect(statements.join(' ')).not.toMatch(/tcg_sealed_(aliases|transactions|portfolio)/);
  });
});

describe('sealed exchange server boundary', () => {
  it('replays the source purchase when loading a received exchange product detail', () => {
    const buy = detailTransaction({ id: 'source-buy' });
    const exchange = detailTransaction({
      id: 'received-exchange',
      kind: 'exchange',
      cardmarketProductId: 200,
      language: 'en',
      unitPriceCents: 0,
      exchangeGive: { cardmarketProductId: 100, language: 'fr', quantity: 1 },
    });

    const summary = summarizeSealedProductDetail(
      [buy, exchange],
      [detailProduct(100, 'Given Display'), detailProduct(200, 'Received Display')],
      [detailPrice(200)],
      200,
      '2026-09-02',
    );

    expect(summary.positions).toEqual(expect.arrayContaining([
      expect.objectContaining({ cardmarketProductId: 200, quantity: 1, costCents: 1_000, valueCents: 2_000 }),
    ]));
    expect(summary.positions).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ cardmarketProductId: 100 }),
    ]));
  });

  it('normalizes an exchange with zero monetary fields and default language', () => {
    expect(normalizeSealedDraft({
      kind: 'exchange',
      cardmarketProductId: 200,
      quantity: 1,
      date: '2026-09-10',
      exchangeGive: { cardmarketProductId: 100, language: 'fr', quantity: 1 },
      exchangeGives: [{ cardmarketProductId: 100, language: 'fr', quantity: 1, selections: [] }],
    })).toMatchObject({
      kind: 'exchange',
      language: 'unknown',
      unitPriceCents: 0,
      feesCents: 0,
      shippingCents: 0,
      discountCents: 0,
      paymentFeesCents: 0,
      otherCostsCents: 0,
      exchangeGive: { cardmarketProductId: 100, language: 'fr', quantity: 1 },
    });
  });

  it('normalizes multi-product legs without requiring the legacy single-leg field', () => {
    expect(normalizeSealedDraft({
      kind: 'exchange',
      cardmarketProductId: 818574,
      language: 'fr',
      quantity: 1,
      date: '2026-12-04',
      exchangeGives: [
        { cardmarketProductId: 895551, language: 'fr', quantity: 1, selections: [] },
        { cardmarketProductId: 895560, language: 'fr', quantity: 2, selections: [] },
      ],
    })).toMatchObject({
      exchangeGive: { cardmarketProductId: 895551, language: 'fr', quantity: 1 },
      exchangeGives: [
        { cardmarketProductId: 895551, language: 'fr', quantity: 1, selections: [] },
        { cardmarketProductId: 895560, language: 'fr', quantity: 2, selections: [] },
      ],
    });
  });

  it('rejects nonzero exchange money or an incomplete give leg', () => {
    expect(() => normalizeSealedDraft({
      kind: 'exchange',
      cardmarketProductId: 200,
      quantity: 1,
      date: '2026-09-10',
      unitPriceCents: 1,
      exchangeGive: { cardmarketProductId: 100, language: 'fr', quantity: 1 },
    })).toThrow(SealedServerError);

    expect(() => normalizeSealedDraft({
      kind: 'exchange',
      cardmarketProductId: 200,
      quantity: 1,
      date: '2026-09-10',
    })).toThrow(SealedServerError);
  });
});

describe('sealed exchange export', () => {
  it('exports received and given product details without removing existing columns', () => {
    const exported = {
      transactions: [{
        id: '6ba7b810-9dad-41d1-80b4-00c04fd430c8',
        kind: 'exchange',
        cardmarketProductId: 200,
        date: '2026-09-01',
        language: 'en',
        quantity: 1,
        unitPriceCents: 0,
        feesCents: 0,
        shippingCents: 0,
        discountCents: 0,
        paymentFeesCents: 0,
        otherCostsCents: 0,
        allocationMethod: 'fifo',
        voided: false,
        notes: '',
        exchangeGive: { cardmarketProductId: 100, language: 'fr', quantity: 1 },
      }],
    } as Parameters<typeof sealedExportCsv>[0];

    const csv = sealedExportCsv(exported);

    expect(csv).toContain('"id"');
    expect(csv).toContain('"exchange_give_product_id"');
    expect(csv).toContain('"exchange_give_language"');
    expect(csv).toContain('"exchange_give_quantity"');
    expect(csv).toContain('"exchange_gives"');
    expect(csv).toContain('"100","fr","1"');
    expect(csv).toContain('""cardmarketProductId"":100');
  });

  it('exports every outgoing leg with its exact lot allocations and basis', () => {
    const exported = {
      transactions: [{
        id: '6ba7b810-9dad-41d1-80b4-00c04fd430c8',
        kind: 'exchange',
        cardmarketProductId: 300,
        date: '2026-12-04',
        language: 'fr',
        quantity: 1,
        unitPriceCents: 0,
        feesCents: 0,
        shippingCents: 0,
        discountCents: 0,
        paymentFeesCents: 0,
        otherCostsCents: 0,
        allocationMethod: 'fifo',
        voided: false,
        notes: '',
        exchangeGives: [
          { cardmarketProductId: 100, language: 'fr', quantity: 1, costCents: 5999, allocations: [{ lotId: 'lot-a', quantity: 1, costCents: 5999, holdingDays: 12 }] },
          { cardmarketProductId: 200, language: 'fr', quantity: 2, costCents: 3998, allocations: [{ lotId: 'lot-b', quantity: 2, costCents: 3998, holdingDays: 20 }] },
        ],
        exchangeGive: { cardmarketProductId: 100, language: 'fr', quantity: 1 },
      }],
    } as Parameters<typeof sealedExportCsv>[0];

    const csv = sealedExportCsv(exported);

    expect(csv).toContain('""cardmarketProductId"":100');
    expect(csv).toContain('""cardmarketProductId"":200');
    expect(csv).toContain('""lotId"":""lot-a""');
    expect(csv).toContain('""lotId"":""lot-b""');
    expect(csv).toContain('""costCents"":5999');
    expect(csv).toContain('""costCents"":3998');
  });
});

describe('sealed API idempotency', () => {
  it('replays the original transaction without reading or mutating the journal again', async () => {
    const transaction = detailTransaction({ id: 'original-transaction' });
    const statements: string[] = [];
    const sql = (async (strings: TemplateStringsArray) => {
      const statement = strings.join('?');
      statements.push(statement);
      if (statement.includes('from public.api_idempotency')) {
        return [{ request_hash: 'a'.repeat(64), response: { transaction, revision: 8, allocations: [] } }];
      }
      throw new Error(`Unexpected SQL: ${statement}`);
    }) as unknown as PostgresSql;

    const result = await mutateSealedTransaction(sql, '00000000-0000-4000-8000-000000000001', {}, {
      mode: 'create',
      expectedRevision: 7,
      idempotency: { keyHash: 'b'.repeat(64), requestHash: 'a'.repeat(64) },
    });

    expect(result).toMatchObject({ transaction, revision: 8, allocations: [], replayed: true });
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain('expires_at > now()');
  });

  it('rejects reuse of an idempotency key with a different request hash', async () => {
    const sql = (async () => [{
      request_hash: 'a'.repeat(64),
      response: { transaction: detailTransaction({ id: 'original-transaction', kind: 'exchange', exchangeGives: [
        { cardmarketProductId: 895551, language: 'fr', quantity: 1 },
        { cardmarketProductId: 895560, language: 'fr', quantity: 2 },
      ] }), revision: 8, allocations: [] },
    }]) as unknown as PostgresSql;
    await expect(mutateSealedTransaction(sql, '00000000-0000-4000-8000-000000000001', {
      kind: 'exchange', cardmarketProductId: 818574, language: 'fr', date: '2026-12-04', quantity: 1,
      exchangeGives: [
        { cardmarketProductId: 895551, language: 'fr', quantity: 1 },
        { cardmarketProductId: 895560, language: 'fr', quantity: 2 },
      ],
    }, {
      mode: 'create',
      expectedRevision: 7,
      idempotency: { keyHash: 'b'.repeat(64), requestHash: 'c'.repeat(64) },
    })).rejects.toThrow('already used for a different request');
  });
});

describe('sealed API ownership scoping', () => {
  it('binds transaction detail and page queries to the authenticated account', async () => {
    const taggedCalls: unknown[][] = [];
    const queryCalls: Array<{ query: string; params: unknown[] }> = [];
    const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
      taggedCalls.push(values);
      return [];
    }) as unknown as TestSql;
    sql.query = async (query, params) => {
      queryCalls.push({ query, params });
      return [];
    };
    sql.transaction = async () => [];
    const accountId = '00000000-0000-4000-8000-000000000001';
    const transactionId = '00000000-0000-4000-8000-000000000002';

    await expect(getSealedTransaction(sql as unknown as PostgresSql, accountId, transactionId)).resolves.toBeNull();
    await getSealedTransactionPage(sql as unknown as PostgresSql, accountId, { limit: 25, productId: 123, language: 'en', kind: 'buy' });

    expect(taggedCalls).toHaveLength(0);
    expect(queryCalls[0].query).toContain('where t.user_id = $1::uuid');
    expect(queryCalls[0].params).toEqual([accountId, transactionId]);
    expect(queryCalls[1].query).toContain('jsonb_array_elements');
    expect(queryCalls[1].query).toContain("give->>'cardmarketProductId' = $2::text");
    expect(queryCalls[1].query).toContain("give->>'language' = $3");
    expect(queryCalls[1].params).toEqual([accountId, 123, 'en', 'buy', 26]);
  });
});

describe('sealed exchange journal reads', () => {
  it('returns all outgoing legs with their persisted lot allocations and costs', async () => {
    const exchange = detailTransaction({
      id: 'multi-exchange-read',
      kind: 'exchange',
      cardmarketProductId: 818574,
      language: 'fr',
      unitPriceCents: 0,
      feesCents: 0,
      shippingCents: 0,
      discountCents: 0,
      paymentFeesCents: 0,
      otherCostsCents: 0,
      exchangeGives: [
        { cardmarketProductId: 895551, language: 'fr', quantity: 1, selections: [] },
        { cardmarketProductId: 895560, language: 'fr', quantity: 2, selections: [] },
      ],
    } as Partial<SealedTransaction>);
    const row = transactionRow({
      ...exchange,
      exchangeGive: { cardmarketProductId: 895551, language: 'fr', quantity: 1 },
      exchangeGives: [
        {
          cardmarketProductId: 895551, language: 'fr', quantity: 1, costCents: 5_999,
          allocations: [{ lotId: firstLotId, quantity: 1, costCents: 5_999, holdingDays: 2 }],
        },
        {
          cardmarketProductId: 895560, language: 'fr', quantity: 2, costCents: 3_998,
          allocations: [{ lotId: 'fixture-binder-lot', quantity: 2, costCents: 3_998, holdingDays: 2 }],
        },
      ],
    });
    const sql = (async () => []) as unknown as TestSql;
    sql.query = async (query) => query.includes('from public.tcg_sealed_transactions t') ? [row] : [];

    const loaded = await getSealedTransaction(sql as unknown as PostgresSql, mutationUserId, exchange.id);

    expect(loaded?.exchangeGives).toMatchObject([
      { cardmarketProductId: 895551, language: 'fr', quantity: 1, costCents: 5_999, allocations: [{ lotId: firstLotId, costCents: 5_999 }] },
      { cardmarketProductId: 895560, language: 'fr', quantity: 2, costCents: 3_998, allocations: [{ lotId: 'fixture-binder-lot', costCents: 3_998 }] },
    ]);
    expect(loaded?.exchangeGive?.cardmarketProductId).toBe(895551);
  });

  it('maps legacy manual exchange selections onto its canonical first give leg', async () => {
    const legacyExchange = detailTransaction({
      id: 'legacy-manual-exchange-read',
      kind: 'exchange',
      cardmarketProductId: 200,
      language: 'fr',
      date: '2026-09-10',
      unitPriceCents: 0,
      feesCents: 0,
      shippingCents: 0,
      discountCents: 0,
      paymentFeesCents: 0,
      otherCostsCents: 0,
      allocationMethod: 'manual',
      selections: [{ lotId: firstLotId, quantity: 1 }],
      exchangeGive: { cardmarketProductId: 100, language: 'fr', quantity: 1 },
    });
    const row = transactionRow(legacyExchange);
    row.exchange_allocations = [{ exchangeGiveIndex: 0, lotId: firstLotId, quantity: 1, costCents: 1_000, holdingDays: 10 }];
    const sql = (async () => []) as unknown as TestSql;
    sql.query = async (query) => query.includes('from public.tcg_sealed_transactions t') ? [row] : [];

    const loaded = await getSealedTransaction(sql as unknown as PostgresSql, mutationUserId, legacyExchange.id);

    expect(loaded?.selections).toEqual([]);
    expect(loaded?.exchangeGives).toMatchObject([{
      cardmarketProductId: 100,
      selections: [{ lotId: firstLotId, quantity: 1 }],
      costCents: 1_000,
      allocations: [{ lotId: firstLotId, quantity: 1, costCents: 1_000 }],
    }]);
  });
});

function transactionRow(transaction: SealedTransaction): Record<string, unknown> {
  const gives = transaction.exchangeGives ?? (transaction.exchangeGive ? [transaction.exchangeGive] : []);
  return {
    id: transaction.id,
    revision: transaction.revision,
    kind: transaction.kind,
    cardmarket_product_id: transaction.cardmarketProductId,
    exchange_give_product_id: transaction.exchangeGive?.cardmarketProductId ?? null,
    exchange_give_language: transaction.exchangeGive?.language ?? null,
    exchange_give_quantity: transaction.exchangeGive?.quantity ?? null,
    exchange_gives: transaction.exchangeGives?.map(({ cardmarketProductId, language, quantity, selections }) => ({
      cardmarketProductId, language, quantity, selections: selections ?? [],
    })) ?? null,
    exchange_allocations: gives.flatMap((give, exchangeGiveIndex) => (give.allocations ?? []).map((allocation) => ({
      exchangeGiveIndex,
      ...allocation,
    }))),
    language: transaction.language,
    date: transaction.date,
    quantity: transaction.quantity,
    unit_price_cents: transaction.unitPriceCents,
    fees_cents: transaction.feesCents,
    shipping_cents: transaction.shippingCents,
    discount_cents: transaction.discountCents,
    payment_fees_cents: transaction.paymentFeesCents,
    other_costs_cents: transaction.otherCostsCents,
    platform: transaction.platform,
    counterparty: transaction.counterparty,
    notes: transaction.notes,
    storage: transaction.storage,
    allocation_method: transaction.allocationMethod,
    selections: transaction.selections,
    voided: transaction.voided,
    created_at: transaction.createdAt,
    updated_at: transaction.updatedAt,
  };
}

function makeMutationSql(options: {
  revision: number;
  transactions?: SealedTransaction[];
  guardConflict?: boolean;
  serializationFailure?: boolean;
  cachedResponse?: Record<string, unknown>;
}) {
  const statements: Array<{ statement: string; values: unknown[] }> = [];
  const mutationStatements: Array<{ statement: string; values: unknown[] }> = [];
  let transactionNumber = 0;
  let idempotencyLookups = 0;
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const statement = strings.join('?');
    statements.push({ statement, values });
    if (statement.includes('from public.api_idempotency')) {
      idempotencyLookups += 1;
      return options.cachedResponse && idempotencyLookups > 1
        ? [{ request_hash: 'c'.repeat(64), response: options.cachedResponse }]
        : [];
    }
    if (statement.includes('from public.tcg_sealed_transactions')) {
      return (options.transactions ?? []).map(transactionRow);
    }
    return [];
  }) as unknown as TestSql;
  sql.query = async (query, params) => {
    if (query.includes('from public.tcg_sealed_transactions t')) {
      return (options.transactions ?? []).map(transactionRow);
    }
    if (query.includes('from public.tcg_sealed_products')) {
      const ids = params[1] as number[];
      return ids.map((id) => ({
        cardmarket_product_id: id,
        name: `Sealed product ${id}`,
        category_id: 53,
        category_name: 'Display',
        expansion_id: 1,
        cardmarket_url: `https://example.test/${id}`,
        image_available: false,
        source_at: '2026-09-01T00:00:00.000Z',
        updated_at: '2026-09-01T00:00:00.000Z',
        active: true,
        alias: null,
      }));
    }
    throw new Error(`Unexpected query in sealed mutation test: ${query}`);
  };
  const tx = ((strings: TemplateStringsArray, ...values: unknown[]) => ({
    statement: strings.join('?'), values,
  })) as unknown as PostgresSql;
  const sqlWithTransaction = sql as unknown as {
    transaction: (callback: (transaction: PostgresSql) => unknown[]) => Promise<unknown[][]>;
  };
  sqlWithTransaction.transaction = async (callback) => {
    const queries = callback(tx) as Array<{ statement: string; values: unknown[] }>;
    transactionNumber += 1;
    if (transactionNumber === 1) return [[], [{ revision: options.revision }]];
    mutationStatements.push(...queries);
    if (options.serializationFailure) throw Object.assign(new Error('serialization conflict'), { code: '40001' });
    const results = queries.map(() => [] as Array<Record<string, unknown>>);
    const revisionUpdate = queries.findIndex((query) => query.statement.includes('update public.tcg_sealed_user_revisions'));
    if (!options.guardConflict && revisionUpdate >= 0) {
      results[revisionUpdate] = [{ revision: options.revision + 1 }];
    }
    return results;
  };
  return { sql: sql as unknown as PostgresSql, statements, mutationStatements };
}

const mutationUserId = '00000000-0000-4000-8000-000000000001';
const firstLotId = '00000000-0000-4000-8000-000000000021';

describe('sealed API transactional mutations', () => {
  it('creates a purchase atomically with its idempotency response', async () => {
    const db = makeMutationSql({ revision: 0 });
    const result = await mutateSealedTransaction(db.sql, mutationUserId, {
      kind: 'buy', cardmarketProductId: 100, language: 'en', date: '2026-09-26', quantity: 2, unitPriceCents: 1_200,
    }, {
      mode: 'create',
      expectedRevision: 0,
      idempotency: { keyHash: 'b'.repeat(64), requestHash: 'c'.repeat(64) },
    });

    expect(result).toMatchObject({ transaction: { kind: 'buy', cardmarketProductId: 100, quantity: 2 }, revision: 1, replayed: false });
    expect(db.mutationStatements.some((query) => query.statement.includes('insert into public.api_idempotency'))).toBe(true);
    expect(db.mutationStatements.some((query) => query.statement.includes('insert into public.tcg_sealed_audit'))).toBe(true);
    expect(db.mutationStatements.flatMap((query) => query.values)).not.toContain('raw-idempotency-key');
  });

  it('allocates a sale from the owned lot and stores the allocation', async () => {
    const purchase = detailTransaction({
      id: firstLotId, kind: 'buy', cardmarketProductId: 100, language: 'en', date: '2026-09-20', quantity: 2, unitPriceCents: 1_000,
    });
    const db = makeMutationSql({ revision: 1, transactions: [purchase] });
    const result = await mutateSealedTransaction(db.sql, mutationUserId, {
      kind: 'sell', cardmarketProductId: 100, language: 'en', date: '2026-09-26', quantity: 1, unitPriceCents: 1_500,
    }, { mode: 'create', expectedRevision: 1 });

    expect(result.transaction).toMatchObject({ kind: 'sell', quantity: 1 });
    expect(result.allocations).toEqual([expect.objectContaining({ lotId: firstLotId, quantity: 1, costCents: 1_000 })]);
    expect(db.mutationStatements.some((query) => query.statement.includes('insert into public.tcg_sealed_allocations'))).toBe(true);
  });

  it('records an exchange against the given lot and increments the revision', async () => {
    const purchase = detailTransaction({
      id: firstLotId, kind: 'buy', cardmarketProductId: 100, language: 'en', date: '2026-09-20', quantity: 2, unitPriceCents: 1_000,
    });
    const db = makeMutationSql({ revision: 1, transactions: [purchase] });
    const result = await mutateSealedTransaction(db.sql, mutationUserId, {
      kind: 'exchange', cardmarketProductId: 200, language: 'fr', date: '2026-09-26', quantity: 1,
      exchangeGive: { cardmarketProductId: 100, language: 'en', quantity: 1 },
    }, { mode: 'create', expectedRevision: 1 });

    expect(result.transaction).toMatchObject({ kind: 'exchange', cardmarketProductId: 200, exchangeGive: { cardmarketProductId: 100 } });
    expect(result.revision).toBe(2);
    expect(result.allocations).toEqual([expect.objectContaining({ lotId: firstLotId, quantity: 1, costCents: 1_000 })]);
  });

  it('records a multi-product exchange and each outgoing lot allocation in one revision', async () => {
    const etbLot = detailTransaction({
      id: firstLotId, kind: 'buy', cardmarketProductId: 895551, language: 'fr', date: '2026-09-20', quantity: 1, unitPriceCents: 5_999,
    });
    const binderLot = detailTransaction({
      id: '00000000-0000-4000-8000-000000000022', kind: 'buy', cardmarketProductId: 895560, language: 'fr', date: '2026-09-21', quantity: 2, unitPriceCents: 1_999,
    });
    const db = makeMutationSql({ revision: 1, transactions: [etbLot, binderLot] });
    const exchangeGives = [
      { cardmarketProductId: 895551, language: 'fr', quantity: 1 },
      { cardmarketProductId: 895560, language: 'fr', quantity: 2 },
    ];

    const result = await mutateSealedTransaction(db.sql, mutationUserId, {
      kind: 'exchange', cardmarketProductId: 818574, language: 'fr', date: '2026-12-04', quantity: 1,
      exchangeGives,
    }, { mode: 'create', expectedRevision: 1 });

    if (!result.transaction) throw new Error('Expected the exchange response to include its transaction.');
    expect(result.revision).toBe(2);
    expect(result.transaction.exchangeGives).toMatchObject([
      { cardmarketProductId: 895551, costCents: 5_999, allocations: [{ lotId: firstLotId, quantity: 1 }] },
      { cardmarketProductId: 895560, costCents: 3_998, allocations: [{ lotId: binderLot.id, quantity: 2 }] },
    ]);
    expect(result.allocations).toMatchObject([
      { saleId: result.transaction.id, exchangeGiveIndex: 0, lotId: firstLotId, costCents: 5_999 },
      { saleId: result.transaction.id, exchangeGiveIndex: 1, lotId: binderLot.id, costCents: 3_998 },
    ]);
    expect(db.mutationStatements.some((query) => query.statement.includes('exchange_gives = excluded.exchange_gives'))).toBe(true);
    expect(db.mutationStatements.some((query) => query.statement.includes('exchange_give_index'))).toBe(true);
  });

  it('rejects a multi-product exchange with a later stock shortage before issuing writes', async () => {
    const etbLot = detailTransaction({
      id: firstLotId, kind: 'buy', cardmarketProductId: 895551, language: 'fr', date: '2026-09-20', quantity: 1, unitPriceCents: 5_999,
    });
    const binderLot = detailTransaction({
      id: '00000000-0000-4000-8000-000000000022', kind: 'buy', cardmarketProductId: 895560, language: 'fr', date: '2026-09-21', quantity: 1, unitPriceCents: 1_999,
    });
    const db = makeMutationSql({ revision: 1, transactions: [etbLot, binderLot] });

    await expect(mutateSealedTransaction(db.sql, mutationUserId, {
      kind: 'exchange', cardmarketProductId: 818574, language: 'fr', date: '2026-12-04', quantity: 1,
      exchangeGives: [
        { cardmarketProductId: 895551, language: 'fr', quantity: 1 },
        { cardmarketProductId: 895560, language: 'fr', quantity: 2 },
      ],
    }, { mode: 'create', expectedRevision: 1 })).rejects.toBeInstanceOf(SealedServerError);

    expect(db.mutationStatements).toHaveLength(0);
    expect(db.mutationStatements.some((query) => query.statement.includes('insert into public.tcg_sealed_allocations'))).toBe(false);
    expect(db.mutationStatements.some((query) => query.statement.includes('insert into public.tcg_sealed_audit'))).toBe(false);
  });

  it('rejects a stale revision for the whole multi-product exchange', async () => {
    const etbLot = detailTransaction({
      id: firstLotId, kind: 'buy', cardmarketProductId: 895551, language: 'fr', date: '2026-09-20', quantity: 1, unitPriceCents: 5_999,
    });
    const binderLot = detailTransaction({
      id: '00000000-0000-4000-8000-000000000022', kind: 'buy', cardmarketProductId: 895560, language: 'fr', date: '2026-09-21', quantity: 2, unitPriceCents: 1_999,
    });
    const db = makeMutationSql({ revision: 2, transactions: [etbLot, binderLot], guardConflict: true });

    await expect(mutateSealedTransaction(db.sql, mutationUserId, {
      kind: 'exchange', cardmarketProductId: 818574, language: 'fr', date: '2026-12-04', quantity: 1,
      exchangeGives: [
        { cardmarketProductId: 895551, language: 'fr', quantity: 1 },
        { cardmarketProductId: 895560, language: 'fr', quantity: 2 },
      ],
    }, { mode: 'create', expectedRevision: 1 })).rejects.toBeInstanceOf(SealedConflictError);

    expect(db.mutationStatements.some((query) => query.statement.includes('update public.tcg_sealed_user_revisions'))).toBe(true);
    expect(db.mutationStatements.filter((query) => query.statement.includes('insert into public.tcg_sealed_allocations')).length).toBe(2);
    expect(db.mutationStatements.filter((query) => query.statement.includes('insert into public.tcg_sealed_allocations')).every((query) => query.statement.includes('exists ('))).toBe(true);
  });

  it('voids an owned transaction and rejects a stale portfolio revision', async () => {
    const purchase = detailTransaction({
      id: firstLotId, kind: 'buy', cardmarketProductId: 100, language: 'en', date: '2026-09-20', quantity: 1, unitPriceCents: 1_000,
    });
    const db = makeMutationSql({ revision: 2, transactions: [purchase] });
    const result = await mutateSealedTransaction(db.sql, mutationUserId, {}, {
      mode: 'void', id: firstLotId, transactionRevision: 1, expectedRevision: 2,
    });
    expect(result.transaction).toMatchObject({ id: firstLotId, voided: true });
    expect(result.revision).toBe(3);

    const conflicted = makeMutationSql({ revision: 3, transactions: [purchase], guardConflict: true });
    await expect(mutateSealedTransaction(conflicted.sql, mutationUserId, {
      kind: 'buy', cardmarketProductId: 100, date: '2026-09-26', quantity: 1, unitPriceCents: 500,
    }, { mode: 'create', expectedRevision: 2 })).rejects.toBeInstanceOf(SealedConflictError);
  });

  it('replays a concurrent idempotent create after a serialization conflict', async () => {
    const transaction = detailTransaction({ id: firstLotId, cardmarketProductId: 100 });
    const db = makeMutationSql({
      revision: 0,
      serializationFailure: true,
      cachedResponse: { transaction, revision: 1, allocations: [] },
    });
    const result = await mutateSealedTransaction(db.sql, mutationUserId, {
      kind: 'buy', cardmarketProductId: 100, date: '2026-09-26', quantity: 1, unitPriceCents: 1_000,
    }, {
      mode: 'create', expectedRevision: 0,
      idempotency: { keyHash: 'b'.repeat(64), requestHash: 'c'.repeat(64) },
    });
    expect(result).toMatchObject({ transaction, revision: 1, replayed: true });
  });

  it('replays all outgoing legs from a concurrent idempotent exchange after a serialization conflict', async () => {
    const etbLot = detailTransaction({ id: firstLotId, kind: 'buy', cardmarketProductId: 895551, language: 'fr', date: '2026-09-20', quantity: 1, unitPriceCents: 5_999 });
    const binderLot = detailTransaction({ id: '00000000-0000-4000-8000-000000000022', kind: 'buy', cardmarketProductId: 895560, language: 'fr', date: '2026-09-21', quantity: 2, unitPriceCents: 1_999 });
    const transaction = detailTransaction({
      id: '00000000-0000-4000-8000-000000000023', kind: 'exchange', cardmarketProductId: 818574, language: 'fr',
      exchangeGives: [
        { cardmarketProductId: 895551, language: 'fr', quantity: 1, costCents: 5_999 },
        { cardmarketProductId: 895560, language: 'fr', quantity: 2, costCents: 3_998 },
      ],
    });
    const db = makeMutationSql({
      revision: 0,
      transactions: [etbLot, binderLot],
      serializationFailure: true,
      cachedResponse: { transaction, revision: 1, allocations: [{ saleId: transaction.id, exchangeGiveIndex: 0 }, { saleId: transaction.id, exchangeGiveIndex: 1 }] },
    });
    const result = await mutateSealedTransaction(db.sql, mutationUserId, {
      kind: 'exchange', cardmarketProductId: 818574, language: 'fr', date: '2026-12-04', quantity: 1,
      exchangeGives: [
        { cardmarketProductId: 895551, language: 'fr', quantity: 1 },
        { cardmarketProductId: 895560, language: 'fr', quantity: 2 },
      ],
    }, { mode: 'create', expectedRevision: 0, idempotency: { keyHash: 'b'.repeat(64), requestHash: 'c'.repeat(64) } });

    expect(result).toMatchObject({ replayed: true, revision: 1, transaction: { exchangeGives: [
      { cardmarketProductId: 895551, costCents: 5_999 },
      { cardmarketProductId: 895560, costCents: 3_998 },
    ] }, allocations: [{ exchangeGiveIndex: 0 }, { exchangeGiveIndex: 1 }] });
  });
});
