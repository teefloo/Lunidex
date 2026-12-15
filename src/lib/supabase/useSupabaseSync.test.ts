// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchAppApi: vi.fn(),
  readLayoutCache: vi.fn(),
  writeLayoutCache: vi.fn(),
  pruneLayoutCache: vi.fn(),
  i18n: { t: (key: string) => key },
  idbStore: new Map<string, unknown>(),
  idbGet: vi.fn(),
  idbSet: vi.fn(),
  idbDel: vi.fn(),
  reportFallback: vi.fn(),
  reportSentryException: vi.fn(),
}));

vi.mock('idb-keyval', () => ({
  get: mocks.idbGet,
  set: mocks.idbSet,
  del: mocks.idbDel,
}));
vi.mock('@/lib/app-api', () => ({ fetchAppApi: mocks.fetchAppApi }));
vi.mock('@/lib/i18n', () => ({ useTranslation: () => ({ i18n: mocks.i18n }) }));
vi.mock('@/lib/auth/AuthProvider', async () => {
  const { createContext } = await import('react');
  return { AuthContext: createContext(null) };
});
vi.mock('@/lib/product-measurement', () => ({
  getFirstPersistedTcgValue: vi.fn(),
  getPersistedTcgAddition: vi.fn(),
  setProductTrackingIdentity: vi.fn(),
  trackReturnAfterActivation: vi.fn(),
  trackTcgPersistedValue: vi.fn(),
}));
vi.mock('@/lib/tcg-persistence-measurement', () => ({
  getFirstPersistedTcgValue: vi.fn(),
  getPersistedTcgAddition: vi.fn(),
}));
vi.mock('@/lib/posthog-client', () => ({ capturePostHogEvent: vi.fn() }));
vi.mock('@/lib/sentry-observability', () => ({
  isLikelyNetworkError: (error: unknown) => error instanceof TypeError,
  reportFallback: mocks.reportFallback,
  reportSentryException: mocks.reportSentryException,
}));
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('./tcg-custom-collection-layout-cache', () => ({
  readTCGCustomCollectionLayoutCache: mocks.readLayoutCache,
  writeTCGCustomCollectionLayoutCache: mocks.writeLayoutCache,
  pruneTCGCustomCollectionLayoutTombstones: mocks.pruneLayoutCache,
}));

import { AuthContext } from '@/lib/auth/AuthProvider';
import { useSyncAccessStatus } from '@/hooks/useSyncAccessStatus';
import { usePrimeDexStore } from '@/store/primedex';
import { retrySyncAccess, setSyncAccessStatus } from '@/store/sync-access';
import { useSupabaseSync } from './useSupabaseSync';
import { saveTCGInvestmentConfirmed } from '@/lib/tcg-investment-save';
import { getSyncWriteStatus, resetSyncWriteStatus } from '@/store/sync-write-status';
import type { TCGInvestment } from '@primedex/core/lib/tcg-investments';

const investmentInput: Omit<TCGInvestment, 'id' | 'createdAt' | 'updatedAt'> = {
  cardId: 'base1-1', cardName: 'Alakazam', setId: 'base1', language: 'en', variant: 'normal', printing: '',
  condition: 'unknown', quantity: 1, unitCostCents: 2000, feesCents: 0, acquiredOn: null, valuation: null,
};

function response(status: number, payload: unknown, headers?: Record<string, string>): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Unavailable',
    headers: new Headers(headers),
    json: async () => payload,
  } as Response;
}

function SyncProbe() {
  useSupabaseSync();
  return createElement('output', null, useSyncAccessStatus());
}

