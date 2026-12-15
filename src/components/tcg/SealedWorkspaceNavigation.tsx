'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, type MouseEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import { Breadcrumbs, type BreadcrumbItem } from '@/components/layout/Breadcrumbs';
import { useLocaleHref } from '@/hooks/useLocaleHref';
import { useTranslation } from '@/lib/i18n';
import { getNavigationAriaCurrent, normalizeNavigationPath } from '@/lib/navigation-registry';
import { SEALED_SUBVIEWS } from '@/lib/tcg-sealed-navigation';
import { TCGPageTabs } from './TCGPageTabs';

export type SealedWorkspaceView =
  | 'dashboard'
  | 'collection'
  | 'journal'
  | 'sales'
  | 'cashflow'
  | 'analytics'
  | 'catalogue'
  | 'sources'
  | 'market'
  | 'product'
  | 'portfolio-product'
  | 'releases'
  | 'buy-safely'
  | 'investments';

interface SealedWorkspaceNavigationProps {
  view: SealedWorkspaceView;
  currentLabel?: string;
}

function positionMenuPanel(menu: HTMLDetailsElement) {
  const panel = menu.querySelector<HTMLElement>('.sealed-subnav-menu-panel');
  const navigation = menu.closest<HTMLElement>('.sealed-subnav');
  if (!menu.open || !panel || !navigation) return;

  const trigger = menu.getBoundingClientRect();
  const navigationBounds = navigation.getBoundingClientRect();
  const viewportPadding = 8;
  const availableBelow = window.innerHeight - navigationBounds.bottom - viewportPadding;
  const availableAbove = navigationBounds.top - viewportPadding;
  const openAbove = availableBelow < panel.scrollHeight && availableAbove > availableBelow;
  const availableHeight = openAbove ? availableAbove : availableBelow;

  panel.dataset.side = openAbove ? 'top' : 'bottom';
  panel.style.setProperty('--sealed-menu-left', `${trigger.left - navigationBounds.left}px`);
  panel.style.maxHeight = `${Math.max(0, availableHeight - 4)}px`;
}

