'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useLocaleHref } from '@/hooks/useLocaleHref';
import { useTranslation } from '@/lib/i18n';
import {
  normalizeNavigationPath,
  PRIMARY_NAVIGATION,
  resolveActivePrimaryNavigation,
  resolveNavigationDestination,
} from '@/lib/navigation-registry';
import { SecondaryNavigationLinks } from './SecondaryNavigationLinks';
import { NavigationLinkPendingIndicator } from './NavigationLinkPendingIndicator';

const TOOLS_DESTINATION_IDS = new Set([
  'compare',
  'battle',
  'breeding',
  'ev-iv',
  'quiz',
  'deck-builder',
  'pull-rates',
  'booster-value',
  'sealed-market',
  'wishlist',
  'investments',
  'sealed-portfolio',
  'types',
  'moves',
  'abilities',
  'items',
  'blog',
  'guides',
  'anniversary',
]);

export function HeaderDesktopNav() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const pathname = usePathname();
  const localeHref = useLocaleHref();
  const toolsRef = useRef<HTMLDivElement>(null);
  const toolsTriggerRef = useRef<HTMLButtonElement>(null);
  const toolsMenuId = useId();
  const [toolsOpen, setToolsOpen] = useState(false);

  const activePrimary = resolveActivePrimaryNavigation(pathname);
  const activeDestination = resolveNavigationDestination(pathname);
  const normalizedPath = normalizeNavigationPath(pathname);
  const toolsIsActive = Boolean(
    activeDestination
      && (TOOLS_DESTINATION_IDS.has(activeDestination.id)
        || (activeDestination.group === 'play' && !activeDestination.primary)),
  );

  const closeTools = (restoreFocus = false) => {
    setToolsOpen(false);
    if (restoreFocus) {
      toolsTriggerRef.current?.focus();
    }
  };

  useEffect(() => {
    if (!toolsOpen) return;

    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (toolsRef.current && event.target instanceof Node && !toolsRef.current.contains(event.target)) {
        setToolsOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setToolsOpen(false);
      toolsTriggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [toolsOpen]);

  const label = (key: string, fallback: string) => {
    const translated = t(key, { defaultValue: fallback });
    return translated === key ? fallback : translated;
  };

  const desktopItems = PRIMARY_NAVIGATION.filter((item) => item.id !== 'play');

  return (
    <nav className="site-header-nav hidden min-w-0 items-center gap-1 lg:flex" aria-label={label('header.navigation', 'Primary navigation')}>
      <div className="site-header-nav-primary flex min-w-0 items-center gap-0.5">
        {desktopItems.map((item) => {
          if (!item.path || !item.primary) return null;
          const resolvedPath = item.id === 'collection'
            ? (user ? '/tcg/collection' : '/tcg/start')
            : item.path;
          const isExactPage = normalizeNavigationPath(resolvedPath) === normalizedPath;
          const isActive = item.primary === activePrimary && !toolsIsActive;
          const isCurrentLocation = isActive && !isExactPage;
          return (
            <Link
              key={item.id}
              href={localeHref(resolvedPath)}
              prefetch={item.id === 'pokedex' ? false : undefined}
              aria-current={isExactPage ? 'page' : isCurrentLocation ? 'location' : undefined}
              data-active={isActive ? 'true' : undefined}
              className="site-header-nav-link relative"
            >
              <span>{label(item.labelKey, item.fallback)}</span>
              <NavigationLinkPendingIndicator />
            </Link>
          );
        })}
      </div>

      <div ref={toolsRef} className="site-header-more">
        <button
          ref={toolsTriggerRef}
          type="button"
          aria-expanded={toolsOpen}
          aria-controls={toolsMenuId}
          data-active={toolsIsActive ? 'true' : undefined}
          onClick={() => setToolsOpen((open) => !open)}
          className="site-header-more-trigger"
        >
          <span>{label('nav.tools', 'Tools')}</span>
          <ChevronDown aria-hidden="true" className="site-header-tools-chevron h-3.5 w-3.5 transition-transform duration-150" />
        </button>
        {toolsOpen && (
          <div
            id={toolsMenuId}
            className="site-header-more-menu"
            onClick={(event) => {
              if ((event.target as HTMLElement).closest('a, button')) {
                closeTools();
              }
            }}
          >
            <SecondaryNavigationLinks mode="desktop" onNavigate={() => closeTools()} />
          </div>
        )}
      </div>
    </nav>
  );
}
