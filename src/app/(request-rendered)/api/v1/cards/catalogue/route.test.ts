import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const { searchCards } = vi.hoisted(() => ({ searchCards: vi.fn() }));
vi.mock('@/lib/api/tcg', () => ({ searchCards }));
vi.mock('@/lib/public-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/public-api')>();
  return {
    ...actual,
    // Auth and quotas are already covered separately. Keep the handler and
    // its request/response validation real without using credentials or a DB.
    runPublicApi: async (
      _request: NextRequest, _route: string, _op: string, _cost: unknown,
      run: () => Promise<Response>,
    ) => run(),
  };
});

import { GET } from './route';

beforeEach(() => searchCards.mockReset());

it('searches by name and set in the requested language without exposing card prices', async () => {
  searchCards.mockResolvedValue({
    cards: [{ id: 'sv03.5-006', localId: '006', name: 'Dracaufeu', pricing: { cm: 9000 } }],
    hasMore: true,
  });
  const response = await GET(new NextRequest('https://example.test/api/v1/cards/catalogue?q=Dracaufeu&setId=sv03.5&language=fr&page=2&limit=10'));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(searchCards.mock.calls[0]).toEqual([
    { searchTerm: 'Dracaufeu', selectedSet: 'sv03.5' }, 'fr', 2, 10,
    undefined, undefined, undefined, false, { allowEnglishFallback: false, hydrateVisualMetadata: false },
  ]);
  const result = await response.json();
  expect(result).toMatchObject({
    data: [{ id: 'sv03.5-006', localId: '006', name: 'Dracaufeu' }],
    meta: { page: 2, limit: 10, hasMore: true },
  });
  expect(result.data[0]).not.toHaveProperty('pricing');
});

it.each(['', '?setId=invalid%2Fset', '?q=Ex&language=unrecognized', '?q=Ex&page=101', '?q=Ex&limit=51'])(
  'rejects an unbounded or malformed catalogue query (%s)',
  async (query) => {
    const response = await GET(new NextRequest(`https://example.test/api/v1/cards/catalogue${query}`));
    expect(response.status).toBe(422);
    expect(searchCards).not.toHaveBeenCalled();
  },
);
