// @vitest-environment jsdom

import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: {
    enabled: false as boolean,
    loading: false as boolean,
    user: null as { id: string } | null,
    sessionStatus: 'resolved' as 'checking' | 'resolved' | 'unavailable',
    retrySession: vi.fn(),
  },
  syncStatus: 'checking' as 'checking' | 'loading' | 'ready' | 'unauthenticated' | 'unavailable',
  retrySyncAccess: vi.fn(),
  getDetails: vi.fn(),
  fetchValue: vi.fn(),
  store: {
    _hasHydrated: true,
    tcgCustomCollections: [] as Array<{ id: string; name: string; description?: string; createdAt: string; updatedAt: string }>,
    tcgCustomCollectionCards: [] as Array<{ collectionId: string; cardId: string; language: 'en' | 'fr'; cardName: string; addedAt: string; quantity?: number }>,
    tcgCustomCollectionLayouts: [] as Array<{ collectionId: string; gridPreset: '3x3'; cardOrder: Array<{ cardId: string; language: 'en' | 'fr'; copyIndex: number }> }>,
    tcgDisplayCurrency: 'EUR' as const,
    tcgBrowseLanguage: 'fr' as const,
    setTCGCustomCollectionGridPreset: vi.fn(() => true),
    reorderTCGCustomCollectionCards: vi.fn(() => true),
    setTCGCustomCollectionCardQuantity: vi.fn(() => true),
    removeTCGCustomCollectionCard: vi.fn(() => true),
    deleteTCGCustomCollection: vi.fn(() => true),
  },
}));

vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return {
    default: ({ href, children }: { href: string; children: ReactNode }) => createElement('a', { href }, children),
  };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/components/auth/AuthModalBoundary', () => ({ AuthModalBoundary: () => null }));
vi.mock('@/components/layout/Header', () => ({ default: () => null }));
vi.mock('@/components/layout/Breadcrumbs', () => ({ Breadcrumbs: () => null }));
vi.mock('@/components/tcg/TCGPageTabs', () => ({ TCGPageTabs: () => null }));
vi.mock('@/components/tcg/TCGCustomCollectionFormDialog', () => ({ TCGCustomCollectionFormDialog: () => null }));
vi.mock('@/components/tcg/TCGCustomCollectionAddPanel', () => ({ TCGCustomCollectionAddPanel: () => null }));
vi.mock('@/components/tcg/TCGCustomCollectionSharePanel', () => ({ TCGCustomCollectionSharePanel: () => null }));
vi.mock('@/components/tcg/TCGCustomCollectionBinderPage', async () => {
  const { createElement } = await import('react');
  return {
    getTCGCustomCollectionSortableId: (card: { cardId: string; language: string; copyIndex: number }) => `${card.language}:${card.cardId}:${card.copyIndex}`,
    TCGCustomCollectionBinderPage: ({ collectionName, loading }: { collectionName: string; loading: boolean }) => (
      createElement('div', { 'data-testid': 'binder-page', 'data-loading': String(loading) }, collectionName)
    ),
  };
});
vi.mock('@/hooks/useLocaleHref', () => ({
  useLocaleHref: () => (path: string) => `/fr${path}`,
  useClientLanguage: () => 'fr',
}));
vi.mock('@/hooks/useMounted', () => ({ useMounted: () => true }));
vi.mock('@/hooks/useSyncAccessStatus', () => ({ useSyncAccessStatus: () => mocks.syncStatus }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/store/sync-access', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/store/sync-access')>();
  return { ...original, retrySyncAccess: mocks.retrySyncAccess };
});
vi.mock('@/store/primedex', () => ({
  usePrimeDexStore: (selector: (state: typeof mocks.store) => unknown) => selector(mocks.store),
}));
vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string; count?: number }) => options?.defaultValue ?? key,
  }),
}));
vi.mock('@/lib/api/tcg', () => ({
  getTCGCustomCollectionCardDetails: mocks.getDetails,
  fetchCustomCollectionValue: mocks.fetchValue,
}));

import { TCGCustomCollectionDetail } from './TCGCustomCollectionDetail';

