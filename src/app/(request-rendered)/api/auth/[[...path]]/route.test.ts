import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: {
    get: vi.fn(),
    post: vi.fn(),
  },
  getAuth: vi.fn(),
  flushSentryEvents: vi.fn().mockResolvedValue(undefined),
  reportHttpFailure: vi.fn(),
  reportSentryException: vi.fn(),
}));

vi.mock('better-auth/next-js', () => ({
  toNextJsHandler: (auth: typeof mocks.auth) => ({ GET: auth.get, POST: auth.post }),
}));
vi.mock('@/lib/auth/server', () => ({ getBetterAuthServer: mocks.getAuth }));
vi.mock('@/lib/api/observed-route', () => ({
  withObservedRouteHandler: (_path: string, _feature: string, handler: (request: Request) => Promise<Response>) => handler,
}));
vi.mock('@/lib/sentry-observability', () => ({
  flushSentryEvents: mocks.flushSentryEvents,
  reportHttpFailure: mocks.reportHttpFailure,
  reportSentryException: mocks.reportSentryException,
}));

import { GET, POST } from './route';

function makeRequest(method: 'GET' | 'POST'): Request {
  return new Request('https://lunidex.app/api/auth/get-session', { method });
}

describe('standalone Better Auth route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAuth.mockReturnValue(mocks.auth);
  });

  it('passes GET requests to Better Auth', async () => {
    const expected = Response.json({ user: null, session: null });
    mocks.auth.get.mockResolvedValue(expected);

    const response = await GET(makeRequest('GET'));

    expect(response).toBe(expected);
    expect(mocks.auth.get).toHaveBeenCalledOnce();
  });

  it('passes POST requests and payloads to Better Auth', async () => {
    const expected = Response.json({ status: true });
    mocks.auth.post.mockResolvedValue(expected);

    const response = await POST(makeRequest('POST'));

    expect(response).toBe(expected);
    expect(mocks.auth.post).toHaveBeenCalledOnce();
  });

  it('fails closed when Better Auth is not configured', async () => {
    mocks.getAuth.mockReturnValue(null);

    const response = await GET(makeRequest('GET'));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Authentication is not configured' });
    expect(mocks.auth.get).not.toHaveBeenCalled();
  });
});
