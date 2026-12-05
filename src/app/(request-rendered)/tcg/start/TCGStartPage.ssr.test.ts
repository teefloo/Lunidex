import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fr from '@/lib/i18n/fr';

const mocks = vi.hoisted(() => ({
  mounted: false,
  auth: {
    enabled: false as boolean,
    loading: false as boolean,
    user: null as { id: string } | null,
  },
  translate: vi.fn(),
}));

vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return {
    default: ({ href, children }: { href: string; children: ReactNode }) => createElement('a', { href }, children),
  };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/fr/tcg/start',
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: [], isLoading: false, isPending: false, isError: false, refetch: vi.fn() }),
}));
vi.mock('lucide-react', () => ({ ArrowRight: () => null, Search: () => null, Sparkles: () => null }));
vi.mock('@/components/layout/Header', () => ({ default: () => null }));
vi.mock('@/components/layout/Breadcrumbs', () => ({ Breadcrumbs: () => null }));
vi.mock('@/components/tcg/TCGImageWithFallback', () => ({ TCGImageWithFallback: () => null }));
vi.mock('@/components/auth/SyncRequiredPanel', () => ({ SyncRequiredPanel: () => null }));
vi.mock('@/components/auth/SyncStatusPanel', () => ({ SyncStatusPanel: () => null }));
vi.mock('@/components/tcg/TCGLanguageSelector', () => ({ TCGLanguageSelector: () => null }));
vi.mock('@/components/tcg/TCGUnsupportedLangBanner', () => ({ TCGDataLangBanner: () => null }));
vi.mock('@/lib/api/tcg', () => ({ fetchCollectionSetCatalog: vi.fn(), getSetById: vi.fn() }));
vi.mock('@/hooks/useMounted', () => ({ useMounted: () => mocks.mounted }));
vi.mock('@/hooks/useLocaleHref', () => ({
  useClientLanguage: () => 'fr',
  useLocaleHref: () => (path: string) => `/fr${path}`,
}));
vi.mock('@/lib/i18n', () => ({ useTranslation: () => ({ t: mocks.translate }) }));
vi.mock('@/store/primedex', () => ({
  usePrimeDexStore: (selector: (state: { tcgBrowseLanguage: string; _hasHydrated: boolean; setTCGBrowseLanguage: () => void }) => unknown) => selector({
    tcgBrowseLanguage: 'fr',
    _hasHydrated: true,
    setTCGBrowseLanguage: vi.fn(),
  }),
}));
vi.mock('@/lib/product-measurement', () => ({
  getProductConsent: () => ({ productMeasurement: 'denied' }),
  getServerProductConsent: () => ({ productMeasurement: 'denied' }),
  subscribeProductConsent: () => () => {},
  setProductTrackingIdentity: vi.fn(),
  trackProductEvent: vi.fn(),
  trackTcgStartOpened: vi.fn(),
}));
vi.mock('@/lib/neon/AuthProvider', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/hooks/useSyncAccessStatus', () => ({ useSyncAccessStatus: () => 'unauthenticated' }));
vi.mock('@/lib/tcg-images', () => ({ getTCGSetImageCandidates: () => [] }));
vi.mock('@/lib/tcg-language', () => ({
  resolveRequestedTCGCardLanguage: () => null,
  suggestTCGCardLanguage: () => 'fr',
}));
vi.mock('@/lib/tcg-set-label', () => ({ buildTCGSetDisplayNames: () => new Map() }));

import { TCGStartPage } from './TCGStartPage';

describe('TCGStartPage server title', () => {
  beforeEach(() => {
    mocks.mounted = false;
    mocks.auth.enabled = false;
    mocks.auth.loading = false;
    mocks.auth.user = null;
    mocks.translate.mockImplementation((key: string) => {
      let value: unknown = fr.translation;
      for (const segment of key.split('.')) {
        if (typeof value !== 'object' || value === null) return key;
        value = (value as Record<string, unknown>)[segment];
      }
      return typeof value === 'string' ? value : key;
    });
  });

  it('renders the French trial heading in the no-cloud server output', () => {
    const markup = renderToStaticMarkup(createElement(TCGStartPage));

    expect(markup).toContain('<h1 id="tcg-start-title"');
    expect(markup).toContain(`${fr.translation.tcg.demo.start_title}</h1>`);
  });

  it('renders the anonymous trial heading in the configured-auth server output', () => {
    mocks.auth.enabled = true;
    mocks.auth.loading = true;
    const markup = renderToStaticMarkup(createElement(TCGStartPage, { initialAuthenticated: false }));

    expect(markup).toContain(`${fr.translation.tcg.demo.start_title}</h1>`);
  });

  it('keeps the server-confirmed account heading while the client session is loading', () => {
    mocks.auth.enabled = true;
    mocks.auth.loading = true;
    const markup = renderToStaticMarkup(createElement(TCGStartPage, { initialAuthenticated: true }));

    expect(markup).toContain(`${fr.translation.tcg.activation.start_title}</h1>`);
  });

  it('keeps the authenticated collection heading in the server output', () => {
    mocks.auth.enabled = true;
    mocks.auth.user = { id: 'collector-1' };
    const markup = renderToStaticMarkup(createElement(TCGStartPage));

    expect(markup).toContain('<h1 id="tcg-start-title"');
    expect(markup).toContain(`${fr.translation.tcg.activation.start_title}</h1>`);
  });
});
