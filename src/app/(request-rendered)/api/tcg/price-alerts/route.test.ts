import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getPostgresClient: vi.fn(),
  getAuthUserFromRequest: vi.fn(),
  consumeRouteRateLimit: vi.fn(),
}));

vi.mock('@/lib/api/observed-route', () => ({
  withObservedRouteHandler: (_route: string, _feature: string, handler: (...args: never[]) => unknown) => handler,
}));

vi.mock('@/lib/database/postgres', () => ({
  getPostgresClient: mocks.getPostgresClient,
}));

vi.mock('@/lib/auth/server', () => ({
  getAuthUserFromRequest: mocks.getAuthUserFromRequest,
  ensureAppUser: vi.fn(),
}));

vi.mock('@/lib/rate-limit-store', () => ({
  consumeRouteRateLimit: mocks.consumeRouteRateLimit,
}));

import { DELETE, GET, PATCH, POST } from './route';

describe('TCG price alerts route', () => {
  // PRICE_ALERTS_ENABLED is intentionally hardcoded to false in route.ts until
  // standards-compliant web-push payload encryption is implemented. All 4 HTTP
  // methods therefore return 410 before auth and consumeRouteRateLimit run.
  it('returns 410 for GET, POST, PATCH, and DELETE while price alerts are paused', async () => {
    const baseUrl = 'https://lunidex.app/api/tcg/price-alerts';

    const getRes = await GET(new NextRequest(baseUrl, { method: 'GET' }));
    const postRes = await POST(new NextRequest(baseUrl, { method: 'POST' }));
    const patchRes = await PATCH(new NextRequest(baseUrl, { method: 'PATCH' }));
    const deleteRes = await DELETE(new NextRequest(`${baseUrl}?id=00000000-0000-4000-8000-000000000001`, { method: 'DELETE' }));

    for (const res of [getRes, postRes, patchRes, deleteRes]) {
      expect(res.status).toBe(410);
      await expect(res.json()).resolves.toEqual({ error: 'Price alerts are temporarily unavailable' });
    }
    expect(mocks.getPostgresClient).not.toHaveBeenCalled();
    expect(mocks.getAuthUserFromRequest).not.toHaveBeenCalled();
    expect(mocks.consumeRouteRateLimit).not.toHaveBeenCalled();
  });
});
