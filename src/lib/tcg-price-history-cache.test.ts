import { describe, expect, it } from 'vitest';
import { subscribeToPublicCacheEvents } from '@/lib/cache/public-cache-events';
import {
  deduplicatePriceHistoryCapture,
  getPublicPriceHistoryCached,
  publicPriceHistoryCacheKey,
  type PublicPriceHistoryCaptureResult,
} from './tcg-price-history-cache';

describe('public price-history cache key', () => {
  it('includes card, language, variant, and period as independent key dimensions', () => {
    const key = publicPriceHistoryCacheKey('base1-4', 'fr', 'normal', 30);
    const alternatives = [
      publicPriceHistoryCacheKey('base1-5', 'fr', 'normal', 30),
      publicPriceHistoryCacheKey('base1-4', 'en', 'normal', 30),
      publicPriceHistoryCacheKey('base1-4', 'fr', 'holo', 30),
      publicPriceHistoryCacheKey('base1-4', 'fr', 'normal', 7),
      publicPriceHistoryCacheKey('base1-4', 'fr', 'normal', 90),
    ];

    expect(new Set([key, ...alternatives]).size).toBe(alternatives.length + 1);
  });

  it('emits aggregate hit and miss events without importing global telemetry', async () => {
    const events: Array<{ family: string; outcome: string; method: string }> = [];
    const unsubscribe = subscribeToPublicCacheEvents((event) => events.push(event));
    const key = publicPriceHistoryCacheKey('cache-measurement-test-card', 'en', 'normal', 30);
    const payload = { history: [{ date: '2026-12-01', price: 123 }], status: 'ok' };
    let loads = 0;

    const first = await getPublicPriceHistoryCached(key, async () => {
      loads += 1;
      return payload;
    });
    const second = await getPublicPriceHistoryCached(key, async () => {
      loads += 1;
      return payload;
    });

    expect(first).toBe(payload);
    expect(second).toBe(payload);
    expect(loads).toBe(1);
    expect(events).toEqual([
      { family: 'price_history_cache', outcome: 'miss', method: 'GET' },
      { family: 'price_history_cache', outcome: 'hit', method: 'GET' },
    ]);
    unsubscribe();
  });

  it('measures concurrent capture deduplication without caching completed writes', async () => {
    const events: Array<{ family: string; outcome: string; method: string }> = [];
    const unsubscribe = subscribeToPublicCacheEvents((event) => events.push(event));
    const result: PublicPriceHistoryCaptureResult = { captured: 1, variants: ['normal'], status: 'captured' };
    let resolveOperation!: (value: PublicPriceHistoryCaptureResult) => void;
    const operationResult = new Promise<PublicPriceHistoryCaptureResult>((resolve) => { resolveOperation = resolve; });
    const operation = () => operationResult;

    const first = deduplicatePriceHistoryCapture('capture-measurement-test', operation);
    const second = deduplicatePriceHistoryCapture('capture-measurement-test', operation);
    resolveOperation(result);

    await expect(Promise.all([first, second])).resolves.toEqual([result, result]);
    expect(events).toEqual([
      { family: 'price_history_capture_dedupe', outcome: 'miss', method: 'POST' },
      { family: 'price_history_capture_dedupe', outcome: 'coalesced', method: 'POST' },
    ]);
    unsubscribe();
  });
});
