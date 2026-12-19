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
  NAVIGATION_GROUPS,
  PRIMARY_NAVIGATION,
  getNavigationAriaCurrent,
  resolveNavigationDestination,
  type NavigationGroup,
} from '@/lib/navigation-registry';
import { usePrimeDexStore } from '@/store/primedex';
import {
  detectInstallPromptMode,
  isStandaloneDisplayMode,
  PWA_INSTALL_OPEN_EVENT,
} from '@/lib/pwa-install-trigger';

const SECONDARY_GROUP_ORDER: readonly NavigationGroup[] = [
  'collection',
  'catalog',
  'pokedex',
  'play',
  'space',
  'resources',
];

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
}

export function SecondaryNavigationLinks({ onNavigate }: SecondaryNavigationLinksProps) {
  const pathname = usePathname();
  const languageHeadingId = useId();
  const localeHref = useLocaleHref();
  const { t } = useTranslation();
  const toggleSettings = usePrimeDexStore((state) => state.toggleSettings);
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
      <div className="secondary-navigation-utility">
        <section className="secondary-navigation-language" aria-labelledby={languageHeadingId}>
          <h2 id={languageHeadingId} className="secondary-navigation-heading">
            {label('settings.language', 'Language')}
          </h2>
          <LanguageSelect
            className="secondary-navigation-language-field"
            onLanguageChange={onNavigate}
          />
        </section>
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
      {SECONDARY_GROUP_ORDER.map((group) => {
        const rootDestination = PRIMARY_NAVIGATION.find((item) => item.group === group);
        const entries = NAVIGATION_DESTINATIONS.filter((item) => item.group === group && !item.primary && !item.paletteOnly);
        if (!rootDestination && entries.length === 0) return null;
        const headingId = `secondary-navigation-${group}`;

        return (
          <section key={group} className="secondary-navigation-group" aria-labelledby={headingId}>
            <h2 id={headingId} className="secondary-navigation-heading">
              {rootDestination?.path ? (
                <Link
                  href={localeHref(rootDestination.path)}
                  prefetch={false}
                  onNavigate={onNavigate}
                  data-active={activeDestination?.primary === rootDestination.primary ? 'true' : undefined}
                  aria-current={activeDestination?.primary === rootDestination.primary ? 'location' : undefined}
                  className="secondary-navigation-heading-link"
                >
                  {label(rootDestination.labelKey, rootDestination.fallback)}
                </Link>
              ) : label(NAVIGATION_GROUPS[group].labelKey, NAVIGATION_GROUPS[group].fallback)}
            </h2>
            <div className="secondary-navigation-links">
              {entries.map((item) => {
                const Icon = item.icon;
                const itemLabel = label(item.labelKey, item.fallback);
                const isActive = activeDestination?.id === item.id;

                if (item.action === 'settings') {
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        toggleSettings();
                        onNavigate?.();
                      }}
                      className="secondary-navigation-link"
                    >
                      <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                      <span>{itemLabel}</span>
                    </button>
                  );
                }
                if (!item.path) return null;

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
