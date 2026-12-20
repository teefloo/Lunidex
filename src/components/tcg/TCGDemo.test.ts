// @vitest-environment jsdom

import { act, createElement, StrictMode, type AnchorHTMLAttributes } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TCGSetAlbumData } from '@/types/tcg';

const mocks = vi.hoisted(() => ({
  auth: { enabled: true, loading: false, user: null as null | { id: string }, retrySession: vi.fn() },
  track: vi.fn().mockResolvedValue(true),
  queryEnabled: [] as boolean[],
  queryRetry: [] as (boolean | undefined)[],
  queryOptions: [] as Array<{ queryKey: readonly unknown[]; queryFn?: (context?: { signal?: AbortSignal }) => Promise<unknown>; enabled?: boolean; retry?: boolean }>,
  queryError: false,
  catalogLoading: false,
  albumLoading: false,
  album: null as TCGSetAlbumData | null,
  catalogError: false,
  activationSets: [] as Array<{ id: string; name: string; totalCards: number; releaseRank: number; dataLanguage: string }>,
  getAllSets: vi.fn().mockResolvedValue([]),
  fetchCollectionSetCatalog: vi.fn().mockImplementation(async () => mocks.activationSets),
  getSetById: vi.fn().mockResolvedValue(null),
  queryRefetch: vi.fn().mockResolvedValue(undefined),
  trackStart: vi.fn(),
  setTrackingIdentity: vi.fn(),
  setDetailLoading: false,
  consent: { productMeasurement: 'granted' },
  search: '',
  fetchAppApi: vi.fn(),
}));

vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/app-api', () => ({ fetchAppApi: mocks.fetchAppApi }));
vi.mock('@/hooks/useMounted', () => ({ useMounted: () => true }));
vi.mock('@/hooks/useLocaleHref', () => ({ useClientLanguage: () => 'en', useLocaleHref: () => (path: string) => `/en${path}` }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }), usePathname: () => '/en/tcg/start', useSearchParams: () => new URLSearchParams(mocks.search) }));
vi.mock('next/link', () => ({ default: ({ children, href, className }: AnchorHTMLAttributes<HTMLAnchorElement>) => createElement('a', { href, className }, children) }));
vi.mock('next/dynamic', async () => {
  const { lazy, Suspense } = await import('react');
  return {
    default: (loader: () => Promise<React.ComponentType<Record<string, unknown>> | { default: React.ComponentType<Record<string, unknown>> }>) => {
      if (loader.toString().includes('AuthModal')) {
        return function AuthModalMock({ initialMode, onOpenChange }: { initialMode?: string; onOpenChange?: (open: boolean) => void }) {
          return initialMode ? createElement('div', { role: 'dialog', 'data-mode': initialMode }, createElement('button', { onClick: () => onOpenChange?.(false) }, 'Close signup')) : null;
        };
      }
      let Resolved: React.ComponentType<Record<string, unknown>> | null = null;
      const promise = loader().then((mod) => {
        Resolved = typeof mod === 'function' ? mod : mod.default;
        return { default: Resolved };
      });
      const LazyComponent = lazy(() => promise);
      return function DynamicMock(props: Record<string, unknown>) {
        if (Resolved) return createElement(Resolved, props);
        return createElement(Suspense, { fallback: null }, createElement(LazyComponent, props));
      };
    },
  };
});
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ getQueryData: () => undefined }), useQueries: () => [], useQuery: (options: { queryKey: readonly unknown[]; queryFn?: (context?: { signal?: AbortSignal }) => Promise<unknown>; enabled?: boolean; retry?: boolean }) => {
  mocks.queryOptions.push(options);
  mocks.queryEnabled.push(Boolean(options.enabled));
  mocks.queryRetry.push(options.retry);
  const isAlbumQuery = options.queryKey.includes('collection-set-album-v3');
  const isActivationQuery = options.queryKey.includes('activation-sets');
  const isCollectionCatalogQuery = options.queryKey.includes('collection-sets');
  const isSetDetailQuery = options.queryKey.includes('activation-set-details');
  const isError = (isAlbumQuery && mocks.queryError) || ((isActivationQuery || isCollectionCatalogQuery) && mocks.catalogError);
  const isPending = (isAlbumQuery && mocks.albumLoading) || ((isActivationQuery || isCollectionCatalogQuery) && mocks.catalogLoading);
  return { data: isError || isPending ? null : isAlbumQuery ? mocks.album : isActivationQuery || isCollectionCatalogQuery ? mocks.activationSets : null, isPending, isLoading: isPending || (isSetDetailQuery && mocks.setDetailLoading), isError, isFetching: false, refetch: mocks.queryRefetch };
} }));
vi.mock('@/lib/api/tcg', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/tcg')>();
  return {
    ...actual,
    getAllSets: mocks.getAllSets,
    fetchCollectionSetCatalog: mocks.fetchCollectionSetCatalog,
    getSetById: mocks.getSetById,
  };
});
vi.mock('@/lib/i18n', async () => {
  const { createInstance } = await import('i18next');
  const { default: en } = await import('@/lib/i18n/en');
  const instance = createInstance();
  await instance.init({ lng: 'en', resources: { en }, interpolation: { escapeValue: false } });
  return { useTranslation: () => ({ t: instance.t.bind(instance) }) };
});
vi.mock('@/lib/product-measurement', () => ({
  getProductConsent: () => mocks.consent, getServerProductConsent: () => mocks.consent,
  subscribeProductConsent: () => () => {},
  trackProductEvent: mocks.track, trackReturnAfterActivation: vi.fn(), trackTcgStartOpened: mocks.trackStart,
  setProductTrackingIdentity: mocks.setTrackingIdentity,
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn() } }));
vi.mock('@/components/layout/Header', () => ({ default: () => null }));
vi.mock('@/components/auth/SyncRequiredPanel', () => ({ SyncRequiredPanel: () => createElement('p', null, 'Account required') }));
vi.mock('./TCGCardImage', () => ({ TCGCardImage: () => null }));
vi.mock('./TCGImageWithFallback', () => ({ TCGImageWithFallback: () => null }));
vi.mock('./TCGHolographicCard', () => ({ TCGHolographicCard: () => null }));
vi.mock('./TCGCollectionLanguageDialog', () => ({ TCGCollectionLanguageDialog: () => null }));
vi.mock('./TCGLanguageSelector', () => ({ TCGLanguageSelector: () => null }));
vi.mock('./TCGPageTabs', () => ({ TCGPageTabs: () => null }));
vi.mock('./TCGCollectionVariantSheet', () => ({ TCGCollectionVariantSheet: () => null }));

