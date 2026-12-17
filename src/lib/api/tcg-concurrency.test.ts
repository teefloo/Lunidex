import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TCGCard } from '@/types/tcg';
const mocks = vi.hoisted(() => ({ get: vi.fn(), getCachedData: vi.fn(), setCachedData: vi.fn() }));
vi.mock('axios', () => ({ default: { create: vi.fn(() => ({ get: mocks.get })) } }));
vi.mock('axios-retry', () => ({ default: Object.assign(vi.fn(), { exponentialDelay: vi.fn(), isNetworkOrIdempotentRequestError: vi.fn() }) }));
vi.mock('@/lib/sentry-observability', () => ({ attachAxiosSentryInstrumentation: vi.fn(), reportFallback: vi.fn(), reportHttpFailure: vi.fn() }));
vi.mock('./cache', () => ({ getCachedData: mocks.getCachedData, setCachedData: mocks.setCachedData }));

describe('TCG cancellation and shared requests', () => {
  beforeEach(() => {
    vi.resetModules(); vi.resetAllMocks();
    mocks.getCachedData.mockResolvedValue(null);
    mocks.setCachedData.mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('filters exact ID results independently from sorting and name search', async () => {
    const { matchesTCGCardSearchFilters } = await import('./tcg');
    const card: TCGCard = { id: 'base1-4', localId: '4', name: 'Dracaufeu', category: 'Pokemon', types: ['Fire'], hp: 120, set: { id: 'base1', name: 'Set de Base' } };
    expect(matchesTCGCardSearchFilters(card, { searchTerm: 'base1-4', sortOrder: 'desc', selectedSet: 'base1' })).toBe(true);
    expect(matchesTCGCardSearchFilters(card, { selectedSet: 'base2' })).toBe(false);
    expect(matchesTCGCardSearchFilters(card, { selectedCategory: 'Trainer' })).toBe(false);
    expect(matchesTCGCardSearchFilters(card, { selectedTypes: ['Water'] })).toBe(false);
    expect(matchesTCGCardSearchFilters(card, { minHp: 121 })).toBe(false);
    expect(matchesTCGCardSearchFilters(card, { ownedState: 'owned' }, { ownedIds: new Set() })).toBe(false);
  });

  it('does not substitute an English edition while hydrating binder search results', async () => {
    mocks.get.mockImplementation((path: string) => {
      if (path.startsWith('/fr/cards?')) return Promise.resolve({ data: [{ id: 'base1-4', localId: '4', name: 'Dracaufeu' }] });
      if (path.startsWith('/fr/cards/')) return Promise.reject(Object.assign(new Error('Missing detail'), { response: { status: 404 } }));
      return Promise.resolve({ data: { id: 'base1-4', localId: '4', name: 'Charizard', image: 'https://assets.tcgdex.net/en/base/base1/4' } });
    });
    const { searchCards, DEFAULT_TCG_CARD_FILTERS } = await import('./tcg');
    const result = await searchCards({ ...DEFAULT_TCG_CARD_FILTERS, searchTerm: 'Dracaufeu', sortBy: 'name' }, 'fr', 1, 48, undefined, undefined, undefined, false, { allowEnglishFallback: false });
    expect(result.cards).toMatchObject([{ name: 'Dracaufeu' }]);
  });

  it('keeps parent set and series metadata on collection card summaries without images', async () => {
    mocks.get.mockResolvedValue({
      data: {
        id: 'mep',
        name: 'MEP Black Star Promos',
        serie: { id: 'me', name: 'Mega Evolution' },
        cards: [{ id: 'mep-001', localId: '001', name: 'Méganium' }],
      },
    });
    const { getCollectionSetAlbum } = await import('./tcg');

    const album = await getCollectionSetAlbum('mep', 'fr');

    expect(album?.cards[0].set).toMatchObject({ id: 'mep', serie: { id: 'me' } });
    expect(mocks.setCachedData).toHaveBeenCalledWith(
      expect.stringContaining('tcg-collection-set-album-v3-mep-fr'),
      expect.objectContaining({ cards: expect.any(Array) }),
    );
  });

  it('reuses results for repeated public server catalog searches', async () => {
    const card = {
      id: 'base1-4',
      localId: '4',
      name: 'Charizard',
      category: 'Pokemon',
      rarity: 'Rare Holo',
      image: 'https://assets.tcgdex.net/en/base/base1/4',
      stage: 'Basic',
      types: ['Fire'],
      set: { id: 'base1', name: 'Base Set' },
    };
    mocks.get.mockResolvedValue({ data: [card] });

    const { searchCards } = await import('./tcg');
    const filters = { searchTerm: 'Charizard', selectedSet: 'base1', sortBy: 'name' as const };
    const results = [];
    for (let run = 0; run < 5; run += 1) {
      results.push(await searchCards(filters, 'en', 1, 48));
    }

    expect(results).toHaveLength(5);
    expect(results.every((result) => result.cards[0]?.id === 'base1-4')).toBe(true);
    expect(mocks.get).toHaveBeenCalledOnce();
  });

  it('keeps summary catalog results separate from fully enriched results', async () => {
    const summary = {
      id: 'base1-4',
      localId: '4',
      name: 'Charizard',
      image: 'https://assets.tcgdex.net/en/base/base1/4',
    };
    const detail = {
      ...summary,
      category: 'Pokemon',
      rarity: 'Rare Holo',
      stage: 'Basic',
      types: ['Fire'],
    };
    mocks.get.mockImplementation((path: string) => Promise.resolve({
      data: path.includes('/cards?') ? [summary] : detail,
    }));

    const { searchCards } = await import('./tcg');
    const filters = { searchTerm: 'Charizard', sortBy: 'name' as const };
    const summaryResult = await searchCards(
      filters,
      'en',
      1,
      48,
      undefined,
      undefined,
      undefined,
      false,
      { hydrateVisualMetadata: false },
    );
    const fullResult = await searchCards(filters, 'en', 1, 48);

    expect(summaryResult.cards[0]).not.toHaveProperty('rarity');
    expect(fullResult.cards[0]).toMatchObject({ rarity: 'Rare Holo', stage: 'Basic' });
    expect(mocks.get.mock.calls.map(([path]) => path)).toEqual([
      expect.stringMatching(/^\/en\/cards\?/),
      expect.stringMatching(/^\/en\/cards\?/),
      '/en/cards/base1-4',
    ]);
    const persistedSearchKeys = mocks.setCachedData.mock.calls
      .map(([key]) => key as string)
      .filter((key) => key.includes('tcg-catalog'));
    expect(persistedSearchKeys).toHaveLength(2);
    expect(new Set(persistedSearchKeys).size).toBe(2);
    expect(persistedSearchKeys.some((key) => key.includes('-summary-v1'))).toBe(true);
  });

  it('bounds nearby catalog detail requests and removes queued work after abort', async () => {
    let active = 0;
    let maximumActive = 0;
    const resolvers = new Map<string, (response: { data: TCGCard }) => void>();
    mocks.get.mockImplementation((path: string) => new Promise((resolve) => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      resolvers.set(path, (response) => {
        active -= 1;
        resolve(response);
      });
    }));

    const { getTCGCardForCatalog } = await import('./tcg');
    const cardIds = Array.from({ length: 10 }, (_, index) => `base1-${index + 1}`);
    const requests = cardIds.map((cardId) => getTCGCardForCatalog(cardId, 'en'));
    const cancelledController = new AbortController();
    const cancelledRequest = getTCGCardForCatalog(cardIds[9], 'en', cancelledController.signal);
    const cancelledRejection = expect(cancelledRequest).rejects.toMatchObject({ name: 'AbortError' });

    await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(8));
    cancelledController.abort();
    await cancelledRejection;

    for (const cardId of cardIds) {
      const requestPath = `/en/cards/${cardId}`;
      await vi.waitFor(() => expect(resolvers.has(requestPath)).toBe(true));
      resolvers.get(requestPath)?.({
        data: {
          id: cardId,
          localId: cardId.slice(cardId.lastIndexOf('-') + 1),
          name: `Card ${cardId}`,
          image: `https://assets.tcgdex.net/en/base/base1/${cardId.split('-')[1]}`,
          category: 'Pokemon',
          rarity: 'Common',
          stage: 'Basic',
          types: ['Fire'],
        },
      });
    }

    const results = await Promise.all(requests);
    expect(results).toHaveLength(10);
    expect(results.every((card) => card !== null)).toBe(true);
    expect(maximumActive).toBe(8);
    expect(mocks.get).toHaveBeenCalledTimes(10);
  });

  it('uses complete localized set summaries for unfiltered catalog ID and number pages', async () => {
    const rawCards: TCGCard[] = [
      { id: 'base1-1', localId: '1', name: 'Dracaufeu A', image: 'https://assets.tcgdex.net/fr/base/base1/1', category: 'Pokemon', rarity: 'Common', stage: 'Basic', types: ['Fire'] },
      { id: 'base1-2', localId: '2', name: 'Dracaufeu B', image: 'https://assets.tcgdex.net/fr/base/base1/2', category: 'Pokemon', rarity: 'Common', stage: 'Basic', types: ['Fire'] },
      { id: 'base1-2a', localId: '2a', name: 'Promo Dracaufeu', image: 'https://assets.tcgdex.net/fr/base/base1/2a', category: 'Pokemon', rarity: 'Promo', stage: 'Basic', types: ['Fire'] },
      { id: 'base1-3', localId: '3', name: 'Dracaufeu C', image: 'https://assets.tcgdex.net/fr/base/base1/3', category: 'Pokemon', rarity: 'Common', stage: 'Basic', types: ['Fire'] },
      { id: 'base1-4', localId: 'PROMO-1', name: 'Dracaufeu D', image: 'https://assets.tcgdex.net/fr/base/base1/4', category: 'Pokemon', rarity: 'Promo', stage: 'Basic', types: ['Fire'] },
    ];
    mocks.get.mockImplementation((path: string) => {
      if (path === '/fr/sets/base1') {
        return Promise.resolve({ data: { id: 'base1', name: 'Édition de Base', cardCount: { total: rawCards.length }, cards: rawCards } });
      }

      const page = Number(path.match(/pagination(?:%3A|:)page=(\d+)/i)?.[1] ?? 1);
      const offset = (page - 1) * 3;
      return Promise.resolve({ data: rawCards.slice(offset, offset + 3) });
    });

    const { searchCards } = await import('./tcg');
    const baseFilters = { selectedSet: 'base1', selectedCategory: 'all' as const, ownedState: 'all' as const, sortOrder: 'asc' as const };

    for (const sortBy of ['id', 'number'] as const) {
      const summaryPages = await Promise.all([1, 2, 3].map((page) => searchCards(
        { ...baseFilters, sortBy },
        'fr',
        page,
        2,
        undefined,
        undefined,
        undefined,
        false,
        { hydrateVisualMetadata: false },
      )));
      const setRequests = mocks.get.mock.calls.filter(([path]) => path === '/fr/sets/base1');
      expect(setRequests).toHaveLength(sortBy === 'id' ? 1 : 0);
      expect(summaryPages.map(({ hasMore }) => hasMore)).toEqual([true, true, false]);

      mocks.get.mockClear();
      const paginatedPages = await Promise.all([1, 2, 3].map((page) => searchCards(
        { ...baseFilters, sortBy },
        'fr',
        page,
        2,
      )));

      expect(summaryPages.flatMap(({ cards }) => cards.map(({ id }) => id)))
        .toEqual(paginatedPages.flatMap(({ cards }) => cards.map(({ id }) => id)));
      expect(summaryPages.map(({ cards }) => cards.map(({ id }) => id)))
        .toEqual(paginatedPages.map(({ cards }) => cards.map(({ id }) => id)));
      expect(summaryPages.map(({ hasMore }) => hasMore)).toEqual(paginatedPages.map(({ hasMore }) => hasMore));
      expect(mocks.get.mock.calls.every(([path]) => typeof path === 'string' && path.includes('/fr/cards?'))).toBe(true);
      expect(mocks.get.mock.calls.some(([path]) => String(path).includes('/en/'))).toBe(false);
    }
  });

  it('falls back to paginated search when a set response fails the exact card-count guard', async () => {
    const cards: TCGCard[] = Array.from({ length: 5 }, (_, index) => ({
      id: `base1-${index + 1}`,
      localId: String(index + 1),
      name: `Card ${index + 1}`,
      image: `https://assets.tcgdex.net/en/base/base1/${index + 1}`,
      category: 'Pokemon',
      rarity: 'Common',
      stage: 'Basic',
      types: ['Fire'],
    }));
    mocks.get.mockImplementation((path: string) => {
      if (path === '/en/sets/base1') {
        return Promise.resolve({ data: { id: 'base1', name: 'Base Set', cardCount: { total: 5 }, cards: cards.slice(0, 4) } });
      }
      const page = Number(path.match(/pagination(?:%3A|:)page=(\d+)/i)?.[1] ?? 1);
      const pageSize = Number(path.match(/pagination(?:%3A|:)itemsPerPage=(\d+)/i)?.[1] ?? 4);
      const offset = (page - 1) * pageSize;
      return Promise.resolve({ data: cards.slice(offset, offset + pageSize) });
    });

    const { searchCards } = await import('./tcg');
    const result = await searchCards(
      { selectedSet: 'base1', sortBy: 'id', sortOrder: 'asc' },
      'en',
      1,
      3,
      undefined,
      undefined,
      undefined,
      false,
      { hydrateVisualMetadata: false },
    );

    expect(result.cards.map(({ id }) => id)).toEqual(cards.slice(0, 3).map(({ id }) => id));
    expect(result.hasMore).toBe(true);
    expect(mocks.get.mock.calls.some(([path]) => path === '/en/sets/base1')).toBe(true);
    expect(mocks.get.mock.calls.some(([path]) => String(path).startsWith('/en/cards?'))).toBe(true);
  });

  it('keeps URL-supplied noncanonical set IDs on the encoded card-search path', async () => {
    mocks.get.mockResolvedValue({ data: [] });
    const { searchCards } = await import('./tcg');

    await searchCards(
      { selectedSet: '../private', sortBy: 'id', sortOrder: 'asc' },
      'en',
      1,
      24,
      undefined,
      undefined,
      undefined,
      false,
      { hydrateVisualMetadata: false },
    );

    expect(mocks.get).toHaveBeenCalledOnce();
    expect(String(mocks.get.mock.calls[0]?.[0])).toMatch(/^\/en\/cards\?/);
    expect(String(mocks.get.mock.calls[0]?.[0])).not.toContain('/sets/');
  });

  it('shares one public server search while identical requests are in flight', async () => {
    const card = {
      id: 'base1-4',
      localId: '4',
      name: 'Charizard',
      category: 'Pokemon',
      rarity: 'Rare Holo',
      image: 'https://assets.tcgdex.net/en/base/base1/4',
      stage: 'Basic',
      types: ['Fire'],
    };
    let finishRequest!: (response: { data: typeof card[] }) => void;
    mocks.get.mockImplementation(() => new Promise((resolve) => {
      finishRequest = resolve;
    }));

    const { searchCards } = await import('./tcg');
    const filters = { searchTerm: 'Charizard', selectedSet: 'base1', sortBy: 'name' as const };
    const requests = Array.from({ length: 10 }, () => searchCards(filters, 'en', 1, 48));
    await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledOnce());
    finishRequest({ data: [card] });

    const results = await Promise.all(requests);
    expect(results).toHaveLength(10);
    expect(results.every((result) => result.cards[0]?.id === 'base1-4')).toBe(true);
    expect(mocks.get).toHaveBeenCalledOnce();
  });

  it('does not reuse a result across different page inputs', async () => {
    const card = {
      id: 'base1-4',
      localId: '4',
      name: 'Charizard',
      category: 'Pokemon',
      rarity: 'Rare Holo',
      image: 'https://assets.tcgdex.net/en/base/base1/4',
      stage: 'Basic',
      types: ['Fire'],
    };
    mocks.get.mockResolvedValue({ data: [card] });

    const { searchCards } = await import('./tcg');
    const filters = { searchTerm: 'Charizard', sortBy: 'name' as const };
    await searchCards(filters, 'en', 1, 1);
    await searchCards(filters, 'en', 2, 1);

    expect(mocks.get).toHaveBeenCalledTimes(2);
  });

  it('keeps abortable server searches independent', async () => {
    const card = {
      id: 'base1-4',
      localId: '4',
      name: 'Charizard',
      category: 'Pokemon',
      rarity: 'Rare Holo',
      image: 'https://assets.tcgdex.net/en/base/base1/4',
      stage: 'Basic',
      types: ['Fire'],
    };
    mocks.get.mockResolvedValue({ data: [card] });

    const { searchCards } = await import('./tcg');
    const filters = { searchTerm: 'Charizard', selectedSet: 'base1', sortBy: 'name' as const };
    const controller = new AbortController();
    await searchCards(filters, 'en', 1, 48, controller.signal);
    await searchCards(filters, 'en', 1, 48, controller.signal);

    expect(mocks.get).toHaveBeenCalledTimes(2);
  });

  it('bounds the complete set catalog route and direct fallback sequence', async () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), milliseconds);
      return controller.signal;
    });
    vi.stubGlobal('fetch', vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const requestSignal = init?.signal;
      requestSignal?.addEventListener('abort', () => reject(requestSignal.reason), { once: true });
    })));
    mocks.get.mockImplementation((_path: string, options?: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
      const requestSignal = options?.signal;
      requestSignal?.addEventListener('abort', () => reject(requestSignal.reason), { once: true });
    }));

    const { fetchCollectionSetCatalog } = await import('./tcg');
    const pendingCatalog = fetchCollectionSetCatalog('en');
    const catalogRejection = expect(pendingCatalog).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(mocks.get).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(8_000);
    expect(mocks.get).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(4_000);
    await catalogRejection;
    expect(mocks.get).toHaveBeenCalledOnce();
  });

  it('keeps a shared request alive when an independent subscriber cancels', async () => {
    let finishShared!: (response: { data: TCGCard }) => void;
    mocks.get.mockImplementation((_path: string, options?: { signal?: AbortSignal }) => options?.signal
      ? new Promise((_resolve, reject) => options.signal?.addEventListener('abort', () => reject(options.signal?.reason)))
      : new Promise(resolve => { finishShared = resolve; }));
    const { getTCGCard } = await import('./tcg');
    const sharedA = getTCGCard('base1-4', 'en');
    const sharedB = getTCGCard('base1-4', 'en');
    const controller = new AbortController();
    const independent = getTCGCard('base1-4', 'en', controller.signal);
    const rejection = expect(independent).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(1));
    controller.abort();
    await rejection;
    finishShared({ data: { id: 'base1-4', localId: '4', name: 'Charizard', image: 'https://assets.tcgdex.net/en/base/base1/4' } });
    expect(await sharedA).toMatchObject({ id: 'base1-4' });
    expect(await sharedB).toMatchObject({ id: 'base1-4' });
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });
  it('does not start a fallback after a request was cancelled', async () => {
    const { getTCGCard } = await import('./tcg');
    const controller = new AbortController(); controller.abort();
    await expect(getTCGCard('base1-4', 'fr', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.get).not.toHaveBeenCalled();
  });
  it('explicit refresh replaces both memory and persistent cached prices', async () => {
    const cached: TCGCard = { id: 'base1-4', localId: '4', name: 'Cached Charizard', image: 'https://assets.tcgdex.net/en/base/base1/4' };
    mocks.getCachedData.mockResolvedValue(cached);
    mocks.get.mockResolvedValue({ data: { ...cached, name: 'Fresh Charizard' } });
    const { getTCGCard } = await import('./tcg');

    await expect(getTCGCard('base1-4', 'en')).resolves.toMatchObject({ name: 'Cached Charizard' });
    await expect(getTCGCard('base1-4', 'en', undefined, { forceRefresh: true }))
      .resolves.toMatchObject({ name: 'Fresh Charizard' });
    expect(mocks.get).toHaveBeenCalledOnce();
    expect(mocks.setCachedData).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ name: 'Fresh Charizard' }));
  });
  it('explicit refresh bypasses a cached missing card failure', async () => {
    mocks.get.mockRejectedValueOnce(Object.assign(new Error('Missing'), { response: { status: 404 } }));
    const { getTCGCard } = await import('./tcg');
    await expect(getTCGCard('base1-4', 'en')).resolves.toBeNull();
    mocks.get.mockResolvedValue({ data: { id: 'base1-4', localId: '4', name: 'Charizard', image: 'https://assets.tcgdex.net/en/base/base1/4' } });

    await expect(getTCGCard('base1-4', 'en', undefined, { forceRefresh: true }))
      .resolves.toMatchObject({ name: 'Charizard' });
    expect(mocks.get).toHaveBeenCalledTimes(2);
  });

  it('keeps a valid full detail response available for public card pages', async () => {
    mocks.get.mockResolvedValue({ data: {
      id: 'base1-4',
      localId: '4',
      name: 'Charizard',
      image: 'https://assets.tcgdex.net/en/base/base1/4',
      attacks: [{ name: 'Fire Spin', cost: ['Fire'], damage: '100' }],
    } });
    const { getTCGCard } = await import('./tcg');

    await expect(getTCGCard('base1-4', 'en', undefined, { allowSetSummaryFallback: false }))
      .resolves.toMatchObject({ id: 'base1-4', name: 'Charizard', attacks: [{ name: 'Fire Spin' }] });
    expect(mocks.get).toHaveBeenCalledWith('/en/cards/base1-4');
  });

  it('preserves the interactive set-summary fallback but refuses it for public card pages', async () => {
    const detailFailure = Object.assign(new Error('TCGdex unavailable'), { response: { status: 503 } });
    const summary = {
      id: 'base1-4',
      localId: '4',
      name: 'Charizard',
      image: 'https://assets.tcgdex.net/en/base/base1/4',
    };
    mocks.get.mockImplementation((path: string) => {
      if (path === '/en/cards/base1-4') return Promise.reject(detailFailure);
      if (path === '/en/sets/base1') return Promise.resolve({ data: {
        id: 'base1',
        name: 'Base Set',
        cards: [summary],
      } });
      return Promise.reject(new Error(`Unexpected TCGdex request: ${path}`));
    });
    const { getTCGCard } = await import('./tcg');

    await expect(getTCGCard('base1-4', 'en')).resolves.toMatchObject({ id: 'base1-4', name: 'Charizard' });
    await expect(getTCGCard('base1-4', 'en', undefined, { allowSetSummaryFallback: false }))
      .rejects.toBe(detailFailure);
    expect(mocks.get.mock.calls.map(([path]) => path)).toEqual([
      '/en/cards/base1-4',
      '/en/sets/base1',
      '/en/cards/base1-4',
    ]);
  });

  it('keeps a confirmed missing card as null in detail-only mode', async () => {
    mocks.get.mockRejectedValue(Object.assign(new Error('Missing card'), { response: { status: 404 } }));
    const { getTCGCard } = await import('./tcg');

    await expect(getTCGCard('base1-999', 'en', undefined, { allowSetSummaryFallback: false })).resolves.toBeNull();
  });
  it('explicit refresh reports an upstream failure instead of returning stale pricing', async () => {
    const failure = Object.assign(new Error('Upstream unavailable'), { response: { status: 503 } });
    mocks.getCachedData.mockResolvedValue({ id: 'base1-4', localId: '4', name: 'Stale Charizard' });
    mocks.get.mockRejectedValue(failure);
    const { getTCGCard } = await import('./tcg');

    await expect(getTCGCard('base1-4', 'fr', undefined, { forceRefresh: true })).rejects.toBe(failure);
    expect(mocks.get.mock.calls.map(([path]) => path)).toEqual(['/fr/cards/base1-4']);
    expect(mocks.setCachedData).not.toHaveBeenCalled();
  });
  it('returns a validated full detail for public card pages', async () => {
    mocks.get.mockResolvedValue({ data: {
      id: 'base1-4', localId: '4', name: 'Charizard', category: 'Pokemon', hp: 120,
      set: { id: 'base1', name: 'Base Set' },
    } });
    const { getTCGCardForPage } = await import('./tcg');

    await expect(getTCGCardForPage('base1-4', 'en')).resolves.toMatchObject({
      id: 'base1-4', name: 'Charizard', category: 'Pokemon', set: { id: 'base1', name: 'Base Set' },
    });
    expect(mocks.get).toHaveBeenCalledOnce();
    expect(mocks.get).toHaveBeenCalledWith('/en/cards/base1-4', expect.objectContaining({ 'axios-retry': { retries: 0 } }));
  });
  it('accepts a complete detail when the optional category field is absent', async () => {
    mocks.get.mockResolvedValue({ data: {
      id: 'base1-70', localId: '70', name: 'Clefairy',
      set: { id: 'base1', name: 'Base Set' },
    } });
    const { getTCGCardForPage } = await import('./tcg');

    const card = await getTCGCardForPage('base1-70', 'en');
    expect(card).toMatchObject({ id: 'base1-70', localId: '70', name: 'Clefairy', set: { id: 'base1' } });
    expect(card?.category).toBeUndefined();
  });
  it('accepts the real-shaped Spanish swsh5-44 detail category', async () => {
    mocks.get.mockResolvedValue({ data: {
      id: 'swsh5-44', localId: '44', name: 'Electabuzz', category: 'Pokémon',
      set: { id: 'swsh5', name: 'Estilos de Combate' },
    } });
    const { getTCGCardForPage } = await import('./tcg');

    await expect(getTCGCardForPage('swsh5-44', 'es')).resolves.toMatchObject({
      id: 'swsh5-44', name: 'Electabuzz', category: 'Pokemon', set: { id: 'swsh5' },
    });
  });
  it.each([
    ['es', 'Pokémon', 'Pokemon'],
    ['fr', 'Dresseur', 'Trainer'],
    ['fr', 'Énergie', 'Energy'],
    ['it', 'Allenatore', 'Allenatore'],
  ])('accepts localized full-detail category %s', async (language, sourceCategory, expectedCategory) => {
    mocks.get.mockResolvedValue({ data: {
      id: 'base1-4', localId: '4', name: 'Localized card', category: sourceCategory,
      set: { id: 'base1', name: 'Localized set' },
    } });
    const { getTCGCardForPage } = await import('./tcg');

    await expect(getTCGCardForPage('base1-4', language)).resolves.toMatchObject({ category: expectedCategory });
  });
  it('shares one in-flight detail failure between page and metadata consumers', async () => {
    const unavailable = Object.assign(new Error('TCGdex unavailable'), { response: { status: 503 } });
    mocks.get.mockRejectedValue(unavailable);
    const { getTCGCardForPage } = await import('./tcg');

    const page = getTCGCardForPage('base1-4', 'en');
    const metadata = getTCGCardForPage('base1-4', 'en');
    await expect(page).rejects.toBe(unavailable);
    await expect(metadata).rejects.toBe(unavailable);
    expect(mocks.get).toHaveBeenCalledOnce();
  });
  it('allows the same card URL to recover after the short transient-failure cooldown', async () => {
    vi.useFakeTimers();
    const unavailable = Object.assign(new Error('TCGdex unavailable'), { response: { status: 503 } });
    mocks.get.mockRejectedValueOnce(unavailable).mockResolvedValue({ data: {
      id: 'base1-4', localId: '4', name: 'Charizard', category: 'Pokemon',
      set: { id: 'base1', name: 'Base Set' },
    } });
    const { getTCGCardForPage } = await import('./tcg');

    await expect(getTCGCardForPage('base1-4', 'en')).rejects.toBe(unavailable);
    await expect(getTCGCardForPage('base1-4', 'en')).rejects.toBe(unavailable);
    expect(mocks.get).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(501);
    await expect(getTCGCardForPage('base1-4', 'en')).resolves.toMatchObject({ name: 'Charizard' });
    expect(mocks.get).toHaveBeenCalledTimes(2);
  });
  it('serves a prior validated detail on a temporary failure but never a set summary', async () => {
    const detailed = {
      id: 'base1-4', localId: '4', name: 'Charizard', category: 'Pokemon' as const,
      set: { id: 'base1', name: 'Base Set' },
    };
    mocks.getCachedData.mockImplementation((_key: string, allowExpired?: boolean) => Promise.resolve(allowExpired ? detailed : null));
    mocks.get.mockRejectedValue(Object.assign(new Error('TCGdex unavailable'), { response: { status: 503 } }));
    const { getTCGCardForPage } = await import('./tcg');
    await expect(getTCGCardForPage('base1-4', 'en')).resolves.toMatchObject({ name: 'Charizard', category: 'Pokemon' });
    expect(mocks.get).toHaveBeenCalledOnce();
    expect(mocks.getCachedData.mock.calls.map(([key, allowExpired]) => [key, allowExpired ?? false])).toEqual([
      ['tcg-card-page-detail-v1-base1-4-en', false],
      ['tcg-card-page-detail-v1-base1-4-en', true],
    ]);
  });
  it('rejects a stale summary without the nested set detail object', async () => {
    const summary = { id: 'base1-4', localId: '4', name: 'Charizard' };
    const unavailable = Object.assign(new Error('TCGdex unavailable'), { response: { status: 503 } });
    mocks.getCachedData.mockImplementation((_key: string, allowExpired?: boolean) => Promise.resolve(allowExpired ? summary : null));
    mocks.get.mockRejectedValue(unavailable);
    const { getTCGCardForPage } = await import('./tcg');

    await expect(getTCGCardForPage('base1-4', 'en')).rejects.toBe(unavailable);
    expect(mocks.get).toHaveBeenCalledOnce();
  });
  it.each([429, 503])('does not use an interactive set summary or retry a public page %i failure', async (status) => {
    const unavailable = Object.assign(new Error('TCGdex unavailable'), { response: { status } });
    mocks.get.mockImplementation((path: string) => {
      if (path === '/en/sets/base1') {
        return Promise.resolve({
          data: { id: 'base1', name: 'Base Set', cards: [{ id: 'base1-4', localId: '4', name: 'Charizard' }] },
        });
      }
      return Promise.reject(unavailable);
    });
    const { getTCGCard, getTCGCardForPage } = await import('./tcg');

    await expect(getTCGCard('base1-4', 'en')).resolves.toMatchObject({ id: 'base1-4', name: 'Charizard' });
    await expect(getTCGCardForPage('base1-4', 'en')).rejects.toBe(unavailable);
    expect(mocks.get.mock.calls.map(([path]) => path)).toEqual([
      '/en/cards/base1-4', '/en/sets/base1', '/en/cards/base1-4',
    ]);
    expect(mocks.get.mock.calls[2]?.[1]).toMatchObject({ 'axios-retry': { retries: 0 } });
  });
  it('falls back to English details only after a confirmed localized 404', async () => {
    mocks.get.mockImplementation((path: string) => path.startsWith('/fr/')
      ? Promise.reject(Object.assign(new Error('Not published in French'), { response: { status: 404 } }))
      : Promise.resolve({ data: {
          id: 'base1-4', localId: '4', name: 'Charizard', category: 'Pokemon',
          set: { id: 'base1', name: 'Base Set' },
        } }));
    const { getTCGCardForPage } = await import('./tcg');

    await expect(getTCGCardForPage('base1-4', 'fr')).resolves.toMatchObject({ name: 'Charizard' });
    expect(mocks.get.mock.calls.map(([path]) => path)).toEqual(['/fr/cards/base1-4', '/en/cards/base1-4']);
  });
  it('returns null for a confirmed English 404, even with a cached detail', async () => {
    const card = { id: 'base1-4', localId: '4', name: 'Charizard', category: 'Pokemon' as const, set: { id: 'base1', name: 'Base Set' } };
    mocks.get.mockResolvedValueOnce({ data: card }).mockRejectedValueOnce(Object.assign(new Error('Missing card'), { response: { status: 404 } }));
    const { getTCGCardForPage } = await import('./tcg');

    await getTCGCardForPage('base1-4', 'en');
    await expect(getTCGCardForPage('base1-4', 'en')).resolves.toBeNull();
    expect(mocks.getCachedData).not.toHaveBeenCalledWith(expect.any(String), true);
  });
  it('retains searchable card summaries when optional visual metadata is unavailable', async () => {
    mocks.get.mockImplementation((path: string) => {
      if (path.startsWith('/fr/cards?')) return Promise.resolve({ data: [{ id: 'base1-4', localId: '4', name: 'Dracaufeu' }] });
      return Promise.reject(Object.assign(new Error('Unavailable detail'), { response: { status: 503 } }));
    });
    const { searchCards, DEFAULT_TCG_CARD_FILTERS } = await import('./tcg');

    await expect(searchCards({ ...DEFAULT_TCG_CARD_FILTERS, searchTerm: 'Dracaufeu', sortBy: 'name' }, 'fr', 1, 48, undefined, undefined, undefined, false, { allowEnglishFallback: false }))
      .resolves.toMatchObject({ cards: [{ id: 'base1-4', name: 'Dracaufeu' }] });
  });
  it('retries incomplete public search results after the short cache window', async () => {
    vi.useFakeTimers();
    const card = { id: 'base1-4', localId: '4', name: 'Charizard' };
    mocks.get.mockImplementation((path: string) => {
      if (path.startsWith('/en/cards?')) return Promise.resolve({ data: [card] });
      return Promise.reject(Object.assign(new Error('TCGdex unavailable'), { response: { status: 503 } }));
    });
    const { searchCards } = await import('./tcg');
    const filters = { searchTerm: 'Charizard', sortBy: 'name' as const };

    await expect(searchCards(filters, 'en')).resolves.toMatchObject({ cards: [card] });
    const initialRequestCount = mocks.get.mock.calls.length;
    await searchCards(filters, 'en');
    expect(mocks.get).toHaveBeenCalledTimes(initialRequestCount);

    await vi.advanceTimersByTimeAsync(30_001);
    await searchCards(filters, 'en');
    expect(mocks.get).toHaveBeenCalledTimes(initialRequestCount * 2);
  });
  it('keeps English fallback data out of strict localized card lookups', async () => {
    let frenchRequests = 0;
    mocks.get.mockImplementation((path: string) => {
      if (path.startsWith('/fr/')) {
        frenchRequests += 1;
        if (frenchRequests === 1) {
          return Promise.reject(Object.assign(new Error('Missing translation'), { response: { status: 404 } }));
        }
        return Promise.resolve({ data: { id: 'base1-4', localId: '4', name: 'Dracaufeu', image: 'https://assets.tcgdex.net/fr/base/base1/4' } });
      }
      return Promise.resolve({ data: { id: 'base1-4', localId: '4', name: 'Charizard', image: 'https://assets.tcgdex.net/en/base/base1/4' } });
    });

    const { getTCGCard } = await import('./tcg');
    await expect(getTCGCard('base1-4', 'fr')).resolves.toMatchObject({ name: 'Charizard' });
    await expect(getTCGCard('base1-4', 'fr', undefined, { allowEnglishFallback: false }))
      .resolves.toMatchObject({ name: 'Dracaufeu' });
    expect(mocks.get.mock.calls.map(([path]) => path)).toEqual([
      '/fr/cards/base1-4',
      '/en/cards/base1-4',
      '/fr/cards/base1-4',
    ]);
  });
  it('keeps localized detail failures retryable instead of caching a missing card', async () => {
    const unavailable = Object.assign(new Error('Upstream unavailable'), { response: { status: 503 } });
    mocks.get.mockRejectedValue(unavailable);

    const { getTCGCard } = await import('./tcg');
    await expect(getTCGCard('base1-5', 'fr', undefined, { allowEnglishFallback: false })).rejects.toBe(unavailable);
    await expect(getTCGCard('base1-5', 'fr', undefined, { allowEnglishFallback: false })).rejects.toBe(unavailable);
    expect(mocks.get).toHaveBeenCalledTimes(2);
    expect(mocks.setCachedData).not.toHaveBeenCalled();
  });
  it.each([429, 503])('keeps a %i search failure retryable without persisting an empty result', async status => {
    const failure = Object.assign(new Error('Upstream unavailable'), { response: { status } });
    mocks.get.mockRejectedValueOnce(failure).mockResolvedValue({ data: [] });
    const { searchCards } = await import('./tcg');
    await expect(searchCards({}, 'en')).rejects.toBe(failure);
    expect(mocks.setCachedData).not.toHaveBeenCalled();
    await expect(searchCards({}, 'en')).resolves.toEqual({ cards: [], hasMore: false });
    expect(mocks.get).toHaveBeenCalledTimes(2);
  });
  it.each([429, 503])('uses the established stale result during a %i search failure', async status => {
    const stale = { cards: [{ id: 'base1-4', localId: '4', name: 'Charizard' }], hasMore: false };
    mocks.getCachedData.mockImplementation((_key: string, allowExpired?: boolean) => Promise.resolve(allowExpired ? stale : null));
    mocks.get.mockRejectedValue(Object.assign(new Error('Upstream unavailable'), { response: { status } }));
    const { searchCards } = await import('./tcg');
    await expect(searchCards({}, 'en')).resolves.toBe(stale);
    expect(mocks.setCachedData).not.toHaveBeenCalled();
  });

  it.each(['getSetById', 'getTCGCard', 'getCardsBySet'] as const)(
    '%s never turns an upstream outage into cached missing data', async method => {
      const failure = Object.assign(new Error('Upstream unavailable'), { response: { status: 503 } });
      mocks.get.mockRejectedValue(failure);
      const api = await import('./tcg');
      const id = method === 'getTCGCard' ? 'base1-4' : 'base1';
      await expect(api[method](id, 'en')).rejects.toBe(failure);
      await expect(api[method](id, 'en')).rejects.toBe(failure);
      expect(mocks.setCachedData).not.toHaveBeenCalled();
    },
  );

  it('does not report a localized set missing when its English fallback is unavailable', async () => {
    const missing = Object.assign(new Error('Missing translation'), { response: { status: 404 } });
    const unavailable = Object.assign(new Error('English unavailable'), { response: { status: 503 } });
    mocks.get.mockImplementation((path: string) => Promise.reject(path.startsWith('/fr/') ? missing : unavailable));
    const { getSetById } = await import('./tcg');
    await expect(getSetById('base1', 'fr')).rejects.toBe(unavailable);
    await expect(getSetById('base1', 'fr')).rejects.toBe(unavailable);
  });

  it('still returns null for a confirmed missing set', async () => {
    mocks.get.mockRejectedValue(Object.assign(new Error('Missing'), { response: { status: 404 } }));
    const { getSetById } = await import('./tcg');
    await expect(getSetById('missing-set', 'en')).resolves.toBeNull();
    await expect(getSetById('missing-set', 'en')).resolves.toBeNull();
  });

  it('keeps an unavailable catalog card as a removable custom collection placeholder', async () => {
    mocks.get.mockRejectedValue(Object.assign(new Error('Missing'), { response: { status: 404 } }));
    const { getTCGCustomCollectionCardDetails } = await import('./tcg');
    const ref = {
      collectionId: '126e8648-39da-4fc9-88b2-fd194d28cc5a',
      cardId: 'base1-4',
      language: 'en' as const,
      cardName: 'Charizard',
      addedAt: '2026-10-19T10:00:00.000Z',
    };

    await expect(getTCGCustomCollectionCardDetails([ref, { ...ref, quantity: 2 }])).resolves.toEqual([{
      ref: { ...ref, quantity: 2 },
      card: { id: 'base1-4', localId: '4', name: 'Charizard' },
      unavailable: true,
    }]);
    expect(mocks.get).toHaveBeenCalledOnce();
  });
});
