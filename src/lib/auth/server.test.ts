import { describe, expect, it } from 'vitest';
import type { PostgresSql, PostgresSqlQuery } from '@/lib/database/postgres';
import { ensureAppUser } from './server';

const userId = '00000000-0000-4000-8000-000000000001';

interface Statement {
  sql: string;
  values: unknown[];
}

function makeSql(options: {
  deletionState: 'active' | 'pending' | 'deleted';
  profileRows: Array<{ id: string }>;
}) {
  const statements: Statement[] = [];
  const tx = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const statement = strings.join('?');
    statements.push({ sql: statement, values });

    if (statement.includes('select deletion_state')) {
      return [{ deletion_state: options.deletionState }];
    }
    if (statement.includes('select profiles.id')) return options.profileRows;
    return [];
  }) as unknown as PostgresSqlQuery;

  const sql = {
    transaction: async (callback: (transactionSql: PostgresSqlQuery) => readonly Promise<unknown[]>[]) =>
      Promise.all(callback(tx)),
  } as unknown as PostgresSql;

  return { sql, statements };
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
});
