import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { getNeonUserFromRequest } from './auth';

describe('Neon Auth request session validation', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('NEON_AUTH_BASE_URL', 'https://auth.example.test');
    vi.spyOn(globalThis, 'fetch').mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('revalidates the exact session cookie without trusting session-data cache', async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockResolvedValue(Response.json({
      user: { id: 'user-1', email: 'user@example.test', name: 'Test User' },
    }));

    const user = await getNeonUserFromRequest(new Request('https://lunidex.app/api/profile', {
      headers: {
        Cookie: '__Secure-neon-auth.session_token=session-token; __Secure-neon-auth.session_data=stale',
      },
    }));

    expect(user).toEqual({
      id: 'user-1',
      email: 'user@example.test',
      user_metadata: { name: 'Test User', display_name: 'Test User' },
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string | URL, RequestInit | undefined];
    expect(url.toString()).toBe('https://auth.example.test/get-session?disableCookieCache=true');
    expect(new Headers(init?.headers).get('cookie')).toContain(
      '__Secure-neon-auth.session_token=session-token',
    );
  });

  it('does not contact Neon Auth when no session token is present', async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    await expect(getNeonUserFromRequest(new Request('https://lunidex.app/api/profile', {
      headers: { Cookie: '__Secure-neon-auth.session_data=stale' },
    }))).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('instruments a remote JWKS fetch for bearer authentication without a session cookie', async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    const originalFetch = globalThis.fetch;
    const loggedAggregates: string[] = [];
    const consoleInfo = vi.spyOn(console, 'info').mockImplementation((message?: unknown) => {
      loggedAggregates.push(String(message));
    });
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'local-test-key';
    jwk.use = 'sig';
    jwk.alg = 'RS256';

    const nowSeconds = Math.floor(Date.now() / 1000);
    vi.stubEnv('LUNIDEX_CU_TELEMETRY_ENABLED', 'true');
    vi.stubEnv('LUNIDEX_CU_TELEMETRY_STARTED_AT', String(nowSeconds - 1));
    vi.stubEnv('LUNIDEX_CU_TELEMETRY_EXPIRES_AT', String(nowSeconds + 24 * 60 * 60));
    vi.stubEnv('NEON_AUTH_BASE_URL', 'https://auth.example.test');
    vi.stubEnv('NEON_AUTH_JWKS_URL', 'https://auth.example.test/jwks');
    vi.stubEnv('NEON_AUTH_JWT_ISSUER', 'https://issuer.example.test');
    vi.stubEnv('NEON_AUTH_JWT_AUDIENCE', 'lunidex-test');
    fetchMock.mockResolvedValue(Response.json({ keys: [jwk] }));

    vi.resetModules();
    try {
      const { getNeonUserFromRequest: getUser } = await import('./auth');
      const token = await new SignJWT({ email: 'bearer-user@example.test', name: 'Bearer User' })
        .setProtectedHeader({ alg: 'RS256', kid: 'local-test-key' })
        .setIssuer('https://issuer.example.test')
        .setAudience('lunidex-test')
        .setSubject('bearer-user')
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(privateKey);

      const user = await getUser(new Request('https://lunidex.app/api/profile', {
        headers: { Authorization: `Bearer ${token}` },
      }));

      expect(user).toEqual({
        id: 'bearer-user',
        email: 'bearer-user@example.test',
        user_metadata: { name: 'Bearer User', display_name: 'Bearer User' },
      });
      expect(fetchMock).toHaveBeenCalledOnce();

      const { flushNeonCuTelemetry } = await import('./cu-telemetry');
      expect(flushNeonCuTelemetry()).toBe(1);
      const aggregates = loggedAggregates.map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(aggregates).toEqual(expect.arrayContaining([
        expect.objectContaining({
          event: 'lunidex_neon_cu_telemetry',
          system: 'neon_auth',
          family: 'auth_jwks',
          routeFamily: 'unscoped',
          method: 'GET',
          status: '2xx',
          count: 1,
        }),
      ]));
      expect(JSON.stringify(aggregates)).not.toContain(token);
    } finally {
      globalThis.fetch = originalFetch;
      vi.resetModules();
      consoleInfo.mockRestore();
    }
  });
});
