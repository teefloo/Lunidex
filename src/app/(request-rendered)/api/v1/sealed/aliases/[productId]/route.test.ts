import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const { getSealedProducts, setSealedAlias } = vi.hoisted(() => ({
  getSealedProducts: vi.fn(),
  setSealedAlias: vi.fn(),
}));
vi.mock('@/lib/tcg-sealed-server', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/tcg-sealed-server')>(),
  getSealedProducts, setSealedAlias,
}));
vi.mock('@/lib/public-api', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/public-api')>(),
  runPublicApi: (
    _request: NextRequest, _route: string, _op: string, _cost: unknown,
    run: (context: { sql: null; userId: string }) => Promise<Response>,
  ) => run({ sql: null, userId: 'test-owner' }),
}));

import { GET, PUT } from './route';

const URL = 'http://localhost/api/v1/sealed/aliases/123';
const context = { params: Promise.resolve({ productId: '123' }) };

beforeEach(() => {
  getSealedProducts.mockReset();
  setSealedAlias.mockReset();
});

it('reads the current account alias and does not return catalogue internals', async () => {
  getSealedProducts.mockResolvedValue([{ alias: 'Mon ETB', name: 'Catalogue name' }]);
  const response = await GET(new NextRequest(URL), context);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ data: { productId: 123, alias: 'Mon ETB' } });
  expect(getSealedProducts).toHaveBeenCalledWith(null, 'test-owner', [123], false);
});

it('clears only on explicit null or empty and validates the boundary before changing the alias', async () => {
  const put = (body: unknown) => PUT(new NextRequest(URL, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), context);
  expect((await put({})).status).toBe(422);
  expect((await put({ alias: 'x'.repeat(513) })).status).toBe(422);
  expect(setSealedAlias).not.toHaveBeenCalled();
  setSealedAlias.mockResolvedValue({ productId: 123, alias: null });
  const response = await put({ alias: null });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ data: { productId: 123, alias: null } });
  expect(setSealedAlias).toHaveBeenCalledWith(null, 'test-owner', 123, null);
});
