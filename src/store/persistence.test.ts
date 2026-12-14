// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';

import { createResilientStorage } from './persistence';

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(initial));

  return {
    clear: () => values.clear(),
    getItem: (name) => values.get(name) ?? null,
    key: (index) => Array.from(values.keys())[index] ?? null,
    get length() {
      return values.size;
    },
    removeItem: (name) => values.delete(name),
    setItem: (name, value) => values.set(name, value),
  } as Storage;
}

const persistedState = JSON.stringify({
  state: { tcgBrowseLanguage: 'fr' },
  version: 3,
});

describe('createResilientStorage', () => {
  it('treats empty IndexedDB and localStorage as a completed empty hydration', async () => {
    const storage = createResilientStorage({
      getLocalStorage: () => createMemoryStorage(),
      idbAvailable: () => true,
      idb: {
        get: async () => undefined,
        set: async () => undefined,
        del: async () => undefined,
      },
    });

    await expect(storage.getItem('session')).resolves.toBeNull();
  });

  it('falls back to localStorage when IndexedDB never settles', async () => {
    const localStorage = createMemoryStorage({ session: persistedState });
    const storage = createResilientStorage({
      getLocalStorage: () => localStorage,
      idbAvailable: () => true,
      idb: {
        get: () => new Promise<unknown>(() => undefined),
        set: async () => undefined,
        del: async () => undefined,
      },
      timeoutMs: 5,
    });

    await expect(storage.getItem('session')).resolves.toBe(persistedState);
  });

  it('falls back when IndexedDB rejects or returns corrupted data', async () => {
    const rejectedLocalStorage = createMemoryStorage({ session: persistedState });
    const rejectedStorage = createResilientStorage({
      getLocalStorage: () => rejectedLocalStorage,
      idbAvailable: () => true,
      idb: {
        get: async () => {
          throw new Error('IndexedDB blocked');
        },
        set: async () => undefined,
        del: async () => undefined,
      },
      timeoutMs: 5,
    });

    await expect(rejectedStorage.getItem('session')).resolves.toBe(persistedState);

    const corruptedLocalStorage = createMemoryStorage({ session: persistedState });
    const corruptedStorage = createResilientStorage({
      getLocalStorage: () => corruptedLocalStorage,
      idbAvailable: () => true,
      idb: {
        get: async () => '{not-json',
        set: async () => undefined,
        del: async () => undefined,
      },
      timeoutMs: 5,
    });

    await expect(corruptedStorage.getItem('session')).resolves.toBe(persistedState);
  });

  it('mirrors writes locally and resolves after a blocked IndexedDB write', async () => {
    const localStorage = createMemoryStorage();
    const storage = createResilientStorage({
      getLocalStorage: () => localStorage,
      idbAvailable: () => true,
      idb: {
        get: async () => undefined,
        set: () => new Promise<void>(() => undefined),
        del: () => new Promise<void>(() => undefined),
      },
      timeoutMs: 5,
    });

    await storage.setItem('session', persistedState);
    expect(localStorage.getItem('session')).toBe(persistedState);

    await storage.removeItem('session');
    expect(localStorage.getItem('session')).toBeNull();
  });

  it('reports persistence failure once until a later write succeeds', async () => {
    let fail = true;
    const onPersistenceError = vi.fn();
    const localStorage = {
      setItem: () => {
        if (fail) throw new Error('Storage is full');
      },
      getItem: () => null,
      removeItem: () => undefined,
    } as unknown as Storage;
    const storage = createResilientStorage({
      getLocalStorage: () => localStorage,
      idbAvailable: () => true,
      idb: {
        get: async () => undefined,
        set: async () => {
          if (fail) throw new Error('IndexedDB is unavailable');
        },
        del: async () => undefined,
      },
      onPersistenceError,
    });

    await storage.setItem('session', persistedState);
    await storage.setItem('session', persistedState);
    expect(onPersistenceError).toHaveBeenCalledOnce();

    fail = false;
    await storage.setItem('session', persistedState);
    fail = true;
    await storage.setItem('session', persistedState);
    expect(onPersistenceError).toHaveBeenCalledTimes(2);
  });

  it('coalesces rapid setItem calls for the same key into a single deferred write', async () => {
    const localStorage = createMemoryStorage();
    const idbSet = vi.fn(async () => undefined);
    const localSetItem = vi.spyOn(localStorage, 'setItem');
    const storage = createResilientStorage({
      getLocalStorage: () => localStorage,
      idbAvailable: () => true,
      idb: {
        get: async () => undefined,
        set: idbSet,
        del: async () => undefined,
      },
    });

    const first = JSON.stringify({ state: { tcgBrowseLanguage: 'en' }, version: 3 });
    const second = JSON.stringify({ state: { tcgBrowseLanguage: 'fr' }, version: 3 });
    const p1 = storage.setItem('session', first);
    const p2 = storage.setItem('session', second);

    // Neither storage backend should be written synchronously on the same tick.
    expect(localSetItem).not.toHaveBeenCalled();
    expect(idbSet).not.toHaveBeenCalled();

    await Promise.all([p1, p2]);
    expect(localSetItem).toHaveBeenCalledTimes(1);
    expect(localSetItem).toHaveBeenCalledWith('session', second);
    expect(idbSet).toHaveBeenCalledTimes(1);
    expect(idbSet).toHaveBeenCalledWith('session', second);
  });

  it('flushes deferred setItem writes immediately when pagehide fires', async () => {
    vi.useFakeTimers();
    try {
      const localStorage = createMemoryStorage();
      const idbSet = vi.fn(async () => undefined);
      const localSetItem = vi.spyOn(localStorage, 'setItem');
      const storage = createResilientStorage({
        getLocalStorage: () => localStorage,
        idbAvailable: () => true,
        idb: {
          get: async () => undefined,
          set: idbSet,
          del: async () => undefined,
        },
      });

      const writePromise = storage.setItem('session', persistedState);
      expect(idbSet).not.toHaveBeenCalled();
      expect(localSetItem).not.toHaveBeenCalled();

      window.dispatchEvent(new Event('pagehide'));
      await writePromise;

      expect(idbSet).toHaveBeenCalledTimes(1);
      expect(idbSet).toHaveBeenCalledWith('session', persistedState);
      expect(localSetItem).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem('session')).toBe(persistedState);
    } finally {
      vi.useRealTimers();
    }
  });

  it('flushes deferred setItem writes immediately when visibilitychange becomes hidden', async () => {
    vi.useFakeTimers();
    const visibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    try {
      const localStorage = createMemoryStorage();
      const idbSet = vi.fn(async () => undefined);
      const localSetItem = vi.spyOn(localStorage, 'setItem');
      const storage = createResilientStorage({
        getLocalStorage: () => localStorage,
        idbAvailable: () => true,
        idb: {
          get: async () => undefined,
          set: idbSet,
          del: async () => undefined,
        },
      });

      const writePromise = storage.setItem('session', persistedState);

      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(idbSet).not.toHaveBeenCalled();
      expect(localSetItem).not.toHaveBeenCalled();

      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      await writePromise;

      expect(idbSet).toHaveBeenCalledTimes(1);
      expect(idbSet).toHaveBeenCalledWith('session', persistedState);
      expect(localSetItem).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem('session')).toBe(persistedState);
    } finally {
      if (visibilityDescriptor) {
        Object.defineProperty(document, 'visibilityState', visibilityDescriptor);
      } else {
        delete (document as { visibilityState?: DocumentVisibilityState }).visibilityState;
      }
      vi.useRealTimers();
    }
  });

  it('cancels any pending deferred setItem write when removeItem is called for the same key', async () => {
    vi.useFakeTimers();
    try {
      const localStorage = createMemoryStorage();
      const idbSet = vi.fn(async () => undefined);
      const idbDel = vi.fn(async () => undefined);
      const localSetItem = vi.spyOn(localStorage, 'setItem');
      const storage = createResilientStorage({
        getLocalStorage: () => localStorage,
        idbAvailable: () => true,
        idb: {
          get: async () => undefined,
          set: idbSet,
          del: idbDel,
        },
      });

      const pendingSet = storage.setItem('session', persistedState);
      expect(idbSet).not.toHaveBeenCalled();
      expect(localSetItem).not.toHaveBeenCalled();

      await storage.removeItem('session');
      await pendingSet;
      await vi.advanceTimersByTimeAsync(10);

      expect(idbSet).not.toHaveBeenCalled();
      expect(localSetItem).not.toHaveBeenCalled();
      expect(idbDel).toHaveBeenCalledTimes(1);
      expect(idbDel).toHaveBeenCalledWith('session');
      expect(localStorage.getItem('session')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
