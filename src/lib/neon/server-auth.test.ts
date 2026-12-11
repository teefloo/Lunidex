import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
}));

vi.mock('@neondatabase/auth/next/server', () => ({
  createNeonAuth: vi.fn(() => ({
    handler: () => ({ POST: mocks.post }),
  })),
}));

import { rewriteDevelopmentAuthResponse } from './local-cookies';
import {
  deleteNeonAuthUser,
  extractNeonAuthSessionToken,
  revokeNeonAuthSession,
} from './server-auth';

function makeRequest(cookie: string): Request {
  return new Request('https://lunidex.app/api/auth/sign-out', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Cookie: cookie,
      Origin: 'https://lunidex.app',
    },
  });
}

describe('Neon Auth session revocation', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('NEON_AUTH_BASE_URL', 'https://auth.example.test');
    vi.stubEnv('NEON_AUTH_COOKIE_SECRET', 'a'.repeat(32));
    mocks.post.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('extracts the secure session token and decodes cookie encoding', () => {
    expect(extractNeonAuthSessionToken(
      'other=value; __Secure-neon-auth.session_token=session%2Dtoken; __Secure-neon-auth.session_data=stale',
    )).toBe('session-token');
  });

  it('supports the development cookie only in development', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(extractNeonAuthSessionToken('lunidex-neon-auth.session_token=dev-token')).toBe('dev-token');
    vi.stubEnv('NODE_ENV', 'test');
    expect(extractNeonAuthSessionToken('lunidex-neon-auth.session_token=dev-token')).toBeNull();
  });

  it('calls the upstream revoke-session endpoint with the exact token', async () => {
    mocks.post.mockResolvedValue(new Response(JSON.stringify({ status: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));

    const result = await revokeNeonAuthSession(makeRequest(
      '__Secure-neon-auth.session_token=session-token; __Secure-neon-auth.session_data=stale',
    ));

    expect(result).toEqual({ attempted: true, success: true });
    expect(mocks.post).toHaveBeenCalledOnce();
    const [request, context] = mocks.post.mock.calls[0] as [Request, { params: Promise<unknown> }];
    expect(await request.json()).toEqual({ token: 'session-token' });
    expect(request.headers.get('cookie')).toContain('__Secure-neon-auth.session_token=session-token');
    expect(await context.params).toEqual({ path: ['revoke-session'] });
  });

  it('reports upstream failures without treating logout as revoked', async () => {
    mocks.post.mockResolvedValue(new Response(JSON.stringify({ error: 'upstream failure' }), { status: 503 }));

    await expect(revokeNeonAuthSession(makeRequest(
      '__Secure-neon-auth.session_token=session-token',
    ))).resolves.toEqual({ attempted: true, success: false });
  });

  it('does not call Neon Auth when no session token is present', async () => {
    await expect(revokeNeonAuthSession(makeRequest('__Secure-neon-auth.session_data=stale')))
      .resolves.toEqual({ attempted: false, success: true });
    expect(mocks.post).not.toHaveBeenCalled();
  });
});

