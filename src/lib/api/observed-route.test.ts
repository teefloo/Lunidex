import * as Sentry from '@sentry/nextjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { withObservedRouteHandler } from './observed-route';
import { resetSentryDeduplicationForTests } from '@/lib/sentry-observability';
import { getCurrentNeonTelemetryRouteFamily } from '@/lib/neon/cu-route-context';

vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  flush: vi.fn(() => Promise.resolve(true)),
  getClient: vi.fn(() => ({})),
  withScope: vi.fn((callback: (scope: { setTag: () => void; setContext: () => void }) => void) => {
    callback({ setTag: vi.fn(), setContext: vi.fn() });
  }),
}));

describe('observed route handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSentryDeduplicationForTests();
  });

  it('reports server responses without reading the request body', async () => {
    const request = new Request('https://lunidex.app/api/profile', {
      method: 'POST',
      body: JSON.stringify({ email: 'user@example.com', secret: 'private' }),
    });
    const handler = withObservedRouteHandler('/api/profile', 'profile', async (request: Request) => {
      void request;
      return Response.json({ error: 'unavailable' }, { status: 503 });
    });

    const response = await handler(request);

    expect(response.status).toBe(503);
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    expect(Sentry.flush).toHaveBeenCalledWith(expect.any(Number));
    const timeout = vi.mocked(Sentry.flush).mock.calls[0][0];
    expect(timeout).toBeGreaterThan(0);
    expect(timeout).toBeLessThanOrEqual(1500);
    expect(JSON.stringify(vi.mocked(Sentry.captureException).mock.calls)).not.toContain('user@example.com');
  });

  it('captures and rethrows unexpected handler exceptions', async () => {
    const error = new Error('database failed');
    const handler = withObservedRouteHandler('/api/tcg/cards/:id', 'tcg', async (request: Request) => {
      void request;
      throw error;
    });

    await expect(handler(new Request('https://lunidex.app/api/tcg/cards/secret'))).rejects.toBe(error);
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    expect(Sentry.flush).toHaveBeenCalledWith(expect.any(Number));
    expect(vi.mocked(Sentry.flush).mock.calls[0][0]).toBeGreaterThan(0);
    expect(vi.mocked(Sentry.flush).mock.calls[0][0]).toBeLessThanOrEqual(1500);
  });

  it('ignores expected client error responses', async () => {
    const handler = withObservedRouteHandler('/api/profile', 'profile', async (request: Request) => {
      void request;
      return Response.json({ error: 'not found' }, { status: 404 });
    });

    await handler(new Request('https://lunidex.app/api/profile'));

    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });

  it('keeps only the static route family in async work and never derives it from the request URL', async () => {
    const handler = withObservedRouteHandler(
      '/api/tcg/price-history/:id',
      'tcg',
      async (request: Request) => {
        void request;
        return Response.json({ routeFamily: getCurrentNeonTelemetryRouteFamily() });
      },
    );

    const response = await handler(new Request('https://lunidex.app/api/tcg/price-history/private-card-id'));

    expect(await response.json()).toEqual({ routeFamily: 'price_history_api' });
  });

  it('can skip a synthetic Sentry issue for response statuses reported with the original exception', async () => {
    const handler = withObservedRouteHandler(
      '/api/tcg/sealed/products/:id/image',
      'tcg-sealed',
      async (request: Request) => {
        void request;
        return Response.json({ error: 'unavailable' }, { status: 500 });
      },
      { skipSentryResponseFailureStatuses: [500] },
    );

    const response = await handler(new Request('https://lunidex.app/api/tcg/sealed/products/42/image'));

    expect(response.status).toBe(500);
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });
});
