import type { StateStorage } from 'zustand/middleware';

interface IndexedDbOperations {
  get: (name: string) => Promise<unknown>;
  set: (name: string, value: string) => Promise<unknown>;
  del: (name: string) => Promise<unknown>;
}

export interface ResilientStorageOptions {
  getLocalStorage: () => Storage | null;
  idb: IndexedDbOperations;
  idbAvailable: () => boolean;
  timeoutMs?: number;
  onPersistenceError?: () => void;
}

export const PERSISTENCE_ERROR_EVENT = 'primedex:persistence-error';

const DEFAULT_STORAGE_TIMEOUT_MS = 1_500;

function isUsablePersistedValue(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length === 0) return false;

  try {
    const parsed = JSON.parse(value) as unknown;
    return typeof parsed === 'object' && parsed !== null;
  } catch {
    return false;
  }
}

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      operation,
      new Promise<T>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('Persistent storage timed out')), timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

export function createResilientStorage({
  getLocalStorage,
  idb,
  idbAvailable,
  timeoutMs = DEFAULT_STORAGE_TIMEOUT_MS,
  onPersistenceError,
}: ResilientStorageOptions): StateStorage {
  let persistenceErrorReported = false;

  const reportPersistenceFailure = (): void => {
    if (persistenceErrorReported) return;
    persistenceErrorReported = true;
    try {
      onPersistenceError?.();
    } catch {
      // Reporting must not make an otherwise usable in-memory session fail.
    }
  };

  const reportPersistenceRecovery = (): void => {
    persistenceErrorReported = false;
  };

  const canUseIndexedDb = (): boolean => {
    try {
      return idbAvailable();
    } catch {
      return false;
    }
  };

  const getFallbackValue = (name: string): string | null => {
    try {
      const value = getLocalStorage()?.getItem(name) ?? null;
      return isUsablePersistedValue(value) ? value : null;
    } catch {
      return null;
    }
  };

  const pendingWrites = new Map<string, {
    value: string;
    timerId: ReturnType<typeof setTimeout>;
    resolve: () => void;
  }>();
  let listenersAttached = false;

  const persistValue = async (name: string, value: string): Promise<void> => {
    let persisted = false;
    if (canUseIndexedDb()) {
      try {
        await withTimeout(idb.set(name, value), timeoutMs);
        persisted = true;
      } catch {
        // Keep the fallback below as the durable best effort.
      }
    }

    try {
      const localStorage = getLocalStorage();
      if (localStorage) {
        localStorage.setItem(name, value);
        persisted = true;
      }
    } catch {
      // Persistence is best effort; the in-memory state remains usable.
    }
    if (persisted) reportPersistenceRecovery();
    else reportPersistenceFailure();
  };

  const detachLifecycleListenersIfIdle = (): void => {
    if (!listenersAttached || pendingWrites.size > 0) return;
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', flushPendingWrites);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    listenersAttached = false;
  };

  const flushPendingWrites = (): void => {
    if (pendingWrites.size === 0) return;
    const entries = Array.from(pendingWrites.entries());
    pendingWrites.clear();
    detachLifecycleListenersIfIdle();
    for (const [name, entry] of entries) {
      clearTimeout(entry.timerId);
      void persistValue(name, entry.value).then(entry.resolve, entry.resolve);
    }
  };

  const handleVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      flushPendingWrites();
    }
  };

  const attachLifecycleListeners = (): void => {
    if (listenersAttached || typeof window === 'undefined' || typeof document === 'undefined') return;
    window.addEventListener('pagehide', flushPendingWrites);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    listenersAttached = true;
  };

  const cancelPendingWrite = (name: string): void => {
    const existing = pendingWrites.get(name);
    if (!existing) return;
    clearTimeout(existing.timerId);
    pendingWrites.delete(name);
    detachLifecycleListenersIfIdle();
    existing.resolve();
  };

  return {
    getItem: async (name) => {
      if (canUseIndexedDb()) {
        try {
          const value = await withTimeout(idb.get(name), timeoutMs);
          if (isUsablePersistedValue(value)) return value;
        } catch {
          // A blocked, unavailable, or corrupt IndexedDB must not block hydration.
        }
      }

      return getFallbackValue(name);
    },
    setItem: (name, value) => {
      cancelPendingWrite(name);
      return new Promise<void>((resolve) => {
        const timerId = setTimeout(() => {
          pendingWrites.delete(name);
          detachLifecycleListenersIfIdle();
          void persistValue(name, value).then(resolve, resolve);
        }, 0);
        pendingWrites.set(name, { value, timerId, resolve });
        attachLifecycleListeners();
      });
    },
    removeItem: async (name) => {
      cancelPendingWrite(name);
      let persisted = false;
      if (canUseIndexedDb()) {
        try {
          await withTimeout(idb.del(name), timeoutMs);
          persisted = true;
        } catch {
          // Continue and remove the fallback copy as well.
        }
      }

      try {
        const localStorage = getLocalStorage();
        if (localStorage) {
          localStorage.removeItem(name);
          persisted = true;
        }
      } catch {
        // Persistence is best effort.
      }
      if (persisted) reportPersistenceRecovery();
      else reportPersistenceFailure();
    },
  };
}
