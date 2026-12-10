// @vitest-environment jsdom

import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supportedLanguages } from '@/lib/languages';
import en from '@/lib/i18n/en';
import fr from '@/lib/i18n/fr';
import es from '@/lib/i18n/es';
import de from '@/lib/i18n/de';
import italian from '@/lib/i18n/it';
import ja from '@/lib/i18n/ja';
import ko from '@/lib/i18n/ko';
import zh from '@/lib/i18n/zh';

const mocks = vi.hoisted(() => ({
  auth: {
    enabled: false as boolean,
    loading: false as boolean,
    user: null as { id: string } | null,
    sessionStatus: 'resolved' as 'checking' | 'resolved' | 'unavailable',
    retrySession: vi.fn(),
  },
  syncStatus: 'checking' as 'checking' | 'loading' | 'ready' | 'unauthenticated' | 'unavailable',
  search: '',
  store: {
    tcgBrowseLanguage: 'fr',
    _hasHydrated: true,
    tcgLegacyOwnedCards: [] as number[],
  },
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: [], isPending: false, isError: false, refetch: vi.fn() }),
}));
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return {
    default: ({ href, children }: { href: string; children: ReactNode }) => createElement('a', { href }, children),
  };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/fr/tcg/collection',
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock('@/hooks/useLocaleHref', () => ({ useLocaleHref: () => (path: string) => `/fr${path}` }));
vi.mock('@/hooks/useMounted', () => ({ useMounted: () => true }));
vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({
    t: (key: string) => ({
      'tcg.collection_title': 'Ma Collection',
      'tcg.collection_subtitle': 'Votre collection de cartes.',
      'tcg.collection_guest_title': 'Collection en mode invité',
      'tcg.collection_guest_description': 'La connexion et la synchronisation ne sont pas configurées.',
      'tcg.collection_guest_cta': 'Ouvrir la checklist',
      'tcg.demo.try_checklist': 'Essayer la checklist',
      'auth.session_unavailable_title': 'Vérification de la session indisponible',
      'auth.session_unavailable': 'La connexion n’a pas pu être confirmée. Réessayez.',
      'auth.session_checking': 'Vérification de la session…',
      'auth.signin_title': 'Connectez-vous pour continuer',
      'auth.signin_subtitle': 'Connectez-vous pour enregistrer et synchroniser.',
      'auth.signin_cta': 'Se connecter',
      'auth.sync_title': 'Synchronisation de la collection',
      'auth.sync_unavailable': 'Vos données enregistrées sont temporairement indisponibles.',
      'auth.sync_taking_longer': 'La synchronisation prend plus de temps.',
      'auth.sync_checking': 'Synchronisation en cours.',
      'auth.sync_retry': 'Réessayer la synchronisation',
      'common.retry': 'Réessayer',
      'tcg.collection_loading': 'Chargement de la collection',
    } as Record<string, string>)[key] ?? key,
  }),
}));
vi.mock('@/lib/neon/AuthProvider', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/store/primedex', () => ({
  usePrimeDexStore: (selector: (state: typeof mocks.store) => unknown) => selector(mocks.store),
}));
vi.mock('@/hooks/useSyncAccessStatus', () => ({ useSyncAccessStatus: () => mocks.syncStatus }));
vi.mock('@/lib/api/tcg', () => ({ fetchCollectionSetCatalog: vi.fn() }));
vi.mock('@/lib/tcg-collection-overview', () => ({ buildTCGCollectionOverviewEntries: () => [] }));
vi.mock('@/components/layout/Header', () => ({ default: () => null }));
vi.mock('@/components/tcg/TCGPageTabs', () => ({ TCGPageTabs: () => null }));
vi.mock('@/components/tcg/TCGCollectionOverview', () => ({ TCGCollectionOverview: () => null }));
vi.mock('@/components/tcg/TCGCustomCollectionOverview', () => ({ TCGCustomCollectionOverview: () => null }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/components/auth/AuthModalBoundary', () => ({ AuthModalBoundary: () => null }));

import { TCGCollectionPage } from './TCGCollectionPage';

const bundles = { en, fr, es, de, it: italian, ja, ko, zh };

describe('TCGCollectionPage access states', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.auth.enabled = false;
    mocks.auth.loading = false;
    mocks.auth.user = null;
    mocks.auth.sessionStatus = 'resolved';
    mocks.auth.retrySession.mockClear();
    mocks.syncStatus = 'checking';
    mocks.search = '';
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function renderPage() {
    await act(async () => root.render(createElement(TCGCollectionPage)));
  }

  it('explains disabled account support and links to the localized checklist without retry UI', async () => {
    await renderPage();

    const localState = container.querySelector('[data-testid="tcg-collection-local-mode"]');
    expect(localState?.textContent).toContain('Collection en mode invité');
    expect(localState?.textContent).toContain('La connexion et la synchronisation ne sont pas configurées.');
    expect(localState?.querySelector('a')?.getAttribute('href')).toBe('/fr/tcg/start?tcgLang=fr');
    expect(container.querySelector('button')).toBeNull();
    expect(container.textContent).not.toContain('Réessayer');
  });

  it('keeps the existing retry for an enabled auth session that cannot be checked', async () => {
    mocks.auth.enabled = true;
    mocks.auth.sessionStatus = 'unavailable';
    await renderPage();

    expect(container.querySelector('[data-testid="tcg-collection-local-mode"]')).toBeNull();
    expect(container.textContent).toContain('Vérification de la session indisponible');
    const retry = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Réessayer');
    expect(retry).toBeInstanceOf(HTMLButtonElement);
    await act(async () => retry?.click());
    expect(mocks.auth.retrySession).toHaveBeenCalledOnce();
  });

  it('keeps the authenticated sync-unavailable panel and its retry action', async () => {
    mocks.auth.enabled = true;
    mocks.auth.user = { id: 'collector-1' };
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'unavailable';
    await renderPage();

    expect(container.querySelector('[data-testid="tcg-collection-local-mode"]')).toBeNull();
    expect(container.textContent).toContain('Vos données enregistrées sont temporairement indisponibles.');
    const retry = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Réessayer la synchronisation');
    expect(retry).toBeInstanceOf(HTMLButtonElement);
    await act(async () => retry?.click());
    expect(mocks.auth.retrySession).toHaveBeenCalledOnce();
  });

  it.each(supportedLanguages)('provides guest-state copy in the %s locale', (locale) => {
    const copy = bundles[locale].translation.tcg;
    expect(copy.collection_guest_title.trim()).not.toBe('');
    expect(copy.collection_guest_description.trim()).not.toBe('');
    expect(copy.collection_guest_cta.trim()).not.toBe('');
  });
});
