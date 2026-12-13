import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getPostgresClient: vi.fn(),
  query: vi.fn(),
  sql: { query: vi.fn() },
}));

vi.mock('next/cache', () => ({
  unstable_cache: (callback: unknown) => callback,
}));

vi.mock('@/lib/database/postgres', () => ({
  getPostgresClient: mocks.getPostgresClient,
}));

import { getSitemapEntries } from './sitemap-data';

describe('sealed product sitemap data', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.sql.query = mocks.query;
    mocks.getPostgresClient.mockReturnValue(mocks.sql);
  });

  it('treats a successful empty catalogue as genuinely empty', async () => {
    mocks.query.mockResolvedValue([]);

    await expect(getSitemapEntries('sealed-products')).resolves.toMatchObject({ entries: [], sourceFetchedAt: expect.any(String) });
  });

  it('propagates PostgreSQL failures instead of treating them as an empty catalogue', async () => {
    mocks.query.mockRejectedValue(new Error('PostgreSQL connection unavailable'));

    await expect(getSitemapEntries('sealed-products')).rejects.toThrow('PostgreSQL connection unavailable');
  });

  it('treats an unconfigured PostgreSQL client as unavailable', async () => {
    mocks.getPostgresClient.mockReturnValue(null);

    await expect(getSitemapEntries('sealed-products')).rejects.toThrow(/data service/i);
  });
});
