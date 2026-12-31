'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useLocaleHref } from '@/hooks/useLocaleHref';
import { useTranslation } from '@/lib/i18n';
import {
  normalizeNavigationPath,
  PRIMARY_NAVIGATION,
  resolveActivePrimaryNavigation,
} from '@/lib/navigation-registry';
import { NavigationLinkPendingIndicator } from './NavigationLinkPendingIndicator';

export function PrimaryBottomNav() {
  const { user } = useAuth();
  const pathname = usePathname();
  const localeHref = useLocaleHref();
  const { t } = useTranslation();
  const activePrimary = resolveActivePrimaryNavigation(pathname);
  const normalizedPath = normalizeNavigationPath(pathname);
  const navLabel = t('header.navigation', { defaultValue: 'Primary navigation' });

  return (
    <nav className="primary-bottom-nav" aria-label={navLabel}>
      {PRIMARY_NAVIGATION.map((item) => {
        if (!item.path || !item.primary) return null;
        const Icon = item.icon;
        const label = t(item.labelKey, { defaultValue: item.fallback });
        const resolvedPath = item.primary === 'collection'
          ? (user ? '/tcg/collection' : '/tcg/start')
          : item.path;
        const isActive = item.primary === activePrimary;
        const isExactPage = normalizedPath === normalizeNavigationPath(resolvedPath);

        return (
          <Link
            key={item.id}
            href={localeHref(resolvedPath)}
            prefetch={item.id === 'pokedex' ? false : undefined}
            data-active={isActive ? 'true' : undefined}
            aria-current={isExactPage ? 'page' : isActive ? 'location' : undefined}
            className="primary-bottom-nav-link relative"
          >
            <Icon aria-hidden="true" className="h-5 w-5 shrink-0" />
            <span>{label}</span>
            <NavigationLinkPendingIndicator />
          </Link>
        );
      })}
    </nav>
  );
}
