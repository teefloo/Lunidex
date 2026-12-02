import { describe, expect, it } from 'vitest';
import { publicPriceHistoryCacheKey } from './tcg-price-history-cache';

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
});
