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
export type PublicCacheInvalidationFamily = 'sealed_public_market';
type PublicCacheInvalidationListener = (family: PublicCacheInvalidationFamily) => void;
interface PublicCacheEventState {
  listeners: Set<PublicCacheEventListener>;
  invalidationListeners: Set<PublicCacheInvalidationListener>;
}

const sharedGlobal = globalThis as typeof globalThis & { __lunidexPublicCacheEventsV1?: PublicCacheEventState };
const state = sharedGlobal.__lunidexPublicCacheEventsV1 ??= {
  listeners: new Set<PublicCacheEventListener>(),
  invalidationListeners: new Set<PublicCacheInvalidationListener>(),
};

/**
 * Subscribe to bounded, aggregate-only cache events. Cache behavior remains
 * usable when no instrumentation listener is installed.
 */
export function subscribeToPublicCacheEvents(listener: PublicCacheEventListener): () => void {
  state.listeners.add(listener);
  return () => state.listeners.delete(listener);
}

export function emitPublicCacheEvent(event: PublicCacheEvent): void {
  for (const listener of state.listeners) {
    try {
      listener(event);
    } catch {
      // Optional instrumentation must not affect a cache hit, miss, or write.
    }
  }
}

/** Publishes local invalidations without coupling writers to individual cache modules. */
export function subscribeToPublicCacheInvalidations(listener: PublicCacheInvalidationListener): () => void {
  state.invalidationListeners.add(listener);
  return () => state.invalidationListeners.delete(listener);
}

export function emitPublicCacheInvalidation(family: PublicCacheInvalidationFamily): void {
  for (const listener of state.invalidationListeners) {
    try {
      listener(family);
    } catch {
      // Cache invalidation must not turn a committed publication into a failed sync.
    }
  }
}
