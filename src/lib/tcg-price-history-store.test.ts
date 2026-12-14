import { describe, expect, it, vi } from 'vitest';
import type { PostgresSql } from '@/lib/database/postgres';
import {
  getPublicPriceHistoryCached,
  publicPriceHistoryCacheKey,
} from './tcg-price-history-cache';
import { upsertQualifiedCardmarketObservations } from './tcg-price-history-store';

const observation = {
  cardId: 'base1-4',
  setId: 'base1',
  cardLanguage: 'fr' as const,
  cardmarketProductId: 1234,
  variant: 'holo' as const,
  source: 'tcgdex-cardmarket' as const,
  metric: 'trend' as const,
  currency: 'EUR' as const,
  value: 125.5,
  sourceObservedAt: '2026-11-06T13:00:00.000Z',
  sourceDay: '2026-11-06',
};

describe('qualified TCG price history persistence', () => {
  it('treats an upsert with no returned row as already current', async () => {
    const sqlMock = vi.fn().mockResolvedValue([]);
    const key = publicPriceHistoryCacheKey('base1-4', 'fr', 'holo', 7);
    const load = vi.fn(async () => ({ history: [{ value: 1 }], status: 'ready' }));
    await getPublicPriceHistoryCached(key, load);

    const captured = await upsertQualifiedCardmarketObservations(sqlMock as unknown as PostgresSql, [observation]);

    expect(captured).toBe(0);
    expect(sqlMock).toHaveBeenCalledOnce();
    const query = sqlMock.mock.calls[0][0].join(' ');
    expect(query).toContain('on conflict');
    expect(query).toContain('cardmarket_product_id, set_id, variant');
    expect(query).toContain('where excluded.source_observed_at >');
    await getPublicPriceHistoryCached(key, load);
    expect(load).toHaveBeenCalledOnce();
  });

  it('invalidates public history after a real RETURNING row, for API and daily refresh writes alike', async () => {
    const sqlMock = vi.fn().mockResolvedValue([{ id: 101 }]);
    const key = publicPriceHistoryCacheKey('base1-4', 'fr', 'holo', 30);
    const load = vi.fn()
      .mockResolvedValueOnce({ history: [{ value: 1 }], status: 'ready' })
      .mockResolvedValueOnce({ history: [{ value: 2 }], status: 'ready' });

    await getPublicPriceHistoryCached(key, load);
    expect(await upsertQualifiedCardmarketObservations(sqlMock as unknown as PostgresSql, [observation])).toBe(1);
    await getPublicPriceHistoryCached(key, load);

    expect(sqlMock).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
