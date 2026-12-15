// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  reportFallback: vi.fn(),
  reportSentryException: vi.fn(),
}));

vi.mock('@/lib/sentry-observability', () => ({
  isLikelyNetworkError: (error: unknown) => error instanceof TypeError,
  reportFallback: mocks.reportFallback,
  reportSentryException: mocks.reportSentryException,
}));

vi.mock('@/lib/posthog-client', () => ({
  capturePostHogEvent: vi.fn(),
}));

import { AuthProvider, useAuth } from './AuthProvider';

function jsonResponse(status: number, payload: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    json: async () => payload,
  } as Response;
}

function AuthProbe() {
  const { sessionStatus, user } = useAuth();
  return createElement('output', { 'data-status': sessionStatus }, user?.id ?? 'none');
}

describe('AuthProvider', () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalVisibilityDescriptor: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED = 'true';
    vi.stubGlobal('fetch', mocks.fetch);
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED;
    if (originalVisibilityDescriptor) {
      Object.defineProperty(document, 'visibilityState', originalVisibilityDescriptor);
    } else {
      delete (document as { visibilityState?: DocumentVisibilityState }).visibilityState;
    }
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function renderAuth() {
    await act(async () => {
      root.render(createElement(AuthProvider, null, createElement(AuthProbe)));
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  function getOutput() {
    const el = container.querySelector('output');
    return {
      status: el?.getAttribute('data-status'),
      userId: el?.textContent,
    };
  }

  it('deduplicates concurrent focus and visibilitychange events into a single get-session request', async () => {
    let resolveSecond!: (value: Response) => void;
    mocks.fetch
      .mockResolvedValueOnce(jsonResponse(200, {
        user: { id: 'user-1', email: 'trainer@lunidex.app', name: 'Trainer' },
        session: { expiresAt: '2027-01-01T00:00:00.000Z' },
      }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => {
        resolveSecond = resolve;
      }));

    await renderAuth();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(getOutput()).toEqual({ status: 'resolved', userId: 'user-1' });

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });

    expect(mocks.fetch).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveSecond(jsonResponse(200, {
        user: { id: 'user-1', email: 'trainer@lunidex.app', name: 'Trainer' },
        session: { expiresAt: '2027-01-01T00:00:00.000Z' },
      }));
      await Promise.resolve();
    });
  });

  it('ignores visibilitychange when document.visibilityState is hidden', async () => {
    mocks.fetch.mockResolvedValueOnce(jsonResponse(200, {
      user: { id: 'user-1', email: 'trainer@lunidex.app', name: 'Trainer' },
      session: { expiresAt: '2027-01-01T00:00:00.000Z' },
    }));

    await renderAuth();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it('performs 1 bounded retry on 503 before concluding unavailable and reporting to Sentry', async () => {
    mocks.fetch
      .mockResolvedValueOnce(jsonResponse(503, { error: 'Unavailable' }))
      .mockResolvedValueOnce(jsonResponse(503, { error: 'Unavailable' }));

    await renderAuth();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(getOutput().status).toBe('checking');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(getOutput()).toEqual({ status: 'unavailable', userId: 'none' });
    expect(mocks.reportFallback).toHaveBeenCalledWith('sync-unavailable', {
      feature: 'auth',
      operation: 'get-session',
      status: 503,
      error_type: 'Http5xx',
    });
    expect(mocks.reportSentryException).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'SessionHttpError', status: 503 }),
      {
        feature: 'auth',
        operation: 'get-session',
        status: 503,
        error_type: 'Http5xx',
      },
    );
  });

  it('performs 1 bounded retry on 8000ms timeout before concluding unavailable', async () => {
    mocks.fetch.mockImplementation(() => new Promise<Response>(() => undefined));

    await renderAuth();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_400);
    });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });

    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(getOutput().status).toBe('unavailable');
    expect(mocks.reportSentryException).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'TimeoutError' }),
      {
        feature: 'auth',
        operation: 'get-session',
        error_type: 'TimeoutError',
      },
    );
  });

  it('treats 401 from /api/auth/get-session as a clean resolved unauthenticated session without retry', async () => {
    mocks.fetch.mockResolvedValueOnce(jsonResponse(401, { error: 'Unauthorized' }));

    await renderAuth();

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(getOutput()).toEqual({ status: 'resolved', userId: 'none' });
    expect(mocks.reportFallback).not.toHaveBeenCalled();
    expect(mocks.reportSentryException).not.toHaveBeenCalled();
  });

  it('recovers on window online event when sessionStatus is unavailable', async () => {
    mocks.fetch
      .mockResolvedValueOnce(jsonResponse(503, { error: 'Unavailable' }))
      .mockResolvedValueOnce(jsonResponse(503, { error: 'Unavailable' }))
      .mockResolvedValueOnce(jsonResponse(200, {
        user: { id: 'user-1', email: 'trainer@lunidex.app', name: 'Trainer' },
        session: { expiresAt: '2027-01-01T00:00:00.000Z' },
      }));

    await renderAuth();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(getOutput()).toEqual({ status: 'unavailable', userId: 'none' });

    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.fetch).toHaveBeenCalledTimes(3);
    expect(getOutput()).toEqual({ status: 'resolved', userId: 'user-1' });
  });
});