export function SealedWorkspaceNavigation({ view, currentLabel }: SealedWorkspaceNavigationProps) {
  const { t } = useTranslation();
  const localizedHref = useLocaleHref();
  const pathname = normalizeNavigationPath(usePathname());
  const reportMenuRef = useRef<HTMLDetailsElement>(null);
  const toolsMenuRef = useRef<HTMLDetailsElement>(null);
  const activeView = view === 'portfolio-product' ? 'collection'
    : view === 'product' || view === 'releases' || view === 'buy-safely' ? 'market'
      : view;
  const primaryViews = SEALED_SUBVIEWS
    .filter((item) => item.section === 'main')
    .map((item) => ({ key: item.key, path: item.path, label: t(`tcg.sealed.${item.labelKey}`) }));
  const reportViews = [
    ...SEALED_SUBVIEWS
      .filter((item) => item.section === 'reports')
      .map((item) => ({ key: item.key, path: item.path, label: t(`tcg.sealed.${item.labelKey}`) })),
    {
      key: 'investments' as const,
      path: '/tcg/investments',
      label: t('investments.title', { defaultValue: 'Investments' }),
    },
  ];
  const toolViews = SEALED_SUBVIEWS
    .filter((item) => item.section === 'tools')
    .map((item) => ({ key: item.key, path: item.path, label: t(`tcg.sealed.${item.labelKey}`) }));
  const activeReportItem = reportViews.find((item) => item.key === activeView);
  const activeToolItem = toolViews.find((item) => item.key === activeView);
  const isPublicMarketContext = view === 'market' || view === 'product' || view === 'releases' || view === 'buy-safely';
  const sealedLabel = t('tcg.sealed.title', { defaultValue: 'Sealed portfolio' });
  const marketLabel = t('tcg.sealed.public_market.title', { defaultValue: 'Sealed market' });

  useEffect(() => {
    const updatePositions = () => {
      for (const menu of [reportMenuRef.current, toolsMenuRef.current]) {
        if (menu) positionMenuPanel(menu);
      }
    };
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      for (const menu of [reportMenuRef.current, toolsMenuRef.current]) {
        if (menu?.open && !menu.contains(event.target)) menu.open = false;
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const openedMenu = [reportMenuRef.current, toolsMenuRef.current].find((menu) => menu?.open);
      if (!openedMenu) return;
      event.preventDefault();
      openedMenu.open = false;
      openedMenu.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('resize', updatePositions);
    window.addEventListener('scroll', updatePositions, true);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('resize', updatePositions);
      window.removeEventListener('scroll', updatePositions, true);
    };
  }, []);

  useEffect(() => {
    if (reportMenuRef.current) reportMenuRef.current.open = false;
    if (toolsMenuRef.current) toolsMenuRef.current.open = false;
  }, [pathname]);

  const closeMenus = () => {
    if (reportMenuRef.current) reportMenuRef.current.open = false;
    if (toolsMenuRef.current) toolsMenuRef.current.open = false;
  };

  const handleMenuToggle = (menu: HTMLDetailsElement) => {
    if (!menu.open) return;
    for (const other of [reportMenuRef.current, toolsMenuRef.current]) {
      if (other && other !== menu) other.open = false;
    }
    positionMenuPanel(menu);
  };

  const handleSummaryClick = (event: MouseEvent<HTMLElement>) => {
    const menu = event.currentTarget.parentElement;
    if (!(menu instanceof HTMLDetailsElement)) return;
    event.preventDefault();
    menu.open = !menu.open;
    handleMenuToggle(menu);
  };

  const renderLinks = (items: ReadonlyArray<{ key: string; path: string; label: string }>) => items.map((item) => (
    <Link
      key={item.key}
      href={localizedHref(item.path)}
      data-active={activeView === item.key ? 'true' : undefined}
      aria-current={getNavigationAriaCurrent(activeView === item.key, pathname, item.path)}
      className="sealed-subnav-link"
      onClick={closeMenus}
    >
      {item.label}
    </Link>
  ));

  const breadcrumbItems: BreadcrumbItem[] = [
    { label: t('common.home', { defaultValue: 'Home' }), href: localizedHref('/') },
    { label: t('tcg.nav_catalog', { defaultValue: 'TCG catalog' }), href: localizedHref('/tcg') },
  ];
  if (isPublicMarketContext && view !== 'market') {
    breadcrumbItems.push({ label: marketLabel, href: localizedHref('/tcg/sealed/market') });
    breadcrumbItems.push({
      label: currentLabel ?? t(view === 'product' ? 'tcg.sealed.product' : `tcg.editorial_sealed.${view === 'releases' ? 'releases' : 'safety'}.title`),
    });
  }

  return (
    <>
      <TCGPageTabs context={isPublicMarketContext ? 'catalog' : 'collection'} showLanguageSelector={false} />
      {isPublicMarketContext && view !== 'market' ? (
        <Breadcrumbs items={breadcrumbItems} homeLabel={t('common.home', { defaultValue: 'Home' })} className="!px-0 !pt-0 mb-4" />
      ) : null}
      {!isPublicMarketContext ? <nav className="sealed-subnav" aria-label={sealedLabel}>
        <div className="sealed-subnav-primary">{renderLinks(primaryViews)}</div>
        {activeReportItem ? (
          <Link
            href={localizedHref(activeReportItem.path)}
            data-active="true"
            aria-current={getNavigationAriaCurrent(true, pathname, activeReportItem.path)}
            className="sealed-subnav-link"
            onClick={closeMenus}
          >
            {activeReportItem.label}
          </Link>
        ) : null}
        <details ref={reportMenuRef} className="sealed-subnav-menu" onToggle={(event) => handleMenuToggle(event.currentTarget)}>
          <summary onClick={handleSummaryClick} className={activeReportItem ? 'sealed-subnav-menu-trigger is-active' : 'sealed-subnav-menu-trigger'}>
            {t('tcg.sealed.reports', { defaultValue: 'Reports' })}<ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
          </summary>
          <div className="sealed-subnav-menu-panel">{renderLinks(reportViews.filter((item) => item.key !== activeReportItem?.key))}</div>
        </details>
        {activeToolItem ? (
          <Link
            href={localizedHref(activeToolItem.path)}
            data-active="true"
            aria-current={getNavigationAriaCurrent(true, pathname, activeToolItem.path)}
            className="sealed-subnav-link"
            onClick={closeMenus}
          >
            {activeToolItem.label}
          </Link>
        ) : null}
        <details ref={toolsMenuRef} className="sealed-subnav-menu" onToggle={(event) => handleMenuToggle(event.currentTarget)}>
          <summary onClick={handleSummaryClick} className={activeToolItem ? 'sealed-subnav-menu-trigger is-active' : 'sealed-subnav-menu-trigger'}>
            {t('nav.tools', { defaultValue: 'Tools' })}<ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
          </summary>
          <div className="sealed-subnav-menu-panel">{renderLinks(toolViews.filter((item) => item.key !== activeToolItem?.key))}</div>
        </details>
      </nav> : null}
    </>
  );
}
