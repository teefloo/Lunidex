import type { TCGCardLanguage } from '@/lib/tcg-language';
import type { TCGPriceVariant } from '@/lib/tcg-qualified-price-history';
import { createPublicReadCache, createSingleFlight } from '@/lib/cache/public-read-cache';
import { emitPublicCacheEvent } from '@/lib/cache/public-cache-events';

export type PublicPriceHistoryDays = 7 | 30 | 90;
export interface PublicPriceHistoryPayload {
  history: unknown[];
  status: string;
}
export interface PublicPriceHistoryCaptureResult {
  captured: number;
  variants: TCGPriceVariant[];
  status: 'captured' | 'already-current' | 'empty' | 'unavailable';
}

const priceHistoryCache = createPublicReadCache<PublicPriceHistoryPayload>({
  ttlMs: 5 * 60 * 1000,
  maxEntries: 256,
  onEvent: (outcome) => emitPublicCacheEvent({ family: 'price_history_cache', outcome, method: 'GET' }),
});

const priceHistoryCaptureFlight = createSingleFlight<PublicPriceHistoryCaptureResult>({
  maxInFlight: 128,
  onEvent: (outcome) => emitPublicCacheEvent({ family: 'price_history_capture_dedupe', outcome, method: 'POST' }),
});

export function publicPriceHistoryCacheKey(
  cardId: string,
  language: TCGCardLanguage,
  variant: TCGPriceVariant,
  days: PublicPriceHistoryDays,
): string {
  return JSON.stringify(['qualified-price-history:v1', cardId, language, variant, days]);
}

export function getPublicPriceHistoryCached(
  key: string,
  load: () => Promise<PublicPriceHistoryPayload>,
): Promise<PublicPriceHistoryPayload> {
  return priceHistoryCache.getOrLoad(key, load);
}

export function invalidatePublicPriceHistoryForCard(cardId: string, language: TCGCardLanguage): void {
  const variants: readonly TCGPriceVariant[] = ['normal', 'holo', 'reverse'];
  const periods: readonly PublicPriceHistoryDays[] = [7, 30, 90];
  for (const variant of variants) {
    for (const days of periods) {
      priceHistoryCache.delete(publicPriceHistoryCacheKey(cardId, language, variant, days));
    }
  }
}

export function deduplicatePriceHistoryCapture(
  key: string,
  operation: () => Promise<PublicPriceHistoryCaptureResult>,
): Promise<PublicPriceHistoryCaptureResult> {
  return priceHistoryCaptureFlight.run(key, operation);
}
