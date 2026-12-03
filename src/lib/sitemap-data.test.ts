import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getNeonClient: vi.fn(),
  query: vi.fn(),
  sql: { query: vi.fn() },
}));

vi.mock('next/cache', () => ({
  unstable_cache: (callback: unknown) => callback,
}));

vi.mock('@/lib/neon/server', () => ({
  getNeonClient: mocks.getNeonClient,
}));

import { getSitemapEntries } from './sitemap-data';

describe('sealed product sitemap data', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.sql.query = mocks.query;
    mocks.getNeonClient.mockReturnValue(mocks.sql);
  });

  it('treats a successful empty catalogue as genuinely empty', async () => {
    mocks.query.mockResolvedValue([]);

    await expect(getSitemapEntries('sealed-products')).resolves.toMatchObject({ entries: [], sourceFetchedAt: expect.any(String) });
  });

  it('propagates Neon failures instead of treating them as an empty catalogue', async () => {
    mocks.query.mockRejectedValue(new Error('Neon project quota exceeded'));

    await expect(getSitemapEntries('sealed-products')).rejects.toThrow('Neon project quota exceeded');
  });

  it('treats an unconfigured Neon client as unavailable', async () => {
    mocks.getNeonClient.mockReturnValue(null);

    await expect(getSitemapEntries('sealed-products')).rejects.toThrow(/data service/i);
  });
});
