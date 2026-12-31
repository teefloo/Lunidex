'use client';

import Link from 'next/link';
import { useId, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import { Download } from 'lucide-react';
import { useLocaleHref } from '@/hooks/useLocaleHref';
import { useTranslation } from '@/lib/i18n';
import { LanguageSelect } from '@/components/layout/LanguageSelect';
import {
  NAVIGATION_DESTINATIONS,
  getNavigationAriaCurrent,
  resolveNavigationDestination,
  type NavigationDestination,
} from '@/lib/navigation-registry';
import {
  detectInstallPromptMode,
  isStandaloneDisplayMode,
  PWA_INSTALL_OPEN_EVENT,
} from '@/lib/pwa-install-trigger';

interface ToolsGroupDefinition {
  id: 'play' | 'catalog' | 'resources';
  labelKey: string;
  fallback: string;
  destinationIds: readonly string[];
}

const TOOLS_GROUPS: readonly ToolsGroupDefinition[] = [
  {
    id: 'play',
    labelKey: 'nav.play',
    fallback: 'Pokémon tools',
    destinationIds: ['play', 'compare', 'battle', 'breeding', 'ev-iv', 'quiz'],
  },
  {
    id: 'catalog',
    labelKey: 'tcg.nav_catalog',
    fallback: 'TCG tools',
    destinationIds: ['deck-builder', 'pull-rates', 'booster-value', 'sealed-market', 'wishlist', 'investments', 'sealed-portfolio'],
  },
  {
    id: 'resources',
    labelKey: 'nav.resources',
    fallback: 'References & Guides',
    destinationIds: ['types', 'moves', 'abilities', 'items', 'blog', 'guides', 'anniversary'],
  },
];

const DESTINATIONS_BY_ID = new Map<string, NavigationDestination>(
  NAVIGATION_DESTINATIONS.map((destination) => [destination.id, destination]),
);

function subscribeToInstallAvailability(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const displayMode = window.matchMedia?.('(display-mode: standalone)');
  window.addEventListener('pageshow', onChange);
  window.addEventListener('appinstalled', onChange);
  displayMode?.addEventListener('change', onChange);

  return () => {
    window.removeEventListener('pageshow', onChange);
    window.removeEventListener('appinstalled', onChange);
    displayMode?.removeEventListener('change', onChange);
  };
}

function canOfferIosInstall(): boolean {
  return typeof navigator !== 'undefined'
    && detectInstallPromptMode(navigator, isStandaloneDisplayMode()) !== null;
}

interface SecondaryNavigationLinksProps {
  onNavigate?: () => void;
  mode?: 'desktop' | 'mobile';
  showLanguage?: boolean;
}

export function SecondaryNavigationLinks({
  onNavigate,
  mode = 'desktop',
  showLanguage = true,
}: SecondaryNavigationLinksProps) {
  const pathname = usePathname();
  const languageHeadingId = useId();
  const localeHref = useLocaleHref();
  const { t } = useTranslation();
  const shouldShowIosInstall = useSyncExternalStore(
    subscribeToInstallAvailability,
    canOfferIosInstall,
    () => false,
  );
  const activeDestination = resolveNavigationDestination(pathname);
  const label = (key: string, fallback: string) => {
    const translated = t(key, { defaultValue: fallback });
    return translated === key ? fallback : translated;
  };

  return (
    <div className="secondary-navigation-groups">
      {(showLanguage || shouldShowIosInstall) && (
        <div className="secondary-navigation-utility">
          {showLanguage && (
            <section className="secondary-navigation-language" aria-labelledby={languageHeadingId}>
              <h2 id={languageHeadingId} className="secondary-navigation-heading">
                {label('settings.language', 'Language')}
              </h2>
              <LanguageSelect
                className="secondary-navigation-language-field"
                onLanguageChange={onNavigate}
              />
            </section>
          )}
          {shouldShowIosInstall && (
            <button
              type="button"
              onClick={() => {
                window.dispatchEvent(new Event(PWA_INSTALL_OPEN_EVENT));
                onNavigate?.();
              }}
              className="secondary-navigation-link secondary-navigation-install"
            >
              <Download aria-hidden="true" className="h-4 w-4 shrink-0" />
              <span>{label('pwa.install_title', 'Install Lunidex')}</span>
            </button>
          )}
        </div>
      )}
      {TOOLS_GROUPS.map((group) => {
        const entries = group.destinationIds
          .filter((id) => !(mode === 'mobile' && id === 'play'))
          .map((id) => DESTINATIONS_BY_ID.get(id))
          .filter((item): item is NavigationDestination => Boolean(item && item.path));
        if (entries.length === 0) return null;
        const headingId = `secondary-navigation-${group.id}`;

        return (
          <section key={group.id} className="secondary-navigation-group" aria-labelledby={headingId}>
            <h2 id={headingId} className="secondary-navigation-heading">
              {label(group.labelKey, group.fallback)}
            </h2>
            <div className="secondary-navigation-links">
              {entries.map((item) => {
                if (!item.path) return null;
                const Icon = item.icon;
                const itemLabel = label(item.labelKey, item.fallback);
                const isActive = activeDestination?.id === item.id;

                return (
                  <Link
                    key={item.id}
                    href={localeHref(item.path)}
                    prefetch={false}
                    onNavigate={onNavigate}
                    data-active={isActive ? 'true' : undefined}
                    aria-current={getNavigationAriaCurrent(isActive, pathname, item.path)}
                    className="secondary-navigation-link"
                  >
                    <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                    <span>{itemLabel}</span>
                  </Link>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
