import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  sql: vi.fn(),
  getPostgresClient: vi.fn(),
  getAuthUserFromRequest: vi.fn(),
  ensureAppUser: vi.fn(),
  reportSentryException: vi.fn(),
}));

vi.mock('@/lib/database/postgres', () => ({ getPostgresClient: mocks.getPostgresClient }));
vi.mock('@/lib/auth/server', () => ({ getAuthUserFromRequest: mocks.getAuthUserFromRequest, ensureAppUser: mocks.ensureAppUser }));
vi.mock('@/lib/database/errors', () => ({ isInactiveAccountError: () => false }));
vi.mock('@/lib/rate-limit', () => ({ ipKey: () => 'test' }));
vi.mock('@/lib/rate-limit-store', () => ({
  consumeRouteRateLimit: async () => ({
    allowed: true,
    remaining: 9,
    resetAt: Date.now() + 60_000,
    backend: 'postgres',
  }),
}));
vi.mock('@/lib/sentry-observability', () => ({ reportSentryException: mocks.reportSentryException }));
vi.mock('@/lib/api/observed-route', () => ({ withObservedRouteHandler: (_route: string, _feature: string, handler: unknown) => handler }));

import { GET } from './route';

describe('quiz leaderboard API', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getPostgresClient.mockReturnValue(mocks.sql);
    mocks.getAuthUserFromRequest.mockResolvedValue(null);
  });

  it('returns unavailable and reports the exception when the ranking query fails', async () => {
    const error = new Error('PostgreSQL connection unavailable');
    mocks.sql.mockRejectedValue(error);

    const response = await GET(new NextRequest('https://lunidex.test/api/quiz/leaderboard?period=day'));

    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ error: 'Leaderboard unavailable' });
    expect(mocks.reportSentryException).toHaveBeenCalledWith(error, {
      feature: 'quiz',
      route: '/api/quiz/leaderboard',
      method: 'GET',
      operation: 'leaderboard-read',
    });
  });
});
