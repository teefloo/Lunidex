export type PublicCacheEventFamily =
  | 'sealed_catalogue_cache'
  | 'sealed_product_cache'
  | 'price_history_cache'
  | 'price_history_capture_dedupe';

export type PublicCacheEventOutcome = 'hit' | 'miss' | 'coalesced';

export interface PublicCacheEvent {
  family: PublicCacheEventFamily;
  outcome: PublicCacheEventOutcome;
  method: 'GET' | 'POST';
}

type PublicCacheEventListener = (event: Readonly<PublicCacheEvent>) => void;

const listeners = new Set<PublicCacheEventListener>();

/**
 * Subscribe to bounded, aggregate-only cache events. Cache behavior remains
 * usable when no instrumentation listener is installed.
 */
export function subscribeToPublicCacheEvents(listener: PublicCacheEventListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function emitPublicCacheEvent(event: PublicCacheEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // Optional instrumentation must not affect a cache hit, miss, or write.
    }
  }
}