describe('Neon Auth user deletion', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('NEON_AUTH_BASE_URL', 'https://auth.example.test');
    vi.stubEnv('NEON_AUTH_COOKIE_SECRET', 'a'.repeat(32));
    mocks.post.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('rewrites development cookies on plain HTTP requests in development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const upstreamResponse = new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    mocks.post.mockResolvedValue(upstreamResponse);

    const request = new Request('http://127.0.0.1:3000/api/account', {
      method: 'DELETE',
      headers: {
        Accept: 'application/json',
        Cookie: 'lunidex-neon-auth.session_token=dev-token',
        Origin: 'http://127.0.0.1:3000',
      },
    });

    const result = await deleteNeonAuthUser(request, 'secret-password');

    expect(result).toEqual({ success: true, response: upstreamResponse });
    expect(mocks.post).toHaveBeenCalledOnce();
    const [forwardedRequest, context] = mocks.post.mock.calls[0] as [Request, { params: Promise<unknown> }];
    expect(forwardedRequest.headers.get('cookie')).toBe('__Secure-neon-auth.session_token=dev-token');
    expect(await forwardedRequest.json()).toEqual({ password: 'secret-password' });
    expect(await context.params).toEqual({ path: ['delete-user'] });
  });

  it('passes secure session cookies untouched and does not rewrite development cookies outside development', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    const upstreamResponse = new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    mocks.post.mockResolvedValue(upstreamResponse);

    const request = new Request('http://127.0.0.1:3000/api/account', {
      method: 'DELETE',
      headers: {
        Accept: 'application/json',
        Cookie: '__Secure-neon-auth.session_token=prod-token; lunidex-neon-auth.session_token=dev-token',
        Origin: 'http://127.0.0.1:3000',
      },
    });

    const result = await deleteNeonAuthUser(request, 'secret-password');

    expect(result).toEqual({ success: true, response: upstreamResponse });
    expect(mocks.post).toHaveBeenCalledOnce();
    const [forwardedRequest, context] = mocks.post.mock.calls[0] as [Request, { params: Promise<unknown> }];
    expect(forwardedRequest.headers.get('cookie')).toBe(
      '__Secure-neon-auth.session_token=prod-token; lunidex-neon-auth.session_token=dev-token',
    );
    expect(await forwardedRequest.json()).toEqual({ password: 'secret-password' });
    expect(await context.params).toEqual({ path: ['delete-user'] });
  });

  it('strips Authorization bearer JWT when a development session cookie is present in development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const upstreamResponse = new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    mocks.post.mockResolvedValue(upstreamResponse);

    const request = new Request('http://127.0.0.1:3000/api/account', {
      method: 'DELETE',
      headers: {
        Accept: 'application/json',
        Authorization: 'Bearer short-lived-neon-jwt',
        Cookie: 'lunidex-neon-auth.session_token=dev-token',
        Origin: 'http://127.0.0.1:3000',
      },
    });

    const result = await deleteNeonAuthUser(request, 'secret-password');

    expect(result).toEqual({ success: true, response: upstreamResponse });
    expect(mocks.post).toHaveBeenCalledOnce();
    const [forwardedRequest, context] = mocks.post.mock.calls[0] as [Request, { params: Promise<unknown> }];
    expect(forwardedRequest.headers.get('authorization')).toBeNull();
    expect(forwardedRequest.headers.get('cookie')).toBe('__Secure-neon-auth.session_token=dev-token');
    expect(await context.params).toEqual({ path: ['delete-user'] });
  });

  it('strips Authorization bearer JWT when a secure session cookie is present outside development', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    const upstreamResponse = new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    mocks.post.mockResolvedValue(upstreamResponse);

    const request = new Request('https://lunidex.app/api/account', {
      method: 'DELETE',
      headers: {
        Accept: 'application/json',
        Authorization: 'Bearer short-lived-neon-jwt',
        Cookie: '__Secure-neon-auth.session_token=prod-token',
        Origin: 'https://lunidex.app',
      },
    });

    const result = await deleteNeonAuthUser(request, 'secret-password');

    expect(result).toEqual({ success: true, response: upstreamResponse });
    expect(mocks.post).toHaveBeenCalledOnce();
    const [forwardedRequest, context] = mocks.post.mock.calls[0] as [Request, { params: Promise<unknown> }];
    expect(forwardedRequest.headers.get('authorization')).toBeNull();
    expect(forwardedRequest.headers.get('cookie')).toBe('__Secure-neon-auth.session_token=prod-token');
    expect(await context.params).toEqual({ path: ['delete-user'] });
  });

  it('preserves Authorization bearer token when no session cookie is present', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    const upstreamResponse = new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    mocks.post.mockResolvedValue(upstreamResponse);

    const request = new Request('https://lunidex.app/api/account', {
      method: 'DELETE',
      headers: {
        Accept: 'application/json',
        Authorization: 'Bearer native-session-token',
        Origin: 'https://lunidex.app',
      },
    });

    const result = await deleteNeonAuthUser(request, 'secret-password');

    expect(result).toEqual({ success: true, response: upstreamResponse });
    expect(mocks.post).toHaveBeenCalledOnce();
    const [forwardedRequest, context] = mocks.post.mock.calls[0] as [Request, { params: Promise<unknown> }];
    expect(forwardedRequest.headers.get('authorization')).toBe('Bearer native-session-token');
    expect(forwardedRequest.headers.get('cookie')).toBeNull();
    expect(await context.params).toEqual({ path: ['delete-user'] });
  });

  it('rewrites Set-Cookie headers on a 204 response for plain HTTP development requests', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const request = new Request('http://127.0.0.1:3000/api/account', { method: 'DELETE' });
    const response = new Response(null, { status: 204 });
    response.headers.append(
      'Set-Cookie',
      '__Secure-neon-auth.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict; Secure',
    );

    const rewritten = rewriteDevelopmentAuthResponse(response, request);

    expect(rewritten.status).toBe(204);
    expect(rewritten.headers.getSetCookie()).toEqual([
      'lunidex-neon-auth.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict',
    ]);
  });
});
