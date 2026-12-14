import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  betterAuth: vi.fn(),
  capturedOptions: null as unknown,
  getPostgresClient: vi.fn(() => null),
}));

vi.mock('better-auth', () => ({ betterAuth: mocks.betterAuth }));
vi.mock('@/lib/database/postgres', () => ({
  getPostgresClient: mocks.getPostgresClient,
  getPostgresPool: vi.fn(() => ({})),
}));
vi.mock('@/lib/auth/account-lifecycle', () => ({
  markAppAccountDeleted: vi.fn(),
  removeApplicationData: vi.fn(),
}));
vi.mock('@/lib/resend', () => ({ sendAuthenticationEmail: vi.fn() }));
vi.mock('kysely', () => ({ PostgresDialect: class PostgresDialect {} }));
vi.mock('better-auth/plugins', () => ({ organization: () => ({ id: 'organization' }) }));

import { getBetterAuthServer } from './server';

describe('Better Auth email signup configuration', () => {
  beforeEach(() => {
    vi.stubEnv('DATABASE_URL', 'postgresql://test@localhost/lunidex');
    vi.stubEnv('BETTER_AUTH_SECRET', 'test-only-secret-that-is-at-least-32-chars');
    vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
    vi.stubEnv('GOOGLE_CLIENT_ID', 'test-client-id');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-client-secret');
    delete globalThis.__lunidexBetterAuthServer;
    mocks.capturedOptions = null;
    mocks.betterAuth.mockImplementation((options: unknown) => {
      mocks.capturedOptions = options;
      return { api: {} };
    });
  });

  afterEach(() => {
    delete globalThis.__lunidexBetterAuthServer;
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('sends verification mail and creates no session until email sign-in', () => {
    expect(getBetterAuthServer()).not.toBeNull();
    const options = mocks.capturedOptions as {
      emailAndPassword: { autoSignIn: boolean; requireEmailVerification: boolean };
      emailVerification: { sendOnSignUp: boolean };
      hooks: { before?: unknown };
      databaseHooks: { session: { create: { before?: (session: { userId: string }) => Promise<boolean | void> } } };
      socialProviders: { google?: { requireEmailVerification?: boolean } };
    };

    expect(options.emailVerification.sendOnSignUp).toBe(true);
    expect(options.emailAndPassword.autoSignIn).toBe(false);
    // The global Better Auth gate stays disabled so pre-cutover users can sign in.
    expect(options.emailAndPassword.requireEmailVerification).toBe(false);
    expect(options.hooks.before).toBeDefined();
    expect(options.databaseHooks.session.create.before).toBeDefined();
    expect(options.socialProviders.google?.requireEmailVerification).toBe(true);
  });

  it('creates an application profile before issuing a session for an Auth-only identity', async () => {
    const userId = '00000000-0000-4000-8000-000000000032';
    const statementCalls: Array<{ statement: string; values: unknown[] }> = [];
    const sqlTag = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const statement = strings.join('?');
      statementCalls.push({ statement, values });
      if (statement.includes('select deletion_state')) return [{ deletion_state: 'active' }];
      if (statement.includes('select profiles.id')) return [{ id: userId }];
      return [];
    });
    const sql = Object.assign(sqlTag, {
      query: vi.fn(async (query: string, values: readonly unknown[] = []) => {
        statementCalls.push({ statement: query, values: [...values] });
        return [{ id: userId, email: 'historical-user@example.invalid', name: 'Historic Trainer' }];
      }),
      transaction: vi.fn(async (callback: (transactionSql: typeof sqlTag) => readonly Promise<unknown[]>[]) =>
        Promise.all(callback(sqlTag))),
      unsafe: vi.fn(),
    });
    mocks.getPostgresClient.mockReturnValue(sql as never);

    expect(getBetterAuthServer()).not.toBeNull();
    const options = mocks.capturedOptions as {
      databaseHooks: {
        session: {
          create: {
            before?: (session: { userId: string }) => Promise<boolean | void>;
          };
        };
      };
    };
    const beforeCreateSession = options.databaseHooks.session.create.before;
    expect(beforeCreateSession).toBeTypeOf('function');

    await expect(beforeCreateSession!({ userId })).resolves.toBe(true);

    expect(sql.query).toHaveBeenCalledWith(
      'select id, email, name from neon_auth."user" where id = $1 limit 1',
      [userId],
    );
    expect(statementCalls.some(({ statement }) => statement.includes('insert into app.users'))).toBe(true);
    const profileInsert = statementCalls.find(({ statement }) => statement.includes('insert into public.profiles'));
    expect(profileInsert?.values).toContain(userId);
    expect(profileInsert?.values).toContain('Historic Trainer');
    expect(sql.transaction).toHaveBeenCalledOnce();
  });
});