describe('account sync initialization', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mocks.idbStore.clear();
    mocks.idbGet.mockImplementation(async (key: string) => mocks.idbStore.get(key));
    mocks.idbSet.mockImplementation(async (key: string, value: unknown) => {
      mocks.idbStore.set(key, value);
    });
    mocks.idbDel.mockImplementation(async (key: string) => {
      mocks.idbStore.delete(key);
    });
    vi.stubGlobal('indexedDB', {});
    resetSyncWriteStatus();
    mocks.readLayoutCache.mockResolvedValue(null);
    mocks.writeLayoutCache.mockResolvedValue(true);
    mocks.pruneLayoutCache.mockResolvedValue(true);
    mocks.fetchAppApi.mockImplementation(() => new Promise<Response>(() => undefined));
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    usePrimeDexStore.setState({ _hasHydrated: true });
    setSyncAccessStatus('checking');
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    usePrimeDexStore.setState({
      favorites: [],
      tcgWishlistCards: [],
      tcgCustomCollections: [],
      tcgCustomCollectionCards: [],
      tcgCustomCollectionLayouts: [],
      tcgInvestments: [],
    });
    setSyncAccessStatus('checking');
    resetSyncWriteStatus();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function renderSync(userId = 'account-a') {
    await act(async () => {
      root.render(createElement(
        AuthContext.Provider,
        { value: { enabled: true, loading: false, user: { id: userId } } as never },
        createElement(SyncProbe),
      ));
      await Promise.resolve();
    });
  }

  it('moves a stalled account-state request to unavailable after bounded retries', async () => {
    await renderSync();
    expect(container.querySelector('output')?.textContent).toBe('checking');
    expect(mocks.fetchAppApi).toHaveBeenCalledOnce();

    await act(async () => vi.advanceTimersByTimeAsync(31_200));

    expect(container.querySelector('output')?.textContent).toBe('unavailable');
    expect(mocks.fetchAppApi).toHaveBeenCalledTimes(3);
  });

  it('does not mark a malformed successful response as an empty ready collection', async () => {
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { updatedAt: null }));

    await renderSync();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('output')?.textContent).toBe('unavailable');
    expect(mocks.fetchAppApi).toHaveBeenCalledOnce();
  });

  it('recovers after a user retries synchronization', async () => {
    await renderSync();
    await act(async () => vi.advanceTimersByTimeAsync(31_200));
    expect(container.querySelector('output')?.textContent).toBe('unavailable');

    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { data: {}, updatedAt: null }));
    await act(async () => {
      retrySyncAccess();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(container.querySelector('output')?.textContent).toBe('ready');
  });

  it('reconciles this account cached layout after remote membership loads and writes the accepted cache', async () => {
    const collection = {
      id: '126e8648-39da-4fc9-88b2-fd194d28cc5a',
      name: 'Artwork',
      createdAt: '2026-10-19T10:00:00.000Z',
      updatedAt: '2026-10-19T10:00:00.000Z',
    };
    const first = { collectionId: collection.id, cardId: 'base1-001', language: 'en', cardName: 'Alakazam', addedAt: collection.createdAt };
    const second = { collectionId: collection.id, cardId: 'base1-002', language: 'fr', cardName: 'Dracaufeu', addedAt: '2026-10-19T10:01:00.000Z' };
    const remoteLayout = {
      collectionId: collection.id,
      gridPreset: '2x2',
      cardOrder: [{ cardId: first.cardId, language: first.language, copyIndex: 0 }, { cardId: second.cardId, language: second.language, copyIndex: 0 }],
    };
    const cachedLayout = {
      collectionId: collection.id,
      gridPreset: '4x4',
      cardOrder: [{ cardId: second.cardId, language: second.language, copyIndex: 0 }, { cardId: first.cardId, language: first.language, copyIndex: 0 }],
    };
    mocks.readLayoutCache.mockResolvedValueOnce({
      version: 1,
      layouts: [cachedLayout],
      clock: 9,
      entries: { [collection.id]: { clock: 9, deviceId: 'cached-device', present: true } },
    });
    mocks.fetchAppApi
      .mockResolvedValueOnce(response(200, {
        data: {
          tcgCustomCollections: [collection],
          tcgCustomCollectionCards: [first, second],
          tcgCustomCollectionLayouts: [remoteLayout],
          __sync: {
            version: 3,
            clock: 2,
            collections: {
              tcgCustomCollectionLayouts: { [collection.id]: { clock: 2, deviceId: 'remote-device', present: true } },
            },
          },
        },
        updatedAt: '2026-10-19T10:02:00.000Z',
      }))
      .mockImplementationOnce((_path: string, init?: RequestInit) => {
        const request = JSON.parse(String(init?.body)) as { data: unknown };
        return Promise.resolve(response(200, { data: request.data, updatedAt: '2026-10-19T10:03:00.000Z' }));
      });

    await renderSync('account-a');
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('output')?.textContent).toBe('ready');
    expect(usePrimeDexStore.getState().tcgCustomCollectionLayouts).toEqual([cachedLayout]);
    expect(mocks.readLayoutCache).toHaveBeenCalledWith('account-a');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.fetchAppApi).toHaveBeenCalledTimes(2);
    expect(mocks.writeLayoutCache).toHaveBeenLastCalledWith('account-a', expect.objectContaining({
      layouts: [cachedLayout],
      entries: { [collection.id]: expect.objectContaining({ present: true }) },
    }));
  });

  it('keeps a newer remote layout authoritative over an older account cache', async () => {
    const collection = {
      id: '126e8648-39da-4fc9-88b2-fd194d28cc5a',
      name: 'Artwork',
      createdAt: '2026-10-19T10:00:00.000Z',
      updatedAt: '2026-10-19T10:00:00.000Z',
    };
    const card = { collectionId: collection.id, cardId: 'base1-001', language: 'en', cardName: 'Alakazam', addedAt: collection.createdAt };
    const remoteLayout = { collectionId: collection.id, gridPreset: '4x4', cardOrder: [{ cardId: card.cardId, language: card.language, copyIndex: 0 }] };
    const cachedLayout = { collectionId: collection.id, gridPreset: '2x2', cardOrder: [{ cardId: card.cardId, language: card.language, copyIndex: 0 }] };
    mocks.readLayoutCache.mockResolvedValueOnce({
      version: 1,
      layouts: [cachedLayout],
      clock: 3,
      entries: { [collection.id]: { clock: 3, deviceId: 'cached-device', present: true } },
    });
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, {
      data: {
        tcgCustomCollections: [collection],
        tcgCustomCollectionCards: [card],
        tcgCustomCollectionLayouts: [remoteLayout],
        __sync: {
          version: 3,
          clock: 9,
          collections: {
            tcgCustomCollectionLayouts: { [collection.id]: { clock: 9, deviceId: 'remote-device', present: true } },
          },
        },
      },
      updatedAt: '2026-10-19T10:02:00.000Z',
    }));

    await renderSync('account-a');
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(usePrimeDexStore.getState().tcgCustomCollectionLayouts).toEqual([remoteLayout]);
    expect(mocks.fetchAppApi).toHaveBeenCalledOnce();
    expect(mocks.writeLayoutCache).toHaveBeenLastCalledWith('account-a', expect.objectContaining({ layouts: [remoteLayout] }));
  });

  it('does not replay a cached layout tombstone while the remote binder still exists', async () => {
    const collection = {
      id: '126e8648-39da-4fc9-88b2-fd194d28cc5a',
      name: 'Artwork',
      createdAt: '2026-10-19T10:00:00.000Z',
      updatedAt: '2026-10-19T10:00:00.000Z',
    };
    const card = { collectionId: collection.id, cardId: 'base1-001', language: 'en', cardName: 'Alakazam', addedAt: collection.createdAt };
    const remoteLayout = {
      collectionId: collection.id,
      gridPreset: '4x3',
      cardOrder: [{ cardId: card.cardId, language: card.language, copyIndex: 0 }],
    };
    mocks.readLayoutCache.mockResolvedValueOnce({
      version: 1,
      layouts: [],
      clock: 9,
      entries: { [collection.id]: { clock: 9, deviceId: 'cached-device', present: false } },
    });
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, {
      data: {
        tcgCustomCollections: [collection],
        tcgCustomCollectionCards: [card],
        tcgCustomCollectionLayouts: [remoteLayout],
        __sync: {
          version: 3,
          clock: 2,
          collections: {
            tcgCustomCollectionLayouts: { [collection.id]: { clock: 2, deviceId: 'remote-device', present: true } },
          },
        },
      },
      updatedAt: '2026-10-19T10:02:00.000Z',
    }));

    await renderSync('account-a');
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(usePrimeDexStore.getState().tcgCustomCollections).toEqual([collection]);
    expect(usePrimeDexStore.getState().tcgCustomCollectionCards).toEqual([{ ...card, quantity: 1 }]);
    expect(usePrimeDexStore.getState().tcgCustomCollectionLayouts).toEqual([remoteLayout]);
    expect(mocks.pruneLayoutCache).toHaveBeenCalledWith('account-a', [collection.id]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.fetchAppApi).toHaveBeenCalledOnce();
    expect(mocks.writeLayoutCache).toHaveBeenLastCalledWith('account-a', expect.objectContaining({ layouts: [remoteLayout] }));
  });

  it('keeps a custom collection locally when the cloud rejects its size and retries that saved state', async () => {
    const collection = {
      id: '126e8648-39da-4fc9-88b2-fd194d28cc5a',
      name: 'Oversized binder',
      createdAt: '2026-10-19T10:00:00.000Z',
      updatedAt: '2026-10-19T10:00:00.000Z',
    };
    const card = { collectionId: collection.id, cardId: 'base1-001', language: 'en' as const, cardName: 'Alakazam', addedAt: collection.createdAt };
    const layout = { collectionId: collection.id, gridPreset: '4x3' as const, cardOrder: [{ cardId: card.cardId, language: card.language, copyIndex: 0 }] };
    mocks.fetchAppApi
      .mockResolvedValueOnce(response(200, { data: {}, updatedAt: '2026-10-19T10:00:00.000Z' }))
      .mockResolvedValueOnce(response(413, { error: 'State payload is too large' }))
      .mockResolvedValueOnce(response(200, {
        data: {
          tcgCustomCollections: [collection],
          tcgCustomCollectionCards: [card],
          tcgCustomCollectionLayouts: [layout],
        },
        updatedAt: '2026-10-19T10:01:00.000Z',
      }));

    await renderSync();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector('output')?.textContent).toBe('ready');

    await act(async () => {
      usePrimeDexStore.setState({
        tcgCustomCollections: [collection],
        tcgCustomCollectionCards: [card],
        tcgCustomCollectionLayouts: [layout],
      });
      await vi.advanceTimersByTimeAsync(100);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(usePrimeDexStore.getState().tcgCustomCollections).toEqual([collection]);
    expect(usePrimeDexStore.getState().tcgCustomCollectionLayouts).toEqual([layout]);
    expect(container.querySelector('output')?.textContent).toBe('ready');
    expect(getSyncWriteStatus()).toEqual({ state: 'error', reason: 'too-large' });
    expect(mocks.writeLayoutCache).toHaveBeenCalledWith('account-a', expect.objectContaining({ layouts: [layout] }));
    const { toast } = await import('@/lib/toast');
    expect(toast.error).toHaveBeenCalledWith('tcg.custom_collections.document_too_large');

    await act(async () => {
      resetSyncWriteStatus();
      retrySyncAccess();
      await vi.advanceTimersByTimeAsync(100);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.fetchAppApi).toHaveBeenCalledTimes(3);
    expect(mocks.fetchAppApi.mock.calls[2]?.[1]).toMatchObject({ method: 'PUT' });
    expect(JSON.parse(String(mocks.fetchAppApi.mock.calls[2]?.[1]?.body))).toMatchObject({
      data: { tcgCustomCollections: [collection] },
    });
    expect(getSyncWriteStatus().state).toBe('saved');
  });

  it('clears investment records when the authenticated account changes or signs out', async () => {
    const lot = {
      id: '126e8648-39da-4fc9-88b2-fd194d28cc5a', cardId: 'base1-1', cardName: 'Alakazam', setId: 'base1',
      language: 'en', variant: 'normal', printing: '', condition: 'unknown', quantity: 1, unitCostCents: 2000,
      feesCents: 0, acquiredOn: null, valuation: null, createdAt: '2026-10-19T10:00:00.000Z', updatedAt: '2026-10-19T10:00:00.000Z',
    };
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { data: { tcgInvestments: [lot] }, updatedAt: null }));
    await renderSync();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(usePrimeDexStore.getState().tcgInvestments).toHaveLength(1);
    await act(async () => {
      root.render(createElement(AuthContext.Provider, { value: { enabled: true, loading: false, user: { id: 'account-b' } } as never }, createElement(SyncProbe)));
      await Promise.resolve();
    });
    expect(usePrimeDexStore.getState().tcgInvestments).toEqual([]);
    await act(async () => {
      root.render(createElement(AuthContext.Provider, { value: { enabled: true, loading: false, user: null } as never }, createElement(SyncProbe)));
      await Promise.resolve();
    });
    expect(usePrimeDexStore.getState().tcgInvestments).toEqual([]);
    expect(container.querySelector('output')?.textContent).toBe('unauthenticated');
  });

  it('keeps an investment save pending until its PUT succeeds', async () => {
    let accept: (value: Response) => void = () => undefined;
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { data: {}, updatedAt: null }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { accept = resolve; }));
    await renderSync();
    await act(async () => vi.advanceTimersByTimeAsync(1));

    let settled = false;
    const save = saveTCGInvestmentConfirmed(investmentInput);
    void save.then(() => { settled = true; });
    const lot = usePrimeDexStore.getState().tcgInvestments[0];
    expect(getSyncWriteStatus()).toEqual({ state: 'queued' });
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(settled).toBe(false);
    expect(getSyncWriteStatus()).toEqual({ state: 'saving' });

    await act(async () => {
      accept(response(200, { data: { tcgInvestments: [lot] }, updatedAt: '2026-10-20T10:00:00.000Z' }));
    });
    expect(settled).toBe(true);
    await expect(save).resolves.toEqual({ ok: true, id: lot.id });
    expect(getSyncWriteStatus()).toEqual({ state: 'saved' });
  });

  it('does not confirm a newer edit when an earlier batched PUT finishes', async () => {
    let acceptFirst: (value: Response) => void = () => undefined;
    let acceptSecond: (value: Response) => void = () => undefined;
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { data: {}, updatedAt: null }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { acceptFirst = resolve; }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { acceptSecond = resolve; }));
    await renderSync();
    await act(async () => vi.advanceTimersByTimeAsync(1));

    await act(async () => {
      usePrimeDexStore.setState({ favorites: [1] });
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(getSyncWriteStatus()).toEqual({ state: 'saving' });

    await act(async () => {
      usePrimeDexStore.setState({ favorites: [1, 2] });
      expect(getSyncWriteStatus()).toEqual({ state: 'queued' });
      acceptFirst(response(200, { data: { favorites: [1] }, updatedAt: '2026-10-20T10:00:00.000Z' }));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.fetchAppApi).toHaveBeenCalledTimes(3);
    expect(getSyncWriteStatus()).toEqual({ state: 'saving' });
    await act(async () => {
      acceptSecond(response(200, { data: { favorites: [1, 2] }, updatedAt: '2026-10-20T10:00:01.000Z' }));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getSyncWriteStatus()).toEqual({ state: 'saved' });
  });

  it('reports an oversized investment write as failed and keeps the local lot for retry', async () => {
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { data: {}, updatedAt: null }))
      .mockResolvedValueOnce(response(413, { error: 'State payload is too large' }));
    await renderSync();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    const save = saveTCGInvestmentConfirmed(investmentInput);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await expect(save).resolves.toEqual({ ok: false, reason: 'too-large' });
    expect(usePrimeDexStore.getState().tcgInvestments).toHaveLength(1);
    expect(container.querySelector('output')?.textContent).toBe('ready');
  });

  it('does not acknowledge a later concurrent edit with the earlier PUT response', async () => {
    const accept: Array<(value: Response) => void> = [];
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { data: {}, updatedAt: null }))
      .mockImplementation(() => new Promise<Response>((resolve) => { accept.push(resolve); }));
    await renderSync();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    const first = saveTCGInvestmentConfirmed(investmentInput);
    const initialLot = usePrimeDexStore.getState().tcgInvestments[0];
    await act(async () => vi.advanceTimersByTimeAsync(100));
    let secondSettled = false;
    const second = saveTCGInvestmentConfirmed({ ...investmentInput, quantity: 2 }, initialLot.id);
    void second.then(() => { secondSettled = true; });
    const laterLot = usePrimeDexStore.getState().tcgInvestments[0];
    await act(async () => {
      accept[0](response(200, { data: { tcgInvestments: [initialLot] }, updatedAt: '2026-10-20T10:00:00.000Z' }));
    });
    await expect(first).resolves.toEqual({ ok: true, id: initialLot.id });
    expect(secondSettled).toBe(false);
    expect(usePrimeDexStore.getState().tcgInvestments[0].quantity).toBe(2);
    await act(async () => {
      accept[1](response(200, { data: { tcgInvestments: [laterLot] }, updatedAt: '2026-10-20T10:00:01.000Z' }));
    });
    await expect(second).resolves.toEqual({ ok: true, id: laterLot.id });
  });

  it('bounds a hung PUT, keeps the local edit, and ignores a late acceptance', async () => {
    let accept: (value: Response) => void = () => undefined;
    let signal: AbortSignal | undefined;
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { data: {}, updatedAt: null }))
      .mockImplementationOnce((_url, options: RequestInit) => {
        signal = options.signal ?? undefined;
        return new Promise<Response>((resolve) => { accept = resolve; });
      });
    await renderSync();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    const save = saveTCGInvestmentConfirmed(investmentInput);
    const lot = usePrimeDexStore.getState().tcgInvestments[0];
    await act(async () => vi.advanceTimersByTimeAsync(31_300));
    await expect(save).resolves.toEqual({ ok: false, reason: 'unavailable' });
    expect(signal?.aborted).toBe(true);
    expect(usePrimeDexStore.getState().tcgInvestments).toHaveLength(1);
    await act(async () => {
      accept(response(200, { data: { tcgInvestments: [lot] }, updatedAt: '2026-10-20T10:00:00.000Z' }));
    });
    expect(usePrimeDexStore.getState().tcgInvestments).toHaveLength(1);
  });

  it('rejects a pending save when the account changes', async () => {
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { data: {}, updatedAt: null }));
    await renderSync();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    const save = saveTCGInvestmentConfirmed(investmentInput);
    await act(async () => {
      root.render(createElement(AuthContext.Provider, { value: { enabled: true, loading: false, user: { id: 'account-b' } } as never }, createElement(SyncProbe)));
    });
    await expect(save).resolves.toEqual({ ok: false, reason: 'session-changed' });
  });

  it('does not report success when the accepted snapshot omits the requested lot', async () => {
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { data: {}, updatedAt: null }))
      .mockResolvedValueOnce(response(200, { data: { tcgInvestments: [] }, updatedAt: '2026-10-20T10:00:00.000Z' }))
      .mockResolvedValueOnce(response(413, { error: 'State payload is too large' }));
    await renderSync();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    const save = saveTCGInvestmentConfirmed(investmentInput);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await expect(save).resolves.toEqual({ ok: false, reason: 'conflict' });
    expect(usePrimeDexStore.getState().tcgInvestments).toEqual([]);

    // The later local edit stays available after rejection without restoring
    // the investment excluded from the earlier accepted server response.
    await act(async () => {
      usePrimeDexStore.setState({ tcgWishlistCards: ['base1-2'] });
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(usePrimeDexStore.getState().tcgWishlistCards).toEqual(['base1-2']);
    expect(usePrimeDexStore.getState().tcgInvestments).toEqual([]);
  });

  it('preserves a newer in-flight edit when its write is rejected', async () => {
    const respond: Array<(value: Response) => void> = [];
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { data: {}, updatedAt: null }))
      .mockImplementation(() => new Promise<Response>((resolve) => { respond.push(resolve); }));
    await renderSync();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    const first = saveTCGInvestmentConfirmed(investmentInput);
    const lot = usePrimeDexStore.getState().tcgInvestments[0];
    await act(async () => vi.advanceTimersByTimeAsync(100));
    const newer = saveTCGInvestmentConfirmed({ ...investmentInput, quantity: 2 }, lot.id);
    await act(async () => {
      respond[0](response(200, { data: { tcgInvestments: [] }, updatedAt: '2026-10-20T10:00:00.000Z' }));
    });
    await expect(first).resolves.toEqual({ ok: false, reason: 'conflict' });
    expect(usePrimeDexStore.getState().tcgInvestments[0].quantity).toBe(2);

    await act(async () => { respond[1](response(413, { error: 'State payload is too large' })); });
    await expect(newer).resolves.toEqual({ ok: false, reason: 'too-large' });
    expect(usePrimeDexStore.getState().tcgInvestments[0]?.quantity).toBe(2);
  });

  it('rejects an invalid successful write response instead of assuming the request was accepted', async () => {
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { data: {}, updatedAt: null }))
      .mockResolvedValueOnce(response(200, { updatedAt: '2026-10-20T10:00:00.000Z' }));
    await renderSync();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    const save = saveTCGInvestmentConfirmed(investmentInput);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await expect(save).resolves.toEqual({ ok: false, reason: 'invalid' });
    expect(usePrimeDexStore.getState().tcgInvestments).toHaveLength(1);
  });

  it('rejects an in-flight save when offline and ignores its later completion', async () => {
    let accept: (value: Response) => void = () => undefined;
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { data: {}, updatedAt: null }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { accept = resolve; }));
    await renderSync();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    const save = saveTCGInvestmentConfirmed(investmentInput);
    const lot = usePrimeDexStore.getState().tcgInvestments[0];
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await act(async () => { window.dispatchEvent(new Event('offline')); });
    await expect(save).resolves.toEqual({ ok: false, reason: 'unavailable' });
    expect(usePrimeDexStore.getState().tcgInvestments).toEqual([]);
    await act(async () => {
      accept(response(200, { data: { tcgInvestments: [lot] }, updatedAt: '2026-10-20T10:00:00.000Z' }));
    });
    expect(usePrimeDexStore.getState().tcgInvestments).toEqual([]);
    expect(container.querySelector('output')?.textContent).toBe('unavailable');
  });

  it('retries an ambiguous timed-out creation with the same UUID after the server committed it', async () => {
    const creationId = '126e8648-39da-4fc9-88b2-fd194d28cc5a';
    let committed: { data: object; expectedUpdatedAt: string | null } | undefined;
    const acceptedWrites: Array<{ tcgInvestments: TCGInvestment[] }> = [];
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { data: {}, updatedAt: null }))
      .mockImplementationOnce((_url, options: RequestInit) => {
        committed = JSON.parse(options.body as string) as typeof committed;
        return new Promise<Response>(() => undefined);
      })
      .mockImplementationOnce(() => new Promise<Response>(() => undefined))
      .mockImplementationOnce(() => new Promise<Response>(() => undefined))
      .mockImplementationOnce(() => Promise.resolve(response(409, { data: committed?.data, updatedAt: '2026-10-20T10:00:00.000Z' })))
      .mockImplementationOnce((_url, options: RequestInit) => {
        const payload = JSON.parse(options.body as string) as { data: { tcgInvestments: TCGInvestment[] } };
        acceptedWrites.push(payload.data);
        return Promise.resolve(response(200, { data: payload.data, updatedAt: '2026-10-20T10:00:01.000Z' }));
      });
    await renderSync();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    const first = saveTCGInvestmentConfirmed(investmentInput, undefined, creationId);
    expect(usePrimeDexStore.getState().tcgInvestments[0].id).toBe(creationId);
    await act(async () => vi.advanceTimersByTimeAsync(31_300));
    await expect(first).resolves.toEqual({ ok: false, reason: 'unavailable' });
    expect(usePrimeDexStore.getState().tcgInvestments).toHaveLength(1);
    const retry = saveTCGInvestmentConfirmed(investmentInput, undefined, creationId);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await expect(retry).resolves.toEqual({ ok: true, id: creationId });
    expect(acceptedWrites).toHaveLength(1);
    expect(acceptedWrites[0].tcgInvestments.map((lot) => lot.id)).toEqual([creationId]);
    expect(usePrimeDexStore.getState().tcgInvestments.map((lot) => lot.id)).toEqual([creationId]);
  });

  it('reports a superseded draft as a conflict instead of acknowledging a different edit', async () => {
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, { data: {}, updatedAt: null }))
      .mockImplementationOnce((_url, options: RequestInit) => {
        const payload = JSON.parse(options.body as string) as { data: object };
        return Promise.resolve(response(200, { data: payload.data, updatedAt: '2026-10-20T10:00:00.000Z' }));
      });
    await renderSync();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    const save = saveTCGInvestmentConfirmed(investmentInput);
    const lot = usePrimeDexStore.getState().tcgInvestments[0];
    usePrimeDexStore.getState().saveTCGInvestment({ ...investmentInput, quantity: 2 }, lot.id);
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    await expect(save).resolves.toEqual({ ok: false, reason: 'conflict' });
    expect(usePrimeDexStore.getState().tcgInvestments).toHaveLength(1);
    expect(usePrimeDexStore.getState().tcgInvestments[0].quantity).toBe(2);
  });

  it('resolves unauthenticated when cloud auth is disabled and unavailable when session check is unavailable', async () => {
    await act(async () => {
      root.render(createElement(
        AuthContext.Provider,
        { value: { enabled: false, loading: false, sessionStatus: 'resolved', user: null } as never },
        createElement(SyncProbe),
      ));
      await Promise.resolve();
    });
    expect(container.querySelector('output')?.textContent).toBe('unauthenticated');

    await act(async () => {
      root.render(createElement(
        AuthContext.Provider,
        { value: { enabled: true, loading: false, sessionStatus: 'unavailable', user: null } as never },
        createElement(SyncProbe),
      ));
      await Promise.resolve();
    });
    expect(container.querySelector('output')?.textContent).toBe('unavailable');
  });

  it('fails fast when offline on mount and recovers on retry even if navigator.onLine stays false', async () => {
    const onLineDescriptor = Object.getOwnPropertyDescriptor(window.navigator, 'onLine');
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    mocks.fetchAppApi
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(response(200, { data: {}, updatedAt: null }));
    try {
      await renderSync();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(container.querySelector('output')?.textContent).toBe('unavailable');
      expect(mocks.fetchAppApi).toHaveBeenCalledTimes(1);
      expect(mocks.fetchAppApi).toHaveBeenCalledWith('/api/user-state', expect.any(Object));

      await act(async () => {
        retrySyncAccess();
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(container.querySelector('output')?.textContent).toBe('ready');
      expect(mocks.fetchAppApi).toHaveBeenCalledTimes(2);
    } finally {
      if (onLineDescriptor) Object.defineProperty(window.navigator, 'onLine', onLineDescriptor);
      else delete (window.navigator as { onLine?: boolean }).onLine;
    }
  });

  it('loads /api/user-state and becomes ready even when navigator.onLine falsely reports false', async () => {
    const onLineDescriptor = Object.getOwnPropertyDescriptor(window.navigator, 'onLine');
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, {
      data: { favorites: [25] },
      updatedAt: '2026-10-20T09:00:00.000Z',
    }));
    try {
      await renderSync();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(mocks.fetchAppApi).toHaveBeenCalledTimes(1);
      expect(mocks.fetchAppApi).toHaveBeenCalledWith('/api/user-state', expect.any(Object));
      expect(container.querySelector('output')?.textContent).toBe('ready');
      expect(usePrimeDexStore.getState().favorites).toEqual([25]);
    } finally {
      if (onLineDescriptor) Object.defineProperty(window.navigator, 'onLine', onLineDescriptor);
      else delete (window.navigator as { onLine?: boolean }).onLine;
    }
  });

  it('hydrates optimistically from IndexedDB while /api/user-state is pending and reconciles newer multi-device changes', async () => {
    const cacheKey = 'lunidex-user-state-v1:account-a';
    mocks.idbStore.set(cacheKey, {
      data: {
        favorites: [25],
        tcgWishlistCards: ['base1-4'],
        __sync: {
          version: 3,
          clock: 4,
          collections: {
            favorites: { '25': { clock: 4, deviceId: 'device-a', present: true } },
            tcgWishlistCards: { 'base1-4': { clock: 4, deviceId: 'device-a', present: true } },
          },
        },
      },
      updatedAt: '2026-10-20T09:00:00.000Z',
    });

    let resolveRemote!: (value: Response) => void;
    mocks.fetchAppApi.mockImplementationOnce(() => new Promise<Response>((resolve) => {
      resolveRemote = resolve;
    }));

    await renderSync('account-a');
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('output')?.textContent).toBe('ready');
    expect(usePrimeDexStore.getState().favorites).toEqual([25]);
    expect(usePrimeDexStore.getState().tcgWishlistCards).toEqual(['base1-4']);

    await act(async () => {
      resolveRemote(response(200, {
        data: {
          favorites: [25, 150],
          tcgWishlistCards: ['base1-4', 'base1-10'],
          __sync: {
            version: 3,
            clock: 6,
            collections: {
              favorites: {
                '25': { clock: 4, deviceId: 'device-a', present: true },
                '150': { clock: 6, deviceId: 'device-b', present: true },
              },
              tcgWishlistCards: {
                'base1-4': { clock: 4, deviceId: 'device-a', present: true },
                'base1-10': { clock: 6, deviceId: 'device-b', present: true },
              },
            },
          },
        },
        updatedAt: '2026-10-20T10:00:00.000Z',
      }));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('output')?.textContent).toBe('ready');
    expect(usePrimeDexStore.getState().favorites).toEqual([150, 25]);
    expect(usePrimeDexStore.getState().tcgWishlistCards).toEqual(['base1-10', 'base1-4']);
    expect(mocks.idbStore.get(cacheKey)).toEqual({
      data: expect.objectContaining({
        favorites: [25, 150],
        tcgWishlistCards: ['base1-4', 'base1-10'],
      }),
      updatedAt: '2026-10-20T10:00:00.000Z',
    });
  });

  it('strictly isolates IndexedDB user-state caches across accounts', async () => {
    mocks.idbStore.set('lunidex-user-state-v1:user-a', {
      data: {
        favorites: [25],
        tcgWishlistCards: ['base1-4'],
      },
      updatedAt: '2026-10-20T09:00:00.000Z',
    });

    await renderSync('user-b');
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.idbGet).toHaveBeenCalledWith('lunidex-user-state-v1:user-b');
    expect(mocks.idbGet).not.toHaveBeenCalledWith('lunidex-user-state-v1:user-a');
    expect(container.querySelector('output')?.textContent).toBe('checking');
    expect(usePrimeDexStore.getState().favorites).toEqual([]);
    expect(usePrimeDexStore.getState().tcgWishlistCards).toEqual([]);
  });

  it('deletes the user-scoped IndexedDB cache on sign-out or session expiration', async () => {
    const cacheKey = 'lunidex-user-state-v1:user-a';
    mocks.idbStore.set(cacheKey, {
      data: { favorites: [25] },
      updatedAt: '2026-10-20T09:00:00.000Z',
    });
    mocks.fetchAppApi.mockResolvedValueOnce(response(200, {
      data: { favorites: [25] },
      updatedAt: '2026-10-20T09:00:00.000Z',
    }));

    await renderSync('user-a');
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('output')?.textContent).toBe('ready');
    expect(mocks.idbStore.has(cacheKey)).toBe(true);

    await act(async () => {
      root.render(createElement(
        AuthContext.Provider,
        { value: { enabled: true, loading: false, sessionStatus: 'resolved', user: null } as never },
        createElement(SyncProbe),
      ));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('output')?.textContent).toBe('unauthenticated');
    expect(mocks.idbDel).toHaveBeenCalledWith(cacheKey);
    expect(mocks.idbStore.has(cacheKey)).toBe(false);
    expect(usePrimeDexStore.getState().favorites).toEqual([]);
  });

  it('retries boundedly on 429 (respecting Retry-After capped at 2000ms) and 503', async () => {
    mocks.fetchAppApi
      .mockResolvedValueOnce(response(429, { error: 'Too many requests' }, { 'Retry-After': '10' }))
      .mockResolvedValueOnce(response(503, { error: 'Unavailable' }))
      .mockResolvedValueOnce(response(200, { data: { favorites: [25] }, updatedAt: '2026-10-20T10:00:00.000Z' }));

    await renderSync('account-a');
    expect(mocks.fetchAppApi).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(mocks.fetchAppApi).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(mocks.fetchAppApi).toHaveBeenCalledTimes(3);
    expect(container.querySelector('output')?.textContent).toBe('ready');
    expect(usePrimeDexStore.getState().favorites).toEqual([25]);
  });

  it('preserves local edits while offline, persists to IndexedDB, and flushes PUT when online returns', async () => {
    mocks.fetchAppApi
      .mockResolvedValueOnce(response(200, { data: { favorites: [1] }, updatedAt: '2026-10-20T09:00:00.000Z' }))
      .mockImplementationOnce((_path: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { data: unknown };
        return Promise.resolve(response(200, { data: body.data, updatedAt: '2026-10-20T10:00:00.000Z' }));
      });

    await renderSync('account-a');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(container.querySelector('output')?.textContent).toBe('ready');

    await act(async () => {
      window.dispatchEvent(new Event('offline'));
      await Promise.resolve();
    });
    expect(container.querySelector('output')?.textContent).toBe('unavailable');

    await act(async () => {
      usePrimeDexStore.setState({ favorites: [1, 25], tcgWishlistCards: ['base1-4'] });
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(usePrimeDexStore.getState().favorites).toEqual([1, 25]);
    expect(usePrimeDexStore.getState().tcgWishlistCards).toEqual(['base1-4']);
    expect(mocks.idbStore.get('lunidex-user-state-v1:account-a')).toEqual({
      data: expect.objectContaining({
        favorites: [1, 25],
        tcgWishlistCards: ['base1-4'],
      }),
      updatedAt: '2026-10-20T09:00:00.000Z',
      hasPendingLocalChanges: true,
    });

    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(container.querySelector('output')?.textContent).toBe('ready');
    expect(mocks.fetchAppApi).toHaveBeenCalledTimes(2);
    expect(mocks.fetchAppApi.mock.calls[1]?.[1]).toMatchObject({ method: 'PUT' });
    expect(JSON.parse(String(mocks.fetchAppApi.mock.calls[1]?.[1]?.body))).toMatchObject({
      data: expect.objectContaining({
        favorites: [1, 25],
        tcgWishlistCards: ['base1-4'],
      }),
    });
  });

  it('restores ready status when retrySyncAccess flushes pending local changes after offline', async () => {
    mocks.fetchAppApi
      .mockResolvedValueOnce(response(200, { data: { favorites: [1] }, updatedAt: '2026-10-20T09:00:00.000Z' }))
      .mockImplementationOnce((_path: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { data: unknown };
        return Promise.resolve(response(200, { data: body.data, updatedAt: '2026-10-20T10:00:00.000Z' }));
      });

    await renderSync('account-a');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(container.querySelector('output')?.textContent).toBe('ready');

    await act(async () => {
      window.dispatchEvent(new Event('offline'));
      await Promise.resolve();
    });
    expect(container.querySelector('output')?.textContent).toBe('unavailable');

    await act(async () => {
      usePrimeDexStore.setState({ favorites: [1, 25] });
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(container.querySelector('output')?.textContent).toBe('unavailable');

    await act(async () => {
      retrySyncAccess();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(mocks.fetchAppApi).toHaveBeenCalledTimes(2);
    expect(mocks.fetchAppApi.mock.calls[1]?.[0]).toBe('/api/user-state');
    expect(mocks.fetchAppApi.mock.calls[1]?.[1]).toMatchObject({ method: 'PUT' });
    expect(container.querySelector('output')?.textContent).toBe('ready');
  });

  it('triggers retrySession() on 401 from /api/user-state instead of staying stuck on unavailable', async () => {
    const retrySession = vi.fn();
    mocks.fetchAppApi.mockResolvedValueOnce(response(401, { error: 'Authentication required' }));

    await act(async () => {
      root.render(createElement(
        AuthContext.Provider,
        { value: { enabled: true, loading: false, sessionStatus: 'resolved', user: { id: 'account-a' }, retrySession } as never },
        createElement(SyncProbe),
      ));
      await vi.advanceTimersByTimeAsync(1);
    });

    expect(retrySession).toHaveBeenCalledOnce();
    expect(container.querySelector('output')?.textContent).toBe('unauthenticated');
    expect(mocks.reportFallback).toHaveBeenCalledWith('sync-unavailable', {
      feature: 'sync',
      operation: 'load-user-state',
      status: 401,
      error_type: 'AuthExpired',
    });
  });

  it('reports structured Sentry telemetry on persistent 503 sync failures without PII', async () => {
    mocks.fetchAppApi
      .mockResolvedValueOnce(response(503, { error: 'Database unavailable' }))
      .mockResolvedValueOnce(response(503, { error: 'Database unavailable' }))
      .mockResolvedValueOnce(response(503, { error: 'Database unavailable' }));

    await renderSync('account-a');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_200);
    });

    expect(container.querySelector('output')?.textContent).toBe('unavailable');
    expect(mocks.reportFallback).toHaveBeenCalledWith('sync-unavailable', {
      feature: 'sync',
      operation: 'load-user-state',
      status: 503,
      error_type: 'Http5xx',
    });
    expect(mocks.reportSentryException).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'RemoteStateError', status: 503 }),
      {
        feature: 'sync',
        operation: 'load-user-state',
        status: 503,
        error_type: 'Http5xx',
      },
    );
  });

  it('reconciles a 409 conflict after a timed-out PUT without duplicating committed items', async () => {
    let committedPayload: Record<string, unknown> | null = null;
    const putPayloads: Array<Record<string, unknown>> = [];

    mocks.fetchAppApi
      .mockResolvedValueOnce(response(200, { data: { favorites: [] }, updatedAt: '2026-10-20T09:00:00.000Z' }))
      .mockImplementationOnce((_path: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { data: Record<string, unknown> };
        committedPayload = body.data;
        // Simulate server committing the item while the response never arrives before the 10_000ms timeout.
        return new Promise<Response>(() => undefined);
      })
      .mockImplementationOnce((_path: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { data: Record<string, unknown> };
        putPayloads.push(body.data);
        return Promise.resolve(response(409, {
          data: committedPayload,
          updatedAt: '2026-10-20T10:00:00.000Z',
        }));
      })
      .mockImplementationOnce((_path: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { data: Record<string, unknown> };
        putPayloads.push(body.data);
        return Promise.resolve(response(200, {
          data: body.data,
          updatedAt: '2026-10-20T10:01:00.000Z',
        }));
      });

    await renderSync('account-a');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(container.querySelector('output')?.textContent).toBe('ready');

    await act(async () => {
      usePrimeDexStore.setState({ favorites: [25] });
      await vi.advanceTimersByTimeAsync(100);
    });

    // Advance past the 10_000ms PUT timeout + 300ms retry delay inside saveRemoteState,
    // which receives 409 and triggers the reconciled PUT.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_300);
    });

    expect(container.querySelector('output')?.textContent).toBe('ready');
    expect(getSyncWriteStatus().state).toBe('saved');
    expect(usePrimeDexStore.getState().favorites).toEqual([25]);
    expect(putPayloads.at(-1)?.favorites).toEqual([25]);
    expect(mocks.idbStore.get('lunidex-user-state-v1:account-a')).toEqual({
      data: expect.objectContaining({ favorites: [25] }),
      updatedAt: '2026-10-20T10:01:00.000Z',
    });
  });

  it('merges newer multi-device data from a 409 conflict after a timed-out PUT without overwriting either device', async () => {
    const putPayloads: Array<Record<string, unknown>> = [];

    mocks.fetchAppApi
      .mockResolvedValueOnce(response(200, { data: { favorites: [] }, updatedAt: '2026-10-20T09:00:00.000Z' }))
      .mockImplementationOnce(() => new Promise<Response>(() => undefined))
      .mockImplementationOnce((_path: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { data: Record<string, unknown> };
        putPayloads.push(body.data);
        return Promise.resolve(response(409, {
          data: {
            favorites: [150],
            tcgWishlistCards: ['base1-4'],
            __sync: {
              version: 3,
              clock: 5,
              collections: {
                favorites: {
                  '150': { clock: 5, deviceId: 'device-b', present: true },
                },
                tcgWishlistCards: {
                  'base1-4': { clock: 5, deviceId: 'device-b', present: true },
                },
              },
            },
          },
          updatedAt: '2026-10-20T10:00:00.000Z',
        }));
      })
      .mockImplementationOnce((_path: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { data: Record<string, unknown> };
        putPayloads.push(body.data);
        return Promise.resolve(response(200, {
          data: body.data,
          updatedAt: '2026-10-20T10:01:00.000Z',
        }));
      });

    await renderSync('account-a');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(container.querySelector('output')?.textContent).toBe('ready');

    await act(async () => {
      usePrimeDexStore.setState({ favorites: [25] });
      await vi.advanceTimersByTimeAsync(100);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_300);
    });

    expect(container.querySelector('output')?.textContent).toBe('ready');
    expect(getSyncWriteStatus().state).toBe('saved');
    expect(usePrimeDexStore.getState().favorites).toEqual(expect.arrayContaining([25, 150]));
    expect(usePrimeDexStore.getState().favorites).toHaveLength(2);
    expect(usePrimeDexStore.getState().tcgWishlistCards).toEqual(['base1-4']);
    expect(putPayloads.at(-1)?.favorites).toEqual(expect.arrayContaining([25, 150]));
    expect(putPayloads.at(-1)?.favorites).toHaveLength(2);
    expect(putPayloads.at(-1)?.tcgWishlistCards).toEqual(['base1-4']);
  });

  it('preserves unsynced local edits in IndexedDB across 401 session expiration and syncs them on re-sign-in', async () => {
    const cacheKey = 'lunidex-user-state-v1:user-a';
    const retrySession = vi.fn();

    mocks.fetchAppApi
      .mockResolvedValueOnce(response(200, { data: { favorites: [] }, updatedAt: '2026-10-20T09:00:00.000Z' }))
      .mockResolvedValueOnce(response(401, { error: 'Authentication required' }));

    await act(async () => {
      root.render(createElement(
        AuthContext.Provider,
        { value: { enabled: true, loading: false, sessionStatus: 'resolved', user: { id: 'user-a' }, retrySession } as never },
        createElement(SyncProbe),
      ));
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(container.querySelector('output')?.textContent).toBe('ready');

    await act(async () => {
      usePrimeDexStore.setState({ favorites: [25] });
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(retrySession).toHaveBeenCalledOnce();
    expect(mocks.idbStore.get(cacheKey)).toEqual({
      data: expect.objectContaining({ favorites: [25] }),
      updatedAt: '2026-10-20T09:00:00.000Z',
      hasPendingLocalChanges: true,
    });

    await act(async () => {
      root.render(createElement(
        AuthContext.Provider,
        { value: { enabled: true, loading: false, sessionStatus: 'resolved', user: null } as never },
        createElement(SyncProbe),
      ));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('output')?.textContent).toBe('unauthenticated');
    expect(mocks.idbDel).not.toHaveBeenCalledWith(cacheKey);
    expect(mocks.idbStore.get(cacheKey)).toEqual({
      data: expect.objectContaining({ favorites: [25] }),
      updatedAt: '2026-10-20T09:00:00.000Z',
      hasPendingLocalChanges: true,
    });

    // Re-sign in as user-a: remote still has older empty favorites, so init() must reconcile and push [25].
    mocks.fetchAppApi
      .mockResolvedValueOnce(response(200, { data: { favorites: [] }, updatedAt: '2026-10-20T09:00:00.000Z' }))
      .mockImplementationOnce((_path: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { data: Record<string, unknown> };
        return Promise.resolve(response(200, {
          data: body.data,
          updatedAt: '2026-10-20T10:00:00.000Z',
        }));
      });

    await act(async () => {
      root.render(createElement(
        AuthContext.Provider,
        { value: { enabled: true, loading: false, sessionStatus: 'resolved', user: { id: 'user-a' } } as never },
        createElement(SyncProbe),
      ));
      await vi.advanceTimersByTimeAsync(1);
    });

    expect(container.querySelector('output')?.textContent).toBe('ready');
    expect(usePrimeDexStore.getState().favorites).toEqual([25]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    const putCall = mocks.fetchAppApi.mock.calls.find((call, index) => index >= 2 && call[1]?.method === 'PUT');
    expect(putCall).toBeDefined();
    expect(JSON.parse(String(putCall?.[1]?.body))).toMatchObject({
      data: expect.objectContaining({ favorites: [25] }),
    });
    expect(mocks.idbStore.get(cacheKey)).toEqual({
      data: expect.objectContaining({ favorites: [25] }),
      updatedAt: '2026-10-20T10:00:00.000Z',
    });
  });

  it('reconciles and pushes pending local edits from IndexedDB after a reload or version change', async () => {
    const cacheKey = 'lunidex-user-state-v1:user-a';
    mocks.idbStore.set(cacheKey, {
      data: {
        favorites: [25],
        __sync: {
          version: 3,
          clock: 4,
          collections: {
            favorites: { '25': { clock: 4, deviceId: 'device-a', present: true } },
          },
        },
      },
      updatedAt: '2026-10-20T09:00:00.000Z',
      hasPendingLocalChanges: true,
    });

    mocks.fetchAppApi
      .mockResolvedValueOnce(response(200, { data: { favorites: [] }, updatedAt: '2026-10-20T09:00:00.000Z' }))
      .mockImplementationOnce((_path: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { data: Record<string, unknown> };
        return Promise.resolve(response(200, {
          data: body.data,
          updatedAt: '2026-10-20T10:00:00.000Z',
        }));
      });

    await renderSync('user-a');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    expect(container.querySelector('output')?.textContent).toBe('ready');
    expect(usePrimeDexStore.getState().favorites).toEqual([25]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(mocks.fetchAppApi).toHaveBeenCalledTimes(2);
    expect(mocks.fetchAppApi.mock.calls[1]?.[1]).toMatchObject({ method: 'PUT' });
    expect(JSON.parse(String(mocks.fetchAppApi.mock.calls[1]?.[1]?.body))).toMatchObject({
      data: expect.objectContaining({ favorites: [25] }),
    });
    expect(mocks.idbStore.get(cacheKey)).toEqual({
      data: expect.objectContaining({ favorites: [25] }),
      updatedAt: '2026-10-20T10:00:00.000Z',
    });
  });
});
