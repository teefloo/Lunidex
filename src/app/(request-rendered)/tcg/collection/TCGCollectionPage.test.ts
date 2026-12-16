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
  routerReplace: vi.fn(),
  catalogQueryEnabled: [] as boolean[],
  store: {
    tcgBrowseLanguage: 'fr',
    _hasHydrated: true,
    tcgLegacyOwnedCards: [] as number[],
  },
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { enabled?: boolean }) => {
    mocks.catalogQueryEnabled.push(options.enabled ?? true);
    return { data: [], isPending: false, isError: false, refetch: vi.fn() };
  },
}));
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return {
    default: ({ href, children }: { href: string; children: ReactNode }) => createElement('a', { href }, children),
  };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/fr/tcg/collection',
  useRouter: () => ({ replace: mocks.routerReplace }),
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
      'tcg.custom_collections.title': 'Custom collections',
      'tcg.custom_collections.description': 'Create binders for cards you want to organize.',
      'tcg.custom_collections.create': 'Create collection',
      'tcg.custom_collections.tab_series': 'By set',
      'tcg.custom_collections.tab_custom': 'Custom',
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
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/store/primedex', () => ({
  usePrimeDexStore: (selector: (state: typeof mocks.store) => unknown) => selector(mocks.store),
}));
vi.mock('@/hooks/useSyncAccessStatus', () => ({ useSyncAccessStatus: () => mocks.syncStatus }));
vi.mock('@/lib/api/tcg', () => ({ fetchCollectionSetCatalog: vi.fn() }));
vi.mock('@/lib/tcg-collection-overview', () => ({ buildTCGCollectionOverviewEntries: () => [] }));
vi.mock('@/components/layout/Header', () => ({ default: () => null }));
vi.mock('@/components/tcg/TCGPageTabs', () => ({ TCGPageTabs: () => null }));
vi.mock('@/components/tcg/TCGCollectionOverview', () => ({ TCGCollectionOverview: () => null }));
vi.mock('@/components/tcg/TCGCustomCollectionOverview', async () => {
  const { createElement } = await import('react');
  return {
    TCGCustomCollectionOverview: () => createElement('div', { 'data-testid': 'private-custom-collection-overview' }, 'Existing private binder'),
  };
});
vi.mock('@/components/tcg/TCGCustomCollectionFormDialog', async () => {
  const { createElement, useState } = await import('react');
  return {
    TCGCustomCollectionFormDialog: ({ open }: { open: boolean }) => {
      const [draftName, setDraftName] = useState('');
      if (!open) return null;
      return createElement('section', { role: 'dialog', 'data-testid': 'guest-binder-form' }, createElement('input', {
        'aria-label': 'Draft binder name',
        value: draftName,
        onChange: (event) => setDraftName(event.target.value),
      }));
    },
  };
});
vi.mock('next/dynamic', async () => {
  const { createElement, lazy, Suspense } = await import('react');
  return {
    default: (loader: () => Promise<React.ComponentType<Record<string, unknown>> | { default: React.ComponentType<Record<string, unknown>> }>) => {
      const LazyComponent = lazy(async () => {
        const mod = await loader();
        return typeof mod === 'function' ? { default: mod } : mod;
      });
      return function DynamicMock(props: Record<string, unknown>) {
        return createElement(Suspense, { fallback: null }, createElement(LazyComponent, props));
      };
    },
  };
});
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
    mocks.routerReplace.mockClear();
    mocks.catalogQueryEnabled.length = 0;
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

  it('reenables the set query when returning from custom collections to the series view', async () => {
    await renderPage();
    expect(mocks.catalogQueryEnabled.at(-1)).toBe(true);

    const customTab = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Custom');
    await act(async () => customTab?.click());
    mocks.search = 'view=custom';
    await renderPage();
    expect(mocks.catalogQueryEnabled.at(-1)).toBe(false);

    mocks.search = '';
    await renderPage();
    expect(mocks.catalogQueryEnabled.at(-1)).toBe(true);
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

  it('lets a signed-out visitor open a blank binder draft without showing private collections, then preserves it through sign-in', async () => {
    mocks.auth.enabled = true;
    mocks.auth.sessionStatus = 'resolved';
    mocks.syncStatus = 'unauthenticated';
    await renderPage();
    const customTab = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Custom');
    expect(customTab).toBeInstanceOf(HTMLButtonElement);
    await act(async () => customTab?.click());
    expect(mocks.routerReplace).toHaveBeenCalledWith('/fr/tcg/collection?view=custom', { scroll: false });

    mocks.search = 'view=custom';
    await renderPage();

    const guestEntry = container.querySelector('[data-testid="tcg-custom-collection-guest-entry"]');
    expect(guestEntry?.textContent).toContain('Custom collections');
    expect(guestEntry?.textContent).toContain('Create collection');
    expect(container.querySelector('[data-testid="private-custom-collection-overview"]')).toBeNull();
    expect(container.textContent).not.toContain('Existing private binder');

    const createButton = Array.from(guestEntry!.querySelectorAll('button')).find((button) => button.textContent === 'Create collection');
    expect(createButton).toBeInstanceOf(HTMLButtonElement);
    await act(async () => createButton?.click());

    const draftInput = container.querySelector<HTMLInputElement>('[data-testid="guest-binder-form"] input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(draftInput, 'Trade binder');
      draftInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(draftInput.value).toBe('Trade binder');

    mocks.auth.user = { id: 'collector-1' };
    mocks.syncStatus = 'ready';
    await renderPage();

    expect(container.querySelector('[data-testid="private-custom-collection-overview"]')).not.toBeNull();
    expect(container.querySelector<HTMLInputElement>('[data-testid="guest-binder-form"] input')?.value).toBe('Trade binder');
  });

  it.each(supportedLanguages)('provides guest-state copy in the %s locale', (locale) => {
    const copy = bundles[locale].translation.tcg;
    expect(copy.collection_guest_title.trim()).not.toBe('');
    expect(copy.collection_guest_description.trim()).not.toBe('');
    expect(copy.collection_guest_cta.trim()).not.toBe('');
  });
});
