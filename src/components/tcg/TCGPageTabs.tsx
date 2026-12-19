'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, FolderKanban, Wrench } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@/lib/i18n';
import { useLocaleHref } from '@/hooks/useLocaleHref';
import { normalizeNavigationPath, resolveNavigationDestination, NAVIGATION_DESTINATIONS } from '@/lib/navigation-registry';
import { TCGLanguageSelector } from './TCGLanguageSelector';
import { resolveRequestedTCGCardLanguage } from '@/lib/tcg-language';
import { fetchCollectionSetCatalog } from '@/lib/api/tcg';
import { scheduleIdleTask } from '@/lib/idle-scheduler';
import { usePrimeDexStore } from '@/store/primedex';

interface TCGPageTabsProps {
  context: 'catalog' | 'collection';
  initialLabels?: Readonly<Record<string, string>>;
  showLanguageSelector?: boolean;
}

export function TCGPageTabs({ context, initialLabels = {}, showLanguageSelector = true }: TCGPageTabsProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const localizedHref = useLocaleHref();
  const normalizedPathname = normalizeNavigationPath(pathname);
  const toolsRef = useRef<HTMLDetailsElement>(null);
  const requestedTcgLanguage = searchParams.get('tcgLang');
  const browseLanguage = usePrimeDexStore((state) => state.tcgBrowseLanguage);
  const hasHydrated = usePrimeDexStore((state) => state._hasHydrated);
  const tcgLanguage = requestedTcgLanguage !== null
    ? resolveRequestedTCGCardLanguage(requestedTcgLanguage)
    : hasHydrated
      ? browseLanguage
      : null;
  const effectiveLang = tcgLanguage ?? browseLanguage;
  const prefetchCollection = useCallback(() => {
    void queryClient.prefetchQuery({
      queryKey: ['tcg', 'collection-sets', effectiveLang],
      queryFn: ({ signal }) => fetchCollectionSetCatalog(effectiveLang, signal),
      staleTime: 60 * 60 * 1000,
    });
  }, [effectiveLang, queryClient]);
  const destination = resolveNavigationDestination(pathname);
  const isPersonalCollection = context === 'collection';

  useEffect(() => {
    if (!isPersonalCollection || destination?.id === 'collection') return;
    return scheduleIdleTask(prefetchCollection);
  }, [destination?.id, isPersonalCollection, prefetchCollection]);
  const visibleTabs = isPersonalCollection
    ? NAVIGATION_DESTINATIONS.filter((item) => ['collection', 'wishlist', 'sealed-portfolio'].includes(item.id) && item.path !== null)
    : NAVIGATION_DESTINATIONS.filter((item) => (item.id === 'catalog' || item.id === 'sealed-market') && item.path !== null);
  const toolItems = NAVIGATION_DESTINATIONS.filter((item) => item.group === 'catalog' && !['catalog', 'sealed-market'].includes(item.id) && item.path !== null);
  const selectedTool = toolItems.find((item) => item.id === destination?.id);
  const label = (key: string, fallback: string) => {
    const translated = t(key, { defaultValue: initialLabels[key] ?? fallback });
    return translated === key ? (initialLabels[key] ?? fallback) : translated;
  };
  const isCustomBindersView = isPersonalCollection
    && (normalizedPathname === '/tcg/collection' && searchParams.get('view') === 'custom'
      || normalizedPathname.startsWith('/tcg/collection/custom'));
  const buildHref = (path: string, extraParams?: Record<string, string>) => {
    const href = localizedHref(path);
    const params = new URLSearchParams();
    if (tcgLanguage) params.set('tcgLang', tcgLanguage);
    if (extraParams) {
      for (const [k, v] of Object.entries(extraParams)) params.set(k, v);
    }
    const qs = params.toString();
    return qs ? `${href}?${qs}` : href;
  };

  const closeTools = () => {
    if (toolsRef.current) toolsRef.current.open = false;
  };

  useEffect(() => {
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (toolsRef.current?.open && event.target instanceof Node && !toolsRef.current.contains(event.target)) {
        closeTools();
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && toolsRef.current?.open) closeTools();
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  return (
    <nav
      className={cn('tcg-local-navigation', isPersonalCollection && 'tcg-local-navigation--collection')}
      aria-label={label(isPersonalCollection ? 'tcg.collection_title' : 'tcg.page_title', isPersonalCollection ? 'Collection' : 'TCG catalog')}
    >
      <div className="tcg-local-navigation-main">
        <div className="tcg-local-navigation-links">
          {visibleTabs.map((item) => {
            if (!item.path) return null;
            const Icon = item.icon;
            const isActive = item.id === 'collection'
              ? (destination?.id === 'collection' || destination?.id === 'collection-start') && !isCustomBindersView
              : destination?.id === item.id
                || (destination?.id === 'investments' && item.id === 'sealed-portfolio');
            const isExactPage = item.id === 'collection'
              ? normalizedPathname === normalizeNavigationPath(item.path) && !isCustomBindersView
              : normalizedPathname === normalizeNavigationPath(item.path);
            const itemLabel = item.id === 'collection'
              ? label('tcg.collection_cards_nav', 'Cards')
              : label(item.labelKey, item.fallback);
            return (
              <span key={item.id} className="contents">
                <Link
                  href={buildHref(item.path)}
                  aria-current={isExactPage ? 'page' : isActive ? 'location' : undefined}
                  data-active={isActive ? 'true' : undefined}
                  className="tcg-local-navigation-link"
                  onMouseEnter={item.id === 'collection' ? prefetchCollection : undefined}
                  onFocus={item.id === 'collection' ? prefetchCollection : undefined}
                  onTouchStart={item.id === 'collection' ? prefetchCollection : undefined}
                >
                  <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                  <span>{itemLabel}</span>
                </Link>
                {item.id === 'collection' && isPersonalCollection ? (
                  <Link
                    href={buildHref('/tcg/collection', { view: 'custom' })}
                    aria-current={isCustomBindersView ? 'page' : undefined}
                    data-active={isCustomBindersView ? 'true' : undefined}
                    className="tcg-local-navigation-link"
                  >
                    <FolderKanban aria-hidden="true" className="h-4 w-4 shrink-0" />
                    <span>{label('tcg.custom_collections.tab_custom', 'Binders')}</span>
                  </Link>
                ) : null}
              </span>
            );
          })}
        </div>

        {!isPersonalCollection && toolItems.length > 0 ? (
          <>
            {selectedTool?.path ? (
              <Link
                href={buildHref(selectedTool.path)}
                aria-current={normalizedPathname === normalizeNavigationPath(selectedTool.path) ? 'page' : 'location'}
                data-active="true"
                className="tcg-local-navigation-link"
              >
                <selectedTool.icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                <span>{label(selectedTool.labelKey, selectedTool.fallback)}</span>
              </Link>
            ) : null}
          <details ref={toolsRef} className="tcg-local-tools">
            <summary className={cn('tcg-local-navigation-link tcg-local-tools-trigger')}>
              <Wrench aria-hidden="true" className="h-4 w-4 shrink-0" />
              <span>{label('nav.tools', 'TCG tools')}</span>
              <ChevronDown aria-hidden="true" className="tcg-local-tools-chevron h-3.5 w-3.5 shrink-0" />
            </summary>
            <div className="tcg-local-tools-menu" onClick={(event) => {
              if ((event.target as HTMLElement).closest('a')) closeTools();
            }}>
              {toolItems.filter((item) => item.id !== selectedTool?.id).map((item) => {
                if (!item.path) return null;
                const Icon = item.icon;
                const isActive = destination?.id === item.id;
                return (
                  <Link
                    key={item.id}
                    href={buildHref(item.path)}
                    aria-current={isActive
                      ? normalizedPathname === normalizeNavigationPath(item.path) ? 'page' : 'location'
                      : undefined}
                    data-active={isActive ? 'true' : undefined}
                    className="tcg-local-tool-link"
                  >
                    <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                    <span>{label(item.labelKey, item.fallback)}</span>
                  </Link>
                );
              })}
            </div>
          </details>
          </>
        ) : null}
      </div>

      {showLanguageSelector ? (
        <Suspense fallback={<div className="h-11 w-full rounded-sm border border-border/45 bg-card/55 sm:w-36" aria-hidden="true" />}>
          <TCGLanguageSelector className="w-full justify-between sm:w-auto sm:shrink-0" />
        </Suspense>
      ) : null}
    </nav>
  );
}