import { TCGSetAlbumPage } from '@/app/(request-rendered)/tcg/collection/[language]/TCGSetAlbumPage';
import { TCGStartPage } from '@/app/(request-rendered)/tcg/start/TCGStartPage';
import { TCGCollectionPage } from '@/app/(request-rendered)/tcg/collection/TCGCollectionPage';
import { usePrimeDexStore } from '@/store/primedex';
import { onSyncAccessRequired, onSyncAccessRetry, setSyncAccessStatus } from '@/store/sync-access';
import { encodeTCGCollectionKey, getTCGCollectionCardIds, getTCGCollectionCardIdentity, getTCGCollectionCardQuantity } from '@/lib/tcg-collections';
import { getPendingTCGDemoTransfer, savePendingTCGDemoTransfer } from '@/lib/tcg-demo-transfer';
import { rejectPendingSyncChanges } from '@/lib/sync-confirmation';

function album(setId = 'base1'): TCGSetAlbumData {
  return { set: { id: setId, name: 'Base Set', totalCards: 2 }, dataLanguage: 'en', cards: [
    { id: `${setId}-1`, localId: '1', name: 'Alakazam', rarity: 'Rare' },
    { id: `${setId}-2`, localId: '2', name: 'Bulbasaur', rarity: 'Common' },
  ] };
}

