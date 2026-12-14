import { afterEach, describe, expect, it, vi } from 'vitest';
import { getIP } from 'better-auth/api';
import type { PostgresSql, PostgresSqlQuery } from '@/lib/database/postgres';
import { ensureAppUser, getBetterAuthIpAddressConfig } from './server';

const userId = '00000000-0000-4000-8000-000000000001';

interface Statement {
  sql: string;
  values: unknown[];
}

function makeSql(options: {
  deletionState: 'active' | 'pending' | 'deleted';
  profileRows: Array<{ id: string }>;
  existingRows?: Array<{ deletion_state: 'active' | 'pending' | 'deleted' }>;
}) {
  const statements: Statement[] = [];
  let transactionCount = 0;

  const runStatement = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const statement = strings.join('?');
    statements.push({ sql: statement, values });

    if (statement.includes('select u.deletion_state')) {
      return options.existingRows ?? [];
    }
    if (statement.includes('select deletion_state')) {
      return [{ deletion_state: options.deletionState }];
    }
    if (statement.includes('select profiles.id')) return options.profileRows;
    return [];
  };

  const tx = runStatement as unknown as PostgresSqlQuery;
  const sql = Object.assign(runStatement, {
    transaction: async (callback: (transactionSql: PostgresSqlQuery) => readonly Promise<unknown[]>[]) => {
      transactionCount += 1;
      return Promise.all(callback(tx));
    },
  }) as unknown as PostgresSql;

  return { sql, statements, getTransactionCount: () => transactionCount };
}

describe('ensureAppUser', () => {
  it('keeps an existing profile unchanged when Better Auth identity fields differ', async () => {
    const { sql, statements } = makeSql({
      deletionState: 'active',
      profileRows: [{ id: userId }],
    });

    await expect(ensureAppUser(sql, {
      id: userId,
      email: 'auth@example.test',
      user_metadata: { name: 'Better Auth Name' },
    })).resolves.toBe(true);

    const profileInsert = statements.find(({ sql: statement }) => statement.includes('insert into public.profiles'));
    expect(profileInsert?.sql).toMatch(/on conflict \(id\) do nothing/i);
    expect(profileInsert?.sql).not.toMatch(/do update|updated_at\s*=/i);
    expect(profileInsert?.values).toContain(userId);
    expect(profileInsert?.values).toContain('Better Auth Name');
    expect(profileInsert?.values).toContain('auth@example.test');

    const profileLookup = statements.find(({ sql: statement }) => statement.includes('select profiles.id'));
    expect(profileLookup?.sql).toContain("app.users.deletion_state = 'active'");
    expect(profileLookup?.values).toContain(userId);
  });

  it('returns false for a non-active account without exposing or recreating a profile', async () => {
    const { sql, statements } = makeSql({ deletionState: 'deleted', profileRows: [] });

    await expect(ensureAppUser(sql, {
      id: userId,
      email: 'trainer@example.test',
      user_metadata: {},
    })).resolves.toBe(false);

    const profileInsert = statements.find(({ sql: statement }) => statement.includes('insert into public.profiles'));
    expect(profileInsert?.sql).toContain("deletion_state = 'active'");
  });

  it('uses the read-only fast-path for an active user without starting a transaction', async () => {
    const { sql, statements, getTransactionCount } = makeSql({
      deletionState: 'active',
      profileRows: [{ id: userId }],
      existingRows: [{ deletion_state: 'active' }],
    });

    await expect(ensureAppUser(sql, {
      id: userId,
      email: 'trainer@example.test',
      user_metadata: {},
    })).resolves.toBe(true);

    expect(getTransactionCount()).toBe(0);
    expect(statements).toHaveLength(1);
    expect(statements[0]?.sql).toContain('select u.deletion_state');
  });

  it('returns false on the fast-path for pending or deleted accounts without starting a transaction', async () => {
    for (const deletion_state of ['pending', 'deleted'] as const) {
      const { sql, getTransactionCount } = makeSql({
        deletionState: deletion_state,
        profileRows: [],
        existingRows: [{ deletion_state }],
      });

      await expect(ensureAppUser(sql, {
        id: userId,
        email: 'trainer@example.test',
        user_metadata: {},
      })).resolves.toBe(false);

      expect(getTransactionCount()).toBe(0);
    }
  });

  it('returns false immediately for an invalid UUID without querying the database', async () => {
    const { sql, statements, getTransactionCount } = makeSql({
      deletionState: 'active',
      profileRows: [],
    });

    await expect(ensureAppUser(sql, {
      id: 'not-a-uuid',
      email: 'trainer@example.test',
      user_metadata: {},
    })).resolves.toBe(false);

    expect(getTransactionCount()).toBe(0);
    expect(statements).toHaveLength(0);
  });
});

