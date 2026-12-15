// @vitest-environment jsdom

import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  SealedCatalogueResponse,
  SealedOverviewResponse,
  SealedProductDetailResponse,
  SealedSourcesResponse,
} from '@/lib/api/tcg-sealed';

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
  fetchSealedOverview: vi.fn(),
  fetchSealedTransactions: vi.fn(),
  fetchSealedCatalogue: vi.fn(),
  fetchPublicSealedCatalogue: vi.fn(),
  fetchSealedSources: vi.fn(),
  fetchSealedProduct: vi.fn(),
  createSealedTransaction: vi.fn(),
}));

vi.mock('next/image', async () => {
  const { createElement } = await import('react');
  return { default: (props: Record<string, unknown>) => createElement('img', props) };
});
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return { default: ({ href, children }: { href: string; children: ReactNode }) => createElement('a', { href }, children) };
});
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/components/auth/AuthModalBoundary', () => ({ AuthModalBoundary: () => null }));
vi.mock('@/components/layout/Header', () => ({ default: () => null }));
vi.mock('@/components/tcg/PublicSealedGuideSection', () => ({ default: () => null }));
vi.mock('@/components/tcg/SealedWorkspaceNavigation', () => ({ SealedWorkspaceNavigation: () => null }));
vi.mock('@/hooks/useMounted', () => ({ useMounted: () => true }));
vi.mock('@/hooks/useLocaleHref', () => ({
  useLocaleHref: () => (path: string) => `/fr${path}`,
  useClientLanguage: () => 'fr',
}));
vi.mock('@/hooks/useSyncAccessStatus', () => ({ useSyncAccessStatus: () => mocks.syncStatus }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/store/sync-access', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/store/sync-access')>();
  return { ...original, retrySyncAccess: mocks.retrySyncAccess };
});
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));
vi.mock('@/lib/api/tcg-sealed', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/api/tcg-sealed')>();
  return {
    ...original,
    fetchSealedOverview: mocks.fetchSealedOverview,
    fetchSealedTransactions: mocks.fetchSealedTransactions,
    fetchSealedCatalogue: mocks.fetchSealedCatalogue,
    fetchPublicSealedCatalogue: mocks.fetchPublicSealedCatalogue,
    fetchSealedSources: mocks.fetchSealedSources,
    fetchSealedProduct: mocks.fetchSealedProduct,
    createSealedTransaction: mocks.createSealedTransaction,
  };
});

import { SealedApiError } from '@/lib/api/tcg-sealed';
import { SealedPortfolioPage } from './SealedPortfolioPage';

const sampleProduct = {
  cardmarketProductId: 101,
  name: 'Booster Box',
  alias: undefined,
  categoryId: 1,
  categoryName: 'Booster Boxes',
  expansionId: 1,
  cardmarketUrl: 'https://www.cardmarket.com/en/Pokemon/Products/101',
  imageAvailable: false,
  sourceAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  active: true,
};

function makeOverview(overrides: Partial<SealedOverviewResponse> = {}): SealedOverviewResponse {
  return {
    revision: 1,
    priceRevision: 1,
    totals: {
      bought: 1,
      sold: 0,
      units: 1,
      distinct: 1,
      costCents: 10000,
      valueCents: 12000,
      latentCents: 2000,
      realizedCents: 0,
      totalCents: 2000,
      cashFlowCents: -10000,
      roi: 20,
      holdingDays: 10,
      winningSales: null,
      sellThrough: 0,
      averageEntryCents: 10000,
      averageExitCents: null,
      profitPerSoldUnitCents: null,
      buyFeesCents: 0,
      sellFeesCents: 0,
      missingPrices: 0,
    },
    positions: [{
      cardmarketProductId: 101,
      language: 'en',
      quantity: 1,
      costCents: 10000,
      valueCents: 12000,
      latentCents: 2000,
      product: sampleProduct,
      valuation: { priceCents: 12000, stale: false, day: '2026-01-01', metric: 'trend' },
      changes: {},
    }],
    lots: [],
    sales: [],
    exchanges: [],
    history: [],
    recent: [],
    cashflow: [],
    period: {
      from: '2026-01-01',
      to: '2026-12-31',
      buysCents: 10000,
      netSalesCents: 0,
      realizedCents: 0,
      cashFlowCents: -10000,
      endStockCostCents: 10000,
      valueChangeCents: 2000,
    },
    sync: [],
    lastSync: null,
    ...overrides,
  } as unknown as SealedOverviewResponse;
}

