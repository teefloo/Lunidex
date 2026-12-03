export type PublicReadCacheOutcome = 'hit' | 'miss' | 'coalesced';

export interface PublicReadCacheOptions {
  ttlMs: number;
  maxEntries: number;
  maxInFlight?: number;
  onEvent?: (outcome: PublicReadCacheOutcome) => void;
  now?: () => number;
}

export function createPublicReadCache<T>(options: PublicReadCacheOptions) {
  if (!Number.isSafeInteger(options.ttlMs) || options.ttlMs <= 0) {
    throw new RangeError('Public cache TTL must be a positive safe integer.');
  }
  if (!Number.isSafeInteger(options.maxEntries) || options.maxEntries <= 0) {
    throw new RangeError('Public cache entry limit must be a positive safe integer.');
  }

  const now = options.now ?? Date.now;
  const requestedMaxInFlight = options.maxInFlight ?? options.maxEntries;
  const maxInFlight = Number.isSafeInteger(requestedMaxInFlight) && requestedMaxInFlight > 0
    ? requestedMaxInFlight
    : options.maxEntries;
  const values = new Map<string, { value: T; expiresAt: number }>();
  const inFlight = new Map<string, { promise: Promise<T>; invalidated: boolean }>();

  function report(outcome: PublicReadCacheOutcome): void {
    try {
      options.onEvent?.(outcome);
    } catch {
      // Cache telemetry cannot affect a public data response.
    }
  }

  async function getOrLoad(key: string, load: () => Promise<T>): Promise<T> {
    const cached = values.get(key);
    if (cached && cached.expiresAt > now()) {
      values.delete(key);
      values.set(key, cached);
      report('hit');
      return cached.value;
    }
    if (cached) values.delete(key);

    const pending = inFlight.get(key);
    if (pending) {
      report('coalesced');
      return pending.promise;
    }

    report('miss');
    if (inFlight.size >= maxInFlight) return load();

    const operation = { promise: Promise.resolve().then(load), invalidated: false };
    inFlight.set(key, operation);
    try {
      const value = await operation.promise;
      if (!operation.invalidated) {
        values.set(key, { value, expiresAt: now() + options.ttlMs });
        while (values.size > options.maxEntries) {
          const oldestKey = values.keys().next().value as string | undefined;
          if (oldestKey === undefined) break;
          values.delete(oldestKey);
        }
      }
      return value;
    } finally {
      if (inFlight.get(key) === operation) inFlight.delete(key);
    }
  }

  function deleteEntry(key: string): boolean {
    const deleted = values.delete(key);
    const pending = inFlight.get(key);
    if (pending) {
      pending.invalidated = true;
      inFlight.delete(key);
    }
    return deleted || pending !== undefined;
  }

  function clear(): void {
    values.clear();
    for (const pending of inFlight.values()) pending.invalidated = true;
    inFlight.clear();
  }

  return {
    getOrLoad,
    delete: deleteEntry,
    clear,
    size: () => values.size,
    inFlightSize: () => inFlight.size,
  };
}

/** Deduplicates only overlapping work; it never stores a completed POST result. */
export function createSingleFlight<T>(options: {
  maxInFlight?: number;
  onEvent?: (outcome: 'miss' | 'coalesced') => void;
} = {}) {
  const inFlight = new Map<string, Promise<T>>();
  const requestedMaxInFlight = options.maxInFlight ?? 128;
  const maxInFlight = Number.isSafeInteger(requestedMaxInFlight) && requestedMaxInFlight > 0
    ? requestedMaxInFlight
    : 128;

  function report(outcome: 'miss' | 'coalesced'): void {
    try {
      options.onEvent?.(outcome);
    } catch {
      // Dedupe telemetry cannot affect a write operation.
    }
  }

  async function run(key: string, operation: () => Promise<T>): Promise<T> {
    const pending = inFlight.get(key);
    if (pending) {
      report('coalesced');
      return pending;
    }

    report('miss');
    if (inFlight.size >= maxInFlight) return operation();

    const shared = Promise.resolve().then(operation);
    inFlight.set(key, shared);
    try {
      return await shared;
    } finally {
      if (inFlight.get(key) === shared) inFlight.delete(key);
    }
  }

  return { run, inFlightSize: () => inFlight.size };
}