describe('getBetterAuthIpAddressConfig & Better Auth IP resolution', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('configures x-forwarded-for exclusively, ipv6Subnet 64, and merges valid BETTER_AUTH_TRUSTED_PROXIES', () => {
    vi.stubEnv('BETTER_AUTH_TRUSTED_PROXIES', '100.64.0.0/10, invalid-cidr, 198.51.100.42, 10.0.0.0/8, 2001:db8::/32');
    const config = getBetterAuthIpAddressConfig();

    expect(config.ipAddressHeaders).toEqual(['x-forwarded-for']);
    expect(config.ipv6Subnet).toBe(64);
    expect(config.trustedProxies).toEqual([
      '127.0.0.1/32',
      '::1/128',
      '10.0.0.0/8',
      '172.16.0.0/12',
      '192.168.0.0/16',
      '100.64.0.0/10',
      '198.51.100.42',
      '2001:db8::/32',
    ]);
  });

  it('resolves distinct client IPs and strips trusted Docker proxy hops from the right', () => {
    const options = { advanced: { ipAddress: getBetterAuthIpAddressConfig() } };

    const clientA = getIP(new Request('https://lunidex.app/api/auth/sign-in/email', {
      headers: { 'x-forwarded-for': '203.0.113.10' },
    }), options);
    const clientB = getIP(new Request('https://lunidex.app/api/auth/sign-in/email', {
      headers: { 'x-forwarded-for': '203.0.113.20' },
    }), options);

    expect(clientA).toBe('203.0.113.10');
    expect(clientB).toBe('203.0.113.20');
    expect(clientA).not.toBe(clientB);

    const behindDockerProxy = getIP(new Request('https://lunidex.app/api/auth/sign-in/email', {
      headers: { 'x-forwarded-for': '203.0.113.10, 172.18.0.5' },
    }), options);
    expect(behindDockerProxy).toBe('203.0.113.10');
  });

  it('prevents left-side X-Forwarded-For spoofing', () => {
    const options = { advanced: { ipAddress: getBetterAuthIpAddressConfig() } };

    const spoofed = getIP(new Request('https://lunidex.app/api/auth/sign-in/email', {
      headers: { 'x-forwarded-for': '8.8.8.8, 198.51.100.2' },
    }), options);

    expect(spoofed).toBe('198.51.100.2');
    expect(spoofed).not.toBe('8.8.8.8');
  });

  it('ignores x-real-ip and cf-connecting-ip when x-forwarded-for is absent', () => {
    const options = { advanced: { ipAddress: getBetterAuthIpAddressConfig() } };

    const resolved = getIP(new Request('https://lunidex.app/api/auth/sign-in/email', {
      headers: {
        'x-real-ip': '203.0.113.10',
        'cf-connecting-ip': '203.0.113.20',
      },
    }), options);

    // Better Auth's getIP falls back to '127.0.0.1' when NODE_ENV=test and returns
    // null in production; in both cases x-real-ip and cf-connecting-ip are ignored.
    expect(resolved).not.toBe('203.0.113.10');
    expect(resolved).not.toBe('203.0.113.20');
    expect(resolved).toBe(process.env.NODE_ENV === 'production' ? null : '127.0.0.1');
  });
});