describe('SealedPortfolioPage states and subviews', () => {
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
    mocks.fetchSealedOverview.mockReset().mockResolvedValue(makeOverview());
    mocks.fetchSealedTransactions.mockReset().mockResolvedValue({ revision: 1, transactions: [] });
    mocks.fetchSealedCatalogue.mockReset().mockResolvedValue({
      products: [sampleProduct],
      prices: [],
      total: 1,
      page: 0,
      pageSize: 24,
    } satisfies SealedCatalogueResponse);
    mocks.fetchPublicSealedCatalogue.mockReset().mockResolvedValue({
      products: [sampleProduct],
      prices: [],
      total: 1,
      page: 0,
      pageSize: 24,
    } satisfies SealedCatalogueResponse);
    mocks.fetchSealedSources.mockReset().mockResolvedValue({
      sources: { catalogue: 'cardmarket', prices: 'cardmarket' },
      catalogueCount: 1,
      priceCount: 1,
      fetchedAt: '2026-01-01',
      sync: [],
      lastSync: null,
    } as unknown as SealedSourcesResponse);
    mocks.fetchSealedProduct.mockReset().mockResolvedValue({
      product: sampleProduct,
      products: [sampleProduct],
      positions: [],
      transactions: [],
      prices: [],
      valuation: { priceCents: 12000, stale: false, day: '2026-01-01', metric: 'trend' },
      observed: { metric: 'trend', high: null, low: null, drawdown: null, firstPurchase: null, lastPurchase: null },
      totals: makeOverview().totals,
    } as unknown as SealedProductDetailResponse);
    mocks.createSealedTransaction.mockReset().mockResolvedValue({ revision: 2 });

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

  async function renderView(view: string, productId?: number) {
    await act(async () => {
      root.render(createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(SealedPortfolioPage, { view, productId }),
      ));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }

  it('1. renders explicit unavailable-accounts state without infinite skeleton when cloud config is missing', async () => {
    mocks.auth.enabled = false;
    mocks.auth.user = null;
    mocks.syncStatus = 'checking';

    await renderView('dashboard');

    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('Accounts are currently unavailable.');
  });

  it('2. renders explicit session retry when offline/signed-out, and sync retry when offline/signed-in', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = null;
    mocks.auth.sessionStatus = 'unavailable';
    mocks.syncStatus = 'unavailable';

    await renderView('dashboard');

    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('Session check unavailable');
    const retry = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Retry');
    expect(retry).toBeInstanceOf(HTMLButtonElement);

    mocks.auth.user = { id: 'user-1' };
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'unavailable';

    await renderView('dashboard');

    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('Collection synchronization');
    expect(container.textContent).toContain('Retry synchronization');
  });

  it('3. renders sign-in prompt when signed out', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = null;
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'unauthenticated';

    await renderView('dashboard');

    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('Sign in to continue');
  });

  it('4 & 5. handles ready state and backend errors across dashboard, collection, journal, sales, cashflow, analytics', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = { id: 'user-1' };
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'ready';

    for (const view of ['dashboard', 'collection', 'journal', 'sales', 'cashflow', 'analytics']) {
      await renderView(view);
      expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    }

    mocks.fetchSealedOverview.mockRejectedValue(new SealedApiError('Backend down', 503));
    queryClient.clear();
    await renderView('journal');

    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('tcg.sealed.unavailable_title');
    expect(container.textContent).toContain('tcg.sealed.retry');
  });

  it('handles transactions failure in journal view without infinite loading', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = { id: 'user-1' };
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'ready';
    mocks.fetchSealedTransactions.mockRejectedValue(new TypeError('Failed to fetch'));

    await renderView('journal');

    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('tcg.sealed.unavailable_title');
    expect(container.textContent).toContain('tcg.sealed.retry');
  });

  it('sorts the filtered journal by transaction date in both directions', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = { id: 'user-1' };
    mocks.syncStatus = 'ready';
    const transaction = (id: string, productId: number, date: string, notes: string, createdAt: string) => ({
      id, kind: 'buy', cardmarketProductId: productId, language: 'fr', date, notes, createdAt,
      updatedAt: createdAt, revision: 1, quantity: 1, unitPriceCents: 100, feesCents: 0,
      shippingCents: 0, discountCents: 0, paymentFeesCents: 0, otherCostsCents: 0,
      platform: '', counterparty: '', storage: '', allocationMethod: 'fifo', selections: [], voided: false,
    });
    mocks.fetchSealedTransactions.mockResolvedValue({
      revision: 1,
      transactions: [
        transaction('a', 201, '2026-03-01', 'keep', '2026-06-01T00:00:00Z'),
        transaction('b', 202, '2026-01-05', 'keep', '2026-07-01T00:00:00Z'),
        transaction('c', 203, '2026-05-01', 'other', '2026-02-01T00:00:00Z'),
      ],
    });
    await renderView('journal');

    const rowIds = () => Array.from(container.querySelectorAll('p.font-bold'))
      .map((element) => element.textContent).filter((text) => /^#20[123]$/.test(text ?? ''));
    const sort = container.querySelector<HTMLOptionElement>('option[value="newest"]')?.parentElement as HTMLSelectElement | undefined;
    const search = container.querySelector<HTMLInputElement>('input[aria-label="tcg.sealed.search"]');
    expect(sort?.value).toBe('newest');
    expect(rowIds()).toEqual(['#203', '#201', '#202']);

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(search, 'keep');
      search?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(rowIds()).toEqual(['#201', '#202']);
    await act(async () => {
      if (sort) sort.value = 'oldest';
      sort?.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(rowIds()).toEqual(['#202', '#201']);
  });

  it('renders catalogue, sources, and product subviews even when overview fails, and shows explicit errors on subview failure or missing productId', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = { id: 'user-1' };
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'ready';
    mocks.fetchSealedOverview.mockRejectedValue(new SealedApiError('Overview down', 500));

    await renderView('catalogue');
    expect(container.textContent).toContain('Booster Box');

    await renderView('sources');
    expect(container.textContent).toContain('cardmarket');

    await renderView('product', 101);
    expect(container.textContent).toContain('Booster Box');

    // Missing productId must show explicit error instead of infinite loading
    await renderView('product', undefined);
    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('tcg.sealed.load_error');

    // Subview query errors render explicit error + retry
    mocks.fetchSealedCatalogue.mockRejectedValue(new TypeError('Failed to fetch'));
    mocks.fetchSealedSources.mockRejectedValue(new SealedApiError('Sources down', 502));
    mocks.fetchSealedProduct.mockRejectedValue(new SealedApiError('Product down', 502));
    queryClient.clear();

    await renderView('catalogue');
    expect(container.textContent).toContain('tcg.sealed.unavailable_title');

    await renderView('sources');
    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('tcg.sealed.unavailable_title');

    await renderView('product', 101);
    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('tcg.sealed.unavailable_title');
  });

  it('handles public market offline/error cleanly', async () => {
    mocks.fetchPublicSealedCatalogue.mockRejectedValue(new TypeError('Failed to fetch'));

    await renderView('market');

    expect(container.querySelector('[aria-busy="true"][role="status"]')).toBeNull();
    expect(container.textContent).toContain('tcg.sealed.public_market.error');
    expect(container.textContent).toContain('tcg.sealed.retry');
  });

  it('characterizes all sealed error presentation categories across ErrorPanel and UnavailablePortfolioState', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = { id: 'user-1' };
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'ready';

    const cases: Array<{
      name: string;
      error: unknown;
      expectedTitle: string;
      expectedMessage: string;
      unavailable: boolean;
    }> = [
      {
        name: 'session (401)',
        error: new SealedApiError('Unauthorized', 401),
        expectedTitle: 'tcg.sealed.auth_error_title',
        expectedMessage: 'tcg.sealed.auth_error_description',
        unavailable: false,
      },
      {
        name: 'limit (429)',
        error: new SealedApiError('Too many requests', 429),
        expectedTitle: 'tcg.sealed.rate_limit_title',
        expectedMessage: 'tcg.sealed.rate_limit_description',
        unavailable: false,
      },
      {
        name: 'missing (404)',
        error: new SealedApiError('Not found', 404),
        expectedTitle: 'tcg.sealed.error_title',
        expectedMessage: 'tcg.sealed.no_catalogue',
        unavailable: false,
      },
      {
        name: 'conflict (409)',
        error: new SealedApiError('Conflict', 409),
        expectedTitle: 'tcg.sealed.error_title',
        expectedMessage: 'tcg.sealed.revision_conflict',
        unavailable: false,
      },
      {
        name: 'forbidden (403)',
        error: new SealedApiError('Forbidden', 403),
        expectedTitle: 'tcg.sealed.error_title',
        expectedMessage: 'common.error_forbidden',
        unavailable: false,
      },
      {
        name: 'validation (400)',
        error: new SealedApiError('Invalid payload', 400),
        expectedTitle: 'tcg.sealed.error_title',
        expectedMessage: 'common.error_validation',
        unavailable: false,
      },
      {
        name: 'network (TypeError Failed to fetch)',
        error: new TypeError('Failed to fetch'),
        expectedTitle: 'tcg.sealed.unavailable_title',
        expectedMessage: 'tcg.sealed.unavailable_description',
        unavailable: true,
      },
      {
        name: 'timeout (408)',
        error: new SealedApiError('Timeout', 408),
        expectedTitle: 'tcg.sealed.unavailable_title',
        expectedMessage: 'tcg.sealed.unavailable_description',
        unavailable: true,
      },
      {
        name: 'server (500)',
        error: new SealedApiError('Internal error', 500),
        expectedTitle: 'tcg.sealed.unavailable_title',
        expectedMessage: 'tcg.sealed.unavailable_description',
        unavailable: true,
      },
      {
        name: 'fallback (generic Error)',
        error: new Error('Unexpected failure'),
        expectedTitle: 'tcg.sealed.error_title',
        expectedMessage: 'tcg.sealed.error_description',
        unavailable: false,
      },
    ];

    for (const testCase of cases) {
      mocks.fetchSealedOverview.mockRejectedValueOnce(testCase.error);
      queryClient.clear();
      await renderView('dashboard');

      expect(container.textContent, testCase.name).toContain(testCase.expectedTitle);
      if (!testCase.unavailable) {
        expect(container.textContent, testCase.name).toContain(testCase.expectedMessage);
        expect(container.querySelector('[role="alert"]'), testCase.name).not.toBeNull();
      }
    }
  });

  it('characterizes TransactionForm money validation, buy submission, and exchange leg management', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = { id: 'user-1' };
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'ready';

    await renderView('catalogue');

    const buyButton = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('tcg.sealed.buy'),
    );
    expect(buyButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      buyButton!.click();
    });

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();

    const unitPriceInput = document.body.querySelector('#sealed-unitPriceCents') as HTMLInputElement;
    expect(unitPriceInput).toBeInstanceOf(HTMLInputElement);

    const setInputValue = (input: HTMLInputElement, value: string) => {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      descriptor?.set?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };

    await act(async () => {
      setInputValue(unitPriceInput, 'abc');
    });
    await act(async () => {
      unitPriceInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    expect(unitPriceInput.getAttribute('aria-invalid')).toBe('true');
    expect(document.body.textContent).toContain('Enter a valid amount, for example 12 or 12,50.');

    await act(async () => {
      setInputValue(unitPriceInput, '12,50');
    });
    expect(unitPriceInput.getAttribute('aria-invalid')).toBeNull();

    const form = dialog!.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(mocks.createSealedTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'buy',
        cardmarketProductId: 101,
        unitPriceCents: 1250,
      }),
      1,
    );
  });

  it('characterizes exchange leg rendering and multi-leg TransactionForm switching', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = { id: 'user-1' };
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'ready';
    mocks.fetchSealedTransactions.mockResolvedValue({
      revision: 1,
      transactions: [
        {
          id: 'tx-ex-1',
          kind: 'exchange',
          cardmarketProductId: 101,
          language: 'fr',
          date: '2026-02-10',
          quantity: 1,
          unitPriceCents: 0,
          feesCents: 0,
          shippingCents: 0,
          discountCents: 0,
          paymentFeesCents: 0,
          otherCostsCents: 0,
          platform: '',
          counterparty: '',
          notes: '',
          storage: '',
          allocationMethod: 'fifo',
          selections: [],
          voided: false,
          createdAt: '2026-02-10T00:00:00.000Z',
          updatedAt: '2026-02-10T00:00:00.000Z',
          exchangeGives: [
            {
              cardmarketProductId: 101,
              language: 'en',
              quantity: 2,
              costCents: 15000,
              allocations: [{ lotId: 'lot-1', quantity: 2, costCents: 15000 }],
            },
          ],
        },
      ],
    });

    await renderView('journal');

    expect(container.textContent).toContain('2 × Booster Box (EN) → 1 × Booster Box (FR)');
    expect(container.textContent).toContain('lot-1 × 2');

    const addButton = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('tcg.sealed.add_transaction'),
    );
    await act(async () => {
      addButton!.click();
    });

    const kindSelect = document.body.querySelector('[role="dialog"] select') as HTMLSelectElement;
    expect(kindSelect).toBeInstanceOf(HTMLSelectElement);
    await act(async () => {
      kindSelect.value = 'exchange';
      kindSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(document.body.querySelector('#sealed-give-product-search-0')).not.toBeNull();
    const addLegButton = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('tcg.sealed.add_exchange_leg'),
    );
    expect(addLegButton).toBeInstanceOf(HTMLButtonElement);
    await act(async () => {
      addLegButton!.click();
    });
    expect(document.body.querySelector('#sealed-give-product-search-1')).not.toBeNull();

    const removeButtons = Array.from(document.body.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('tcg.sealed.remove_exchange_leg'),
    );
    expect(removeButtons).toHaveLength(2);
    await act(async () => {
      removeButtons[1]!.click();
    });
    expect(document.body.querySelector('#sealed-give-product-search-1')).toBeNull();
  });
});
