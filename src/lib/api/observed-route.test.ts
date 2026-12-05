import * as Sentry from '@sentry/nextjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { markObservedRouteFailure, withObservedRouteHandler } from './observed-route';
import { resetSentryDeduplicationForTests } from '@/lib/sentry-observability';

class DatabaseFailure extends Error {
  constructor(readonly code?: unknown) {
    super('SELECT secret_value FROM profiles WHERE email = user@example.com AND token = top-secret');
  }
}

function getCapturedSentryError(): Error {
  const error = vi.mocked(Sentry.captureException).mock.calls[0]?.[0];
  if (!(error instanceof Error)) throw new Error('Expected Sentry to receive a summarized Error');
  return error;
}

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

  it('reports only a safe error type and valid SQLSTATE for a caught 5xx cause', async () => {
    const request = new Request('https://lunidex.app/api/profile', {
      method: 'PATCH',
      body: JSON.stringify({ email: 'user@example.com', password: 'top-secret' }),
    });
    const original = new DatabaseFailure('42703');
    const handler = withObservedRouteHandler(
      '/api/profile',
      'profile',
      async (receivedRequest: Request) => {
        void receivedRequest;
        return markObservedRouteFailure(
          Response.json({ error: 'Failed to update profile' }, { status: 500 }),
          original,
        );
      },
      { safeFailureDiagnostics: true },
    );

    const response = await handler(request);

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: 'Failed to update profile' });
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    const sentryError = getCapturedSentryError();
    expect(sentryError).toMatchObject({
      name: 'DatabaseFailure',
      message: 'Observed route failure (DatabaseFailure; SQLSTATE 42703)',
    });
    const sentryPayload = [sentryError.name, sentryError.message, sentryError.stack].join('\n');
    expect(sentryPayload).not.toContain('SELECT');
    expect(sentryPayload).not.toContain('secret_value');
    expect(sentryPayload).not.toContain('user@example.com');
    expect(sentryPayload).not.toContain('top-secret');
  });

  it.each([
    { label: 'unknown cause', cause: { message: 'private value', code: '42703' }, errorType: 'UnknownError', expected: 'Observed route failure (UnknownError)' },
    { label: 'missing SQLSTATE', cause: new DatabaseFailure(), errorType: 'DatabaseFailure', expected: 'Observed route failure (DatabaseFailure)' },
    { label: 'invalid driver code', cause: new DatabaseFailure('EPIPE'), errorType: 'DatabaseFailure', expected: 'Observed route failure (DatabaseFailure)' },
    { label: 'malformed SQLSTATE', cause: new DatabaseFailure('42703 email=user@example.com'), errorType: 'DatabaseFailure', expected: 'Observed route failure (DatabaseFailure)' },
  ])('omits $label from safe Sentry classification', async ({ cause, errorType, expected }) => {
    const handler = withObservedRouteHandler(
      '/api/tcg/custom-collections/:id/share',
      'tcg',
      async (receivedRequest: Request) => {
        void receivedRequest;
        return markObservedRouteFailure(
          Response.json({ error: 'Share settings unavailable' }, { status: 503 }),
          cause,
        );
      },
      { safeFailureDiagnostics: true },
    );

    const response = await handler(new Request('https://lunidex.app/api/tcg/custom-collections/123/share'));

    expect(response.status).toBe(503);
    expect(Sentry.captureException).toHaveBeenCalledOnce();
    const sentryError = getCapturedSentryError();
    expect(sentryError).toMatchObject({ name: errorType, message: expected });
    const sentryPayload = [sentryError.name, sentryError.message, sentryError.stack].join('\n');
    expect(sentryPayload).not.toContain('email=user@example.com');
    expect(sentryPayload).not.toContain('SELECT');
  });

  it('summarizes thrown failures on opted-in routes and rethrows the original error', async () => {
    const original = new DatabaseFailure('23505');
    const handler = withObservedRouteHandler(
      '/api/profile',
      'profile',
      async (receivedRequest: Request) => {
        void receivedRequest;
        throw original;
      },
      { safeFailureDiagnostics: true },
    );

    await expect(handler(new Request('https://lunidex.app/api/profile'))).rejects.toBe(original);
    const sentryError = getCapturedSentryError();
    expect(sentryError).toMatchObject({
      name: 'DatabaseFailure',
      message: 'Observed route failure (DatabaseFailure; SQLSTATE 23505)',
    });
    const sentryPayload = [sentryError.name, sentryError.message, sentryError.stack].join('\n');
    expect(sentryPayload).not.toContain('SELECT');
    expect(sentryPayload).not.toContain('user@example.com');
  });
});
