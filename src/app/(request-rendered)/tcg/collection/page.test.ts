import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCollectionSetCatalogCached: vi.fn(),
  getServerLanguage: vi.fn(),
  getServerT: vi.fn(),
  cookies: vi.fn(),
  resolveRequestedTCGCardLanguage: vi.fn(),
  buildBreadcrumbJsonLd: vi.fn(),
  serializeJsonLd: vi.fn(),
}));

vi.mock('next/headers', () => ({ cookies: mocks.cookies }));
vi.mock('@/lib/api/server-cache', () => ({ getCollectionSetCatalogCached: mocks.getCollectionSetCatalogCached }));
vi.mock('@/lib/server-i18n', () => ({
  getServerLanguage: mocks.getServerLanguage,
  getServerT: mocks.getServerT,
}));
vi.mock('@/lib/seo', () => ({ buildBreadcrumbJsonLd: mocks.buildBreadcrumbJsonLd }));
vi.mock('@/lib/json-ld', () => ({ serializeJsonLd: mocks.serializeJsonLd }));
vi.mock('@/lib/tcg-language', () => ({
  resolveRequestedTCGCardLanguage: mocks.resolveRequestedTCGCardLanguage,
  TCG_BROWSE_LANGUAGE_COOKIE: 'primedex-tcg-lang',
}));
vi.mock('./TCGCollectionPage', () => ({ TCGCollectionPage: () => null }));

import CollectionPage from './page';

describe('TCG collection route catalog loading', () => {
  beforeEach(() => {
    mocks.getCollectionSetCatalogCached.mockReset().mockResolvedValue([{ id: 'base1' }]);
    mocks.getServerLanguage.mockReset().mockResolvedValue('en');
    mocks.getServerT.mockReset().mockResolvedValue((key: string) => key);
    mocks.cookies.mockReset().mockResolvedValue({ get: () => undefined });
    mocks.resolveRequestedTCGCardLanguage.mockReset().mockImplementation((language: string | undefined) => (
      language === 'en' ? 'en' : null
    ));
    mocks.buildBreadcrumbJsonLd.mockReset().mockReturnValue([]);
    mocks.serializeJsonLd.mockReset().mockReturnValue('[]');
  });

  it('skips the set catalog request for the custom collections view', async () => {
    const page = await CollectionPage({ searchParams: Promise.resolve({ view: 'custom' }) });

    expect(mocks.getCollectionSetCatalogCached).not.toHaveBeenCalled();
    const pageElement = page.props.children[1];
    expect(pageElement.props.initialCatalog).toEqual([]);
    expect(pageElement.props.initialCatalogLanguage).toBe('en');
  });

  it('loads the initial set catalog for the series view', async () => {
    await CollectionPage({ searchParams: Promise.resolve({ view: 'series' }) });

    expect(mocks.getCollectionSetCatalogCached).toHaveBeenCalledExactlyOnceWith('en');
  });
});
