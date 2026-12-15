'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeftRight, Calculator, Egg, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@/lib/i18n';
import { useLocaleHref } from '@/hooks/useLocaleHref';
import { normalizeNavigationPath } from '@/lib/navigation-registry';

const TEAM_WORKSPACE_TABS = [
  { path: '/team', labelKey: 'nav.team', fallback: 'Team Builder', icon: Users },
  { path: '/compare', labelKey: 'nav.compare', fallback: 'Compare Pokémon', icon: ArrowLeftRight },
  { path: '/ev-iv', labelKey: 'nav.ev_iv', fallback: 'EV/IV calculator', icon: Calculator },
  { path: '/breeding', labelKey: 'nav.breeding', fallback: 'Breeding', icon: Egg },
] as const;

interface TeamWorkspaceTabsProps {
  className?: string;
}

export function TeamWorkspaceTabs({ className }: TeamWorkspaceTabsProps) {
  const pathname = usePathname();
  const { t } = useTranslation();
  const localizedHref = useLocaleHref();
  const normalizedPathname = normalizeNavigationPath(pathname);

  return (
    <nav
      className={cn('tcg-local-navigation', className)}
      aria-label={t('nav.team', { defaultValue: 'Team Builder' })}
    >
      <div className="tcg-local-navigation-main">
        <div className="tcg-local-navigation-links">
          {TEAM_WORKSPACE_TABS.map((item) => {
            const Icon = item.icon;
            const normalizedItemPath = normalizeNavigationPath(item.path);
            const isExactPage = normalizedPathname === normalizedItemPath;
            const isActive = isExactPage || normalizedPathname.startsWith(`${normalizedItemPath}/`);

            return (
              <Link
                key={item.path}
                href={localizedHref(item.path)}
                aria-current={isExactPage ? 'page' : isActive ? 'location' : undefined}
                data-active={isActive ? 'true' : undefined}
                className="tcg-local-navigation-link"
              >
                <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                <span>{t(item.labelKey, { defaultValue: item.fallback })}</span>
              </Link>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