describe('TCGCustomCollectionDetail access states', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.auth.enabled = false;
    mocks.auth.loading = false;
    mocks.auth.user = null;
    mocks.auth.sessionStatus = 'resolved';
    mocks.auth.retrySession.mockClear();
    mocks.syncStatus = 'checking';
    mocks.retrySyncAccess.mockClear();
    mocks.getDetails.mockReset().mockResolvedValue([]);
    mocks.fetchValue.mockReset().mockResolvedValue({ groups: [], pricedCount: 0, ownedCount: 0 });
    mocks.store._hasHydrated = true;
    mocks.store.tcgCustomCollections = [];
    mocks.store.tcgCustomCollectionCards = [];
    mocks.store.tcgCustomCollectionLayouts = [];
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    queryClient.clear();
    container.remove();
  });

  async function renderDetail(collectionId = 'binder-1') {
    await act(async () => {
      root.render(createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(TCGCustomCollectionDetail, { collectionId }),
      ));
      await Promise.resolve();
    });
  }

  it('1. renders explicit unavailable-accounts state without infinite spinner when cloud config is missing', async () => {
    mocks.auth.enabled = false;
    mocks.auth.user = null;
    mocks.syncStatus = 'checking';

    await renderDetail();

    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('Accounts are currently unavailable.');
  });

  it('2. renders explicit session retry when offline and signed out, and sync retry when offline while signed in', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = null;
    mocks.auth.sessionStatus = 'unavailable';
    mocks.syncStatus = 'unavailable';

    await renderDetail();

    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('Session check unavailable');
    const sessionRetry = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Retry');
    expect(sessionRetry).toBeInstanceOf(HTMLButtonElement);
    await act(async () => sessionRetry?.click());
    expect(mocks.auth.retrySession).toHaveBeenCalledOnce();

    mocks.auth.user = { id: 'user-1' };
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'unavailable';

    await renderDetail();

    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('temporarily unavailable');
    const syncRetry = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Retry synchronization'));
    expect(syncRetry).toBeInstanceOf(HTMLButtonElement);
    await act(async () => syncRetry?.click());
    expect(mocks.retrySyncAccess).toHaveBeenCalledOnce();
    expect(mocks.auth.retrySession).toHaveBeenCalledTimes(2);
  });

  it('3. renders sign-in prompt when signed out', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = null;
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'unauthenticated';

    await renderDetail();

    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('Sign in to continue');
    expect(container.textContent).toContain('Sign in');
  });

  it('4. renders binder content when signed in and sync is ready', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = { id: 'user-1' };
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'ready';
    mocks.store.tcgCustomCollections = [{
      id: 'binder-1',
      name: 'Personal Binder',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }];

    await renderDetail('binder-1');

    expect(container.querySelector('h1')?.textContent).toBe('Personal Binder');
    expect(container.querySelector('[data-testid="binder-page"]')?.textContent).toBe('Personal Binder');
    // Redundant back link beneath breadcrumbs is removed when the binder exists
    expect(container.querySelector('a[href="/fr/tcg/collection?view=custom"]')).toBeNull();
    // Share panel is collapsed by default inside a native <details> disclosure
    const shareDetails = container.querySelector('details');
    expect(shareDetails).not.toBeNull();
    expect(shareDetails?.hasAttribute('open')).toBe(false);
    expect(shareDetails?.querySelector('summary')?.textContent).toContain('tcg.custom_collections.share_title');
    // Grid layout selector sits inline inside the search toolbar row
    expect(container.querySelector('#custom-collection-grid-preset')).not.toBeNull();
    expect(container.querySelector('#custom-collection-card-filter')?.closest('.grid')?.querySelector('#custom-collection-grid-preset')).not.toBeNull();
  });

  it('5. renders sync status panel with retry when sync backend/chunk is unavailable', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = { id: 'user-1' };
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'unavailable';

    await renderDetail();

    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('Collection synchronization');
    expect(container.textContent).toContain('Retry synchronization');
  });

  it('shows card load error with retry instead of spinning when ready and card details fail', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = { id: 'user-1' };
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'ready';
    mocks.store.tcgCustomCollections = [{
      id: 'binder-1',
      name: 'Personal Binder',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }];
    mocks.store.tcgCustomCollectionCards = [{
      collectionId: 'binder-1',
      cardId: 'base1-1',
      language: 'en',
      cardName: 'Alakazam',
      addedAt: '2026-01-01T00:00:00.000Z',
      quantity: 1,
    }];
    mocks.getDetails.mockRejectedValue(new TypeError('Failed to fetch'));
    mocks.fetchValue.mockRejectedValue(new TypeError('Failed to fetch'));

    await renderDetail('binder-1');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(container.textContent).toContain('tcg.custom_collections.load_error');
    expect(container.textContent).toContain('tcg.collection_value_unavailable');
  });
});