describe('TCG demo and account boundaries', () => {
  let container: HTMLDivElement;
  let root: Root;
  const render = async (setId = 'base1', language = 'en', attribution?: { source?: string; campaign?: string }) => act(async () => root.render(createElement(TCGSetAlbumPage, { setId, language, activation: true, ...attribution })));
  const click = async (button: Element | null | undefined) => {
    expect(button).toBeInstanceOf(HTMLButtonElement);
    await act(async () => (button as HTMLButtonElement).click());
  };
  const cardButton = (name: string, owned = false) => Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-label^="Demo: mark "]'))
    .find((button) => button.getAttribute('aria-label')?.startsWith(`Demo: mark ${name} #`)
      && button.getAttribute('aria-label')?.endsWith(owned ? ' as missing' : ' as owned')) ?? null;
  const progress = () => container.querySelector('[aria-atomic="true"]')?.textContent;

  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks(); mocks.auth.user = null; mocks.auth.loading = false; mocks.auth.enabled = true;
    mocks.queryEnabled = []; mocks.queryRetry = []; mocks.queryOptions = []; mocks.queryError = false; mocks.catalogError = false; mocks.catalogLoading = false; mocks.albumLoading = false; mocks.queryRefetch.mockClear(); mocks.trackStart.mockClear(); mocks.setTrackingIdentity.mockClear(); mocks.album = album(); mocks.search = '';
    mocks.consent = { productMeasurement: 'granted' };
    mocks.fetchAppApi.mockReset();
    mocks.activationSets = [{ id: 'base1', name: 'Base Set', totalCards: 102, releaseRank: 0, dataLanguage: 'en' }];
    mocks.setDetailLoading = false;
    usePrimeDexStore.setState({ _hasHydrated: true, tcgBrowseLanguage: 'en', tcgCollections: [], tcgCollectionCards: [], tcgActiveCollections: [], tcgLegacyOwnedCards: [], tcgOwnedCards: [] });
    setSyncAccessStatus('unauthenticated');
    container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); setSyncAccessStatus('checking'); vi.unstubAllGlobals(); });

  it('opens a real set, toggles cards and filters missing cards without a store write or signup prompt', async () => {
    const writes = vi.fn(); const unsubscribe = usePrimeDexStore.subscribe(writes);
    const prompt = vi.fn(); const stopPrompt = onSyncAccessRequired(prompt);
    try {
      await render();
      expect(progress()).toBe('Owned 0 / 2 · Progress 0%');
      await click(cardButton('Alakazam'));
      expect(progress()).toBe('Owned 1 / 2 · Progress 50%');
      expect(cardButton('Alakazam', true)?.getAttribute('aria-pressed')).toBe('true');
      await click(Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.includes('Missing')));
      expect(cardButton('Alakazam', true)).toBeNull();
      await click(cardButton('Bulbasaur'));
      expect(progress()).toBe('Owned 2 / 2 · Progress 100%');
      expect(writes).not.toHaveBeenCalled(); expect(prompt).not.toHaveBeenCalled();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(mocks.track.mock.calls.filter(([event]) => event === 'tcg_demo_first_interaction')).toHaveLength(1);
      expect(mocks.track.mock.calls.some(([event]) => event === 'tcg_first_value_reached' || event === 'tcg_activation_completed')).toBe(false);
    } finally { unsubscribe(); stopPrompt(); }
  });

  it('shares temporary ownership with the detail dialog and can mark a card missing there', async () => {
    await render(); await click(cardButton('Alakazam'));
    await click(container.querySelector('article button:last-of-type'));
    await vi.waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    });
    await click(document.querySelector('[role="dialog"] [aria-label="Demo: mark Alakazam #1 as missing"]'));
    expect(progress()).toBe('Owned 0 / 2 · Progress 0%');
    expect(usePrimeDexStore.getState().tcgCollectionCards).toEqual([]);
    await click(document.querySelector('[role="dialog"] [aria-label="Close"]'));
  });

  it('resets on set/language changes and a fresh mount after refresh', async () => {
    await render(); await click(cardButton('Alakazam'));
    mocks.album = album('base2'); await render('base2'); expect(progress()).toContain('Owned 0 / 2');
    mocks.album = album(); await render(); expect(progress()).toContain('Owned 0 / 2');
    await click(cardButton('Alakazam')); await render('base1', 'fr'); expect(progress()).toContain('Owned 0 / 2');
    await click(cardButton('Alakazam'));
    act(() => root.unmount()); root = createRoot(container); await render('base1', 'fr');
    expect(progress()).toContain('Owned 0 / 2');
  });

  it('opens signup only through the CTA and keeps the demo if the dialog is dismissed', async () => {
    await render(); await click(cardButton('Alakazam'));
    await click(Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Create an account to save my progress'));
    expect(container.querySelector('[role="dialog"]')?.getAttribute('data-mode')).toBe('signup');
    expect(progress()).toContain('Owned 1 / 2');
    expect(mocks.track).toHaveBeenCalledWith('tcg_demo_signup_clicked', undefined, undefined, { set_id: 'base1', tcg_language: 'en' });
    await click(container.querySelector('[role="dialog"] button'));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(progress()).toContain('Owned 1 / 2');
  });

  it('previews demo progress and waits for a verified sync before clearing it', async () => {
    const key = encodeTCGCollectionKey('en', 'base1')!;
    setSyncAccessStatus('ready');
    expect(getTCGCollectionCardIdentity(key, 'base1-2', 'reverse')).not.toBeNull();
    usePrimeDexStore.getState().setTCGCollectionVariantQuantity(key, 'base1-2', 'reverse', 3);
    const original = [...usePrimeDexStore.getState().tcgCollectionCards];
    expect(getTCGCollectionCardIds(key, original)).toEqual(['base1-2']);
    setSyncAccessStatus('unauthenticated');
    await render(); expect(progress()).toContain('Owned 0 / 2'); await click(cardButton('Alakazam')); await click(cardButton('Bulbasaur'));
    await click(Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Create an account to save my progress'));
    expect(getPendingTCGDemoTransfer(key)?.cardIds).toEqual(['base1-1', 'base1-2']);
    expect(usePrimeDexStore.getState().tcgCollectionCards).toEqual(original);

    mocks.auth.user = { id: 'account-a' }; setSyncAccessStatus('loading'); await render();
    expect(container.textContent).toContain('Your collection is still syncing');
    setSyncAccessStatus('ready'); await render();
    expect(container.textContent).toContain('Review demo progress');
    expect(container.textContent).toContain('Alakazam');
    expect(container.textContent).toContain('1 new card');
    expect(container.textContent).toContain('1 already in your collection');
    expect(usePrimeDexStore.getState().tcgCollectionCards).toEqual(original);

    await click(Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Add 1 card to my collection'));
    expect(usePrimeDexStore.getState().isTCGCollectionCardOwned(key, 'base1-1')).toBe(true);
    expect(getTCGCollectionCardQuantity(key, 'base1-2', 'reverse', usePrimeDexStore.getState().tcgCollectionCards)).toBe(3);
    expect(getPendingTCGDemoTransfer(key)).not.toBeNull();
    expect(container.textContent).toContain('Saving these cards');

    await act(async () => {
      rejectPendingSyncChanges('unavailable');
      await Promise.resolve();
    });
    expect(container.textContent).toContain('The transfer was not confirmed');
    expect(container.textContent).toContain('Retry to send this collection state');
    expect(getPendingTCGDemoTransfer(key)).not.toBeNull();
    expect(usePrimeDexStore.getState().isTCGCollectionCardOwned(key, 'base1-1')).toBe(true);
    const remoteCards = [...usePrimeDexStore.getState().tcgCollectionCards];
    mocks.fetchAppApi.mockResolvedValue({
      ok: true,
      json: async () => ({ accountId: 'account-a', data: { tcgCollectionCards: remoteCards }, updatedAt: '2026-12-05T10:00:00.000Z' }),
    });
    const retry = vi.fn(() => {
      setSyncAccessStatus('checking');
      setTimeout(() => setSyncAccessStatus('ready'), 0);
    });
    const unsubscribe = onSyncAccessRetry(retry);
    try {
      await click(Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Retry synchronization'));
      expect(retry).toHaveBeenCalledOnce();
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    } finally {
      unsubscribe();
    }
    expect(container.textContent).toContain('confirmed by synchronization');
    expect(getPendingTCGDemoTransfer(key)).toBeNull();
  });

  it('restores a pending transfer after an OAuth-style full-page return and keeps it when postponed', async () => {
    const key = encodeTCGCollectionKey('en', 'base1')!;
    await render();
    await click(cardButton('Alakazam'));
    await click(Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Create an account to save my progress'));
    expect(getPendingTCGDemoTransfer(key)?.cardIds).toEqual(['base1-1']);

    act(() => root.unmount());
    mocks.auth.user = { id: 'account-oauth' };
    setSyncAccessStatus('ready');
    root = createRoot(container);
    await render();

    expect(container.textContent).toContain('Review demo progress');
    expect(usePrimeDexStore.getState().isTCGCollectionCardOwned(key, 'base1-1')).toBe(false);
    await click(Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Not now'));
    expect(getPendingTCGDemoTransfer(key)?.cardIds).toEqual(['base1-1']);
    expect(container.querySelector('button')?.textContent).toContain('Review demo transfer');
  });

  it('does not duplicate already-owned demo cards or clear the draft without remote confirmation', async () => {
    const key = encodeTCGCollectionKey('en', 'base1')!;
    setSyncAccessStatus('ready');
    usePrimeDexStore.getState().setTCGCollectionVariantQuantity(key, 'base1-1', 'holo', 2);
    setSyncAccessStatus('unauthenticated');

    await render();
    await click(cardButton('Alakazam'));
    await click(Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Create an account to save my progress'));
    mocks.auth.user = { id: 'account-a' };
    mocks.fetchAppApi.mockResolvedValue({
      ok: true,
      json: async () => ({
        accountId: 'account-a',
        data: { tcgCollectionCards: [] },
        updatedAt: null,
      }),
    });
    await act(async () => { setSyncAccessStatus('checking'); });
    await render();
    await act(async () => { setSyncAccessStatus('ready'); });
    await render();

    expect(container.textContent).toContain('0 new cards');
    expect(container.textContent).toContain('1 already in your collection');
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(container.textContent).toContain('The transfer was not confirmed');
    expect(container.textContent).toContain('Retry to send this collection state');
    expect(Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .some((button) => button.textContent === 'Retry synchronization')).toBe(true);
    expect(getPendingTCGDemoTransfer(key)?.cardIds).toEqual(['base1-1']);
    expect(getTCGCollectionCardQuantity(key, 'base1-1', 'holo', usePrimeDexStore.getState().tcgCollectionCards)).toBe(2);
  });

  it('clears a reloaded transfer only when the current account confirms every card remotely', async () => {
    const key = encodeTCGCollectionKey('en', 'base1')!;
    expect(savePendingTCGDemoTransfer(key, ['base1-1', 'base1-2'])).toBe('saved');

    setSyncAccessStatus('ready');
    const store = usePrimeDexStore.getState();
    store.setTCGCollectionVariantQuantity(key, 'base1-1', 'holo', 2);
    store.setTCGCollectionVariantQuantity(key, 'base1-2', 'reverse', 3);
    const frenchKey = encodeTCGCollectionKey('fr', 'base1')!;
    store.setTCGCollectionVariantQuantity(frenchKey, 'base1-1', 'reverse', 4);
    const before = [...usePrimeDexStore.getState().tcgCollectionCards];
    mocks.auth.user = { id: 'account-a' };
    mocks.fetchAppApi.mockResolvedValue({
      ok: true,
      json: async () => ({
        accountId: 'account-a',
        data: { tcgCollectionCards: before },
        updatedAt: '2026-12-05T10:00:00.000Z',
      }),
    });

    await render();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    expect(mocks.fetchAppApi).toHaveBeenCalledWith(
      '/api/user-state',
      expect.objectContaining({ cache: 'no-store' }),
      expect.objectContaining({ feature: 'sync', operation: 'confirm-tcg-demo-transfer' }),
    );
    expect(getPendingTCGDemoTransfer(key)).toBeNull();
    expect(usePrimeDexStore.getState().tcgCollectionCards).toEqual(before);
    expect(getTCGCollectionCardQuantity(key, 'base1-1', 'holo', usePrimeDexStore.getState().tcgCollectionCards)).toBe(2);
    expect(getTCGCollectionCardQuantity(key, 'base1-2', 'reverse', usePrimeDexStore.getState().tcgCollectionCards)).toBe(3);
    expect(getTCGCollectionCardQuantity(frenchKey, 'base1-1', 'reverse', usePrimeDexStore.getState().tcgCollectionCards)).toBe(4);
    expect(container.textContent).toContain('confirmed by synchronization');
  });

  it('does not lose confirmation when StrictMode replays the verification effect', async () => {
    const key = encodeTCGCollectionKey('en', 'base1')!;
    expect(savePendingTCGDemoTransfer(key, ['base1-1'])).toBe('saved');
    setSyncAccessStatus('ready');
    usePrimeDexStore.getState().setTCGCollectionVariantQuantity(key, 'base1-1', 'holo', 2);
    const cards = [...usePrimeDexStore.getState().tcgCollectionCards];
    mocks.auth.user = { id: 'account-a' };
    mocks.fetchAppApi.mockResolvedValue({
      ok: true,
      json: async () => ({ accountId: 'account-a', data: { tcgCollectionCards: cards }, updatedAt: '2026-12-05T10:00:00.000Z' }),
    });

    await act(async () => {
      root.render(createElement(StrictMode, null, createElement(TCGSetAlbumPage, {
        setId: 'base1',
        language: 'en',
        activation: true,
      })));
    });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    expect(mocks.fetchAppApi).toHaveBeenCalledTimes(1);
    expect(getPendingTCGDemoTransfer(key)).toBeNull();
    expect(container.textContent).toContain('confirmed by synchronization');
  });

  it('does not clear a pending transfer when a previous account response arrives after an account switch', async () => {
    const key = encodeTCGCollectionKey('en', 'base1')!;
    expect(savePendingTCGDemoTransfer(key, ['base1-1'])).toBe('saved');
    setSyncAccessStatus('ready');
    usePrimeDexStore.getState().setTCGCollectionVariantQuantity(key, 'base1-1', 'holo', 2);
    const cards = [...usePrimeDexStore.getState().tcgCollectionCards];

    let resolveAccountA!: (response: Response) => void;
    const accountAResponse = new Promise<Response>((resolve) => { resolveAccountA = resolve; });
    mocks.auth.user = { id: 'account-a' };
    mocks.fetchAppApi
      .mockImplementationOnce(() => accountAResponse)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          accountId: 'account-b',
          data: { tcgCollectionCards: [] },
          updatedAt: '2026-12-05T10:00:00.000Z',
        }),
      });

    await render();
    expect(mocks.fetchAppApi).toHaveBeenCalledTimes(1);

    mocks.auth.user = { id: 'account-b' };
    await act(async () => { setSyncAccessStatus('checking'); });
    await render();
    await act(async () => { setSyncAccessStatus('ready'); });
    await render();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(mocks.fetchAppApi).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveAccountA({
        ok: true,
        json: async () => ({ accountId: 'account-a', data: { tcgCollectionCards: cards }, updatedAt: '2026-12-05T10:00:00.000Z' }),
      } as Response);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(getPendingTCGDemoTransfer(key)?.cardIds).toEqual(['base1-1']);
    expect(usePrimeDexStore.getState().tcgCollectionCards).toEqual(cards);
    expect(getTCGCollectionCardQuantity(key, 'base1-1', 'holo', usePrimeDexStore.getState().tcgCollectionCards)).toBe(2);
  });

  it('keeps the reload draft actionable when remote confirmation times out', async () => {
    const key = encodeTCGCollectionKey('en', 'base1')!;
    expect(savePendingTCGDemoTransfer(key, ['base1-1'])).toBe('saved');
    setSyncAccessStatus('ready');
    usePrimeDexStore.getState().setTCGCollectionVariantQuantity(key, 'base1-1', 'holo', 2);
    mocks.auth.user = { id: 'account-a' };
    let requestSignal: AbortSignal | undefined;
    mocks.fetchAppApi.mockImplementation((_input: RequestInfo | URL, init: RequestInit = {}) => {
      requestSignal = init.signal as AbortSignal | undefined;
      return new Promise<Response>(() => undefined);
    });

    vi.useFakeTimers();
    try {
      await render();
      expect(requestSignal?.aborted).toBe(false);

      await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });

      expect(requestSignal?.aborted).toBe(true);
      expect(getPendingTCGDemoTransfer(key)?.cardIds).toEqual(['base1-1']);
      expect(container.textContent).toContain('The transfer was not confirmed');
      expect(Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
        .some((button) => button.textContent === 'Retry synchronization')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a cancelled transfer scoped to its set and language and retains it across an account change', async () => {
    const key = encodeTCGCollectionKey('en', 'base1')!;
    await render();
    await click(cardButton('Alakazam'));
    await click(Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Create an account to save my progress'));
    await click(container.querySelector('[role="dialog"] button'));
    expect(getPendingTCGDemoTransfer(key)?.cardIds).toEqual(['base1-1']);

    mocks.album = album('base2');
    await render('base2', 'en');
    expect(progress()).toContain('Owned 0 / 2');
    expect(container.textContent).not.toContain('Review demo progress');
    expect(getPendingTCGDemoTransfer(key)?.cardIds).toEqual(['base1-1']);
    mocks.album = album('base1');
    await render('base1', 'fr');
    expect(container.textContent).not.toContain('Review demo progress');
    expect(getPendingTCGDemoTransfer(key)?.cardIds).toEqual(['base1-1']);

    mocks.auth.user = { id: 'account-a' };
    await act(async () => { setSyncAccessStatus('checking'); });
    await render('base1', 'fr');
    expect(container.textContent).not.toContain('Review demo progress');
    await act(async () => { setSyncAccessStatus('ready'); });
    await render('base1', 'fr');
    expect(container.textContent).not.toContain('Review demo progress');
    await render('base1', 'en');
    expect(container.textContent).toContain('Review demo progress');
    expect(usePrimeDexStore.getState().isTCGCollectionCardOwned(key, 'base1-1')).toBe(false);

    await click(Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Add 1 card to my collection'));
    mocks.auth.user = { id: 'account-b' };
    setSyncAccessStatus('checking');
    rejectPendingSyncChanges('session');
    await render('base1', 'en');
    expect(getPendingTCGDemoTransfer(key)?.cardIds).toEqual(['base1-1']);
  });

  it('retains the authenticated unavailable state instead of showing a demo', async () => {
    mocks.auth.user = { id: 'account-a' };
    setSyncAccessStatus('unavailable');
    const retry = vi.fn();
    const unsubscribe = onSyncAccessRetry(retry);
    try {
      await render();
      expect(container.textContent).toContain('saved data is temporarily unavailable');
      expect(progress()).toBeUndefined();
      await click(Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Retry synchronization'));
      expect(retry).toHaveBeenCalledOnce();
    } finally {
      unsubscribe();
    }
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(mocks.queryOptions.filter((option) => option.queryKey.includes('collection-set-album-v3')).at(-1)?.enabled).toBe(true);
  });

  it('loads the public album while auth and local persistence hydration are unresolved', async () => {
    mocks.auth.loading = true;
    usePrimeDexStore.setState({ _hasHydrated: false });
    setSyncAccessStatus('checking');

    await render();

    expect(mocks.queryOptions.filter((option) => option.queryKey.includes('collection-set-album-v3')).at(-1)?.enabled).toBe(true);
    expect(progress()).toBe('Owned 0 / 2 · Progress 0%');
    expect(container.textContent).toContain('Missing');
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('starts the anonymous activation catalog while local preferences are still hydrating', async () => {
    mocks.auth.loading = true;
    mocks.consent = { productMeasurement: 'denied' };
    usePrimeDexStore.setState({ _hasHydrated: false, tcgBrowseLanguage: 'fr' });
    setSyncAccessStatus('checking');

    await act(async () => root.render(createElement(TCGStartPage)));

    const query = mocks.queryOptions.find((option) => option.queryKey.includes('activation-sets'));
    expect(query?.enabled).toBe(true);
    expect(query?.retry).toBe(false);
    expect(container.textContent).toContain('Try a set checklist');
    expect(container.querySelector('#set-search')).not.toBeNull();
    expect(container.querySelector('a[href*="/tcg/collection/en/base1"]')).not.toBeNull();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(mocks.track).not.toHaveBeenCalled();
    expect(mocks.trackStart).not.toHaveBeenCalled();
    expect(mocks.setTrackingIdentity).not.toHaveBeenCalled();
  });

  it('keeps the catalog loading state distinct and renders sets when the slow request resolves', async () => {
    mocks.catalogLoading = true;
    await act(async () => root.render(createElement(TCGStartPage)));

    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Base Set');
    expect(mocks.queryOptions.find((option) => option.queryKey.includes('activation-sets'))?.retry).toBe(false);

    mocks.catalogLoading = false;
    await act(async () => root.render(createElement(TCGStartPage)));

    expect(container.textContent).toContain('Base Set');
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('starts a signed-in set catalog without waiting for persistence or sync', async () => {
    mocks.auth.user = { id: 'account-a' };
    usePrimeDexStore.setState({ _hasHydrated: false });
    setSyncAccessStatus('checking');

    await act(async () => root.render(createElement(TCGCollectionPage)));

    const query = mocks.queryOptions.find((option) => option.queryKey.includes('collection-sets'));
    expect(query?.enabled).toBe(true);
    expect(query?.retry).toBe(false);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(container.textContent).not.toContain('0 / 0');
  });

  it('loads public album data while an authenticated collection is syncing', async () => {
    mocks.auth.user = { id: 'account-a' };
    mocks.consent = { productMeasurement: 'denied' };
    usePrimeDexStore.setState({ _hasHydrated: false });
    setSyncAccessStatus('loading');

    await render();

    const query = mocks.queryOptions.filter((option) => option.queryKey.includes('collection-set-album-v3')).at(-1);
    expect(query?.enabled).toBe(true);
    expect(container.textContent).toContain('Your collection is still syncing');
    expect(container.textContent).not.toContain('Demo checklist');
    expect(container.querySelector('[aria-label="Add Alakazam to my collection"]')).toBeNull();
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it('keeps album loading distinct and renders the checklist after the slow request resolves', async () => {
    mocks.albumLoading = true;
    await render();

    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(progress()).toBeUndefined();
    expect(mocks.queryOptions.filter((option) => option.queryKey.includes('collection-set-album-v3')).at(-1)?.retry).toBe(false);

    mocks.albumLoading = false;
    await render();

    expect(progress()).toBe('Owned 0 / 2 · Progress 0%');
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('offers an actionable catalog retry after the startup catalog fails', async () => {
    mocks.catalogError = true;
    await act(async () => root.render(createElement(TCGStartPage)));

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Unable to load sets right now.');
    await click(container.querySelector('button'));
    expect(mocks.queryRefetch).toHaveBeenCalledOnce();
  });

  it('keeps the cold anonymous demo interactive while session verification is pending', async () => {
    mocks.auth.loading = true;
    setSyncAccessStatus('ready');
    const collectionKey = encodeTCGCollectionKey('en', 'base1')!;
    usePrimeDexStore.getState().setTCGCollectionVariantQuantity(collectionKey, 'base1-1', 'reverse', 3);
    const storedBefore = [...usePrimeDexStore.getState().tcgCollectionCards];
    setSyncAccessStatus('checking');
    const storeWrite = vi.fn();
    const unsubscribe = usePrimeDexStore.subscribe(storeWrite);
    try {
      await render();
      expect(cardButton('Alakazam')).not.toBeNull();
      expect(progress()).toBe('Owned 0 / 2 · Progress 0%');
      expect(mocks.queryOptions.filter((option) => option.queryKey.includes('collection-set-album-v3')).at(-1)?.enabled).toBe(true);
      await click(cardButton('Alakazam'));
      expect(progress()).toBe('Owned 1 / 2 · Progress 50%');
      expect(usePrimeDexStore.getState().tcgCollectionCards).toEqual(storedBefore);
      expect(storeWrite).not.toHaveBeenCalled();
      expect(mocks.auth.loading).toBe(true);

      mocks.auth.user = { id: 'account-a' };
      mocks.auth.loading = false;
      setSyncAccessStatus('ready');
      await render();
      expect(cardButton('Alakazam')).toBeNull();
      expect(container.querySelector('[aria-atomic="true"]')).toBeNull();
      expect(usePrimeDexStore.getState().isTCGCollectionCardOwned(collectionKey, 'base1-1')).toBe(true);
      expect(usePrimeDexStore.getState().tcgCollectionCards).toEqual(storedBefore);
    } finally { unsubscribe(); }
  });

  it('keeps campaign attribution when a visitor selects a set and returns from its album', async () => {
    const campaign = 'reddit-spd-20261011-lunidex';
    mocks.search = `source=campaign&campaign=${campaign}`;
    await act(async () => root.render(createElement(TCGStartPage)));

    const setLink = container.querySelector<HTMLAnchorElement>('a[href*="/tcg/collection/en/base1"]');
    expect(setLink).not.toBeNull();
    const albumUrl = new URL(setLink!.href, 'https://lunidex.app');
    expect(albumUrl.searchParams.get('source')).toBe('campaign');
    expect(albumUrl.searchParams.get('campaign')).toBe(campaign);

    mocks.search = albumUrl.searchParams.toString();
    await render('base1', 'en', { source: 'campaign', campaign });
    const startLinks = [...container.querySelectorAll<HTMLAnchorElement>('a[href*="/tcg/start?"]')];
    expect(startLinks.length).toBeGreaterThan(0);
    for (const link of startLinks) {
      const startUrl = new URL(link.href, 'https://lunidex.app');
      expect(startUrl.searchParams.get('source')).toBe('campaign');
      expect(startUrl.searchParams.get('campaign')).toBe(campaign);
    }
  });

  it('loads activation sets from the compact catalog and shows links while detail metadata is loading', async () => {
    mocks.activationSets = [
      { id: 'base1', name: 'Base Set', totalCards: 102, releaseRank: 1, dataLanguage: 'en' },
      { id: 'sv01', name: 'Scarlet & Violet', totalCards: 258, releaseRank: 0, dataLanguage: 'en' },
    ];
    mocks.setDetailLoading = true;
    await act(async () => root.render(createElement(TCGStartPage)));

    const catalogQuery = mocks.queryOptions.find((options) => options.queryKey.includes('activation-sets'));
    expect(catalogQuery?.queryFn).toBeDefined();
    await expect(catalogQuery?.queryFn?.({ signal: new AbortController().signal })).resolves.toEqual(mocks.activationSets);
    expect(mocks.fetchCollectionSetCatalog).toHaveBeenCalledWith('en', expect.any(AbortSignal));
    expect(mocks.getAllSets).not.toHaveBeenCalled();
    const detailQuery = mocks.queryOptions.find((options) => options.queryKey.includes('activation-set-details'));
    expect(detailQuery?.queryKey.at(-1)).toEqual(['sv01', 'base1']);
    const setLinks = [...container.querySelectorAll<HTMLAnchorElement>('a[href*="/tcg/collection/en/"]')];
    expect(setLinks.map((link) => link.href)).toEqual([
      expect.stringContaining('/tcg/collection/en/sv01'),
      expect.stringContaining('/tcg/collection/en/base1'),
    ]);
  });

  it('does not expose the demo when an authenticated account is being verified', async () => {
    mocks.auth.user = { id: 'account-a' };
    mocks.auth.loading = true;
    setSyncAccessStatus('loading');
    await render();

    expect(cardButton('Alakazam')).toBeNull();
    expect(container.textContent).not.toContain('Demo checklist');
    expect(mocks.queryOptions.filter((option) => option.queryKey.includes('collection-set-album-v3')).at(-1)?.enabled).toBe(true);
  });

  it('shows a retryable album error instead of leaving an API failure on a loader', async () => {
    mocks.queryError = true;
    await render();

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Unable to load');
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(mocks.queryOptions.filter((option) => option.queryKey.includes('collection-set-album-v3')).at(-1)?.retry).toBe(false);
  });

  it('shows a retryable album error for an authenticated account after sync is ready', async () => {
    mocks.auth.user = { id: 'account-a' };
    setSyncAccessStatus('ready');
    mocks.queryError = true;

    await render();

    expect(mocks.queryOptions.filter((option) => option.queryKey.includes('collection-set-album-v3')).at(-1)?.enabled).toBe(true);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Unable to load');
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(container.querySelector('button')?.textContent).toContain('Retry');
  });

  it('allows the public set selector and demo when account creation is not configured', async () => {
    mocks.auth.enabled = false;
    await act(async () => root.render(createElement(TCGStartPage)));
    expect(container.textContent).toContain('Try a set checklist');
    expect(container.querySelector('a[href="/en/tcg/collection/en/base1?activation=1"]')).not.toBeNull();
    expect(mocks.queryEnabled.at(-1)).toBe(true);
    await render(); await click(cardButton('Alakazam'));
    expect(progress()).toContain('Owned 1 / 2');
    expect(container.querySelector<HTMLButtonElement>('button:disabled')?.textContent).toBe('Create an account to save my progress');
  });

  it('offers a demo from the collection gate while keeping personal collections behind authentication', async () => {
    await act(async () => root.render(createElement(TCGCollectionPage)));
    expect(container.textContent).toContain('Account required');
    expect(container.querySelector('a[href="/en/tcg/start?tcgLang=en"]')).not.toBeNull();
    expect(mocks.queryEnabled.at(-1)).toBe(true);
  });
});
