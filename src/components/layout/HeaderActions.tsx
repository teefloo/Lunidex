'use client';

import { Monitor, Moon, Search, Sun } from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useMounted } from '@/hooks/useMounted';
import { useTranslation } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { usePrimeDexStore } from '@/store/primedex';
import AccountMenu from '@/components/auth/AccountMenu';

type HeaderActionsPlacement = 'toolbar' | 'sheet';

interface HeaderActionsProps {
  placement?: HeaderActionsPlacement;
  onInteraction?: () => void;
  onRequestAuth?: () => void;
}

export function HeaderActions({ placement = 'toolbar', onInteraction, onRequestAuth }: HeaderActionsProps) {
  const { user } = useAuth();
  const mounted = useMounted();
  const { t } = useTranslation();
  const theme = usePrimeDexStore(s => s.theme);
  const setTheme = usePrimeDexStore(s => s.setTheme);
  const isSheet = placement === 'sheet';

  const label = (key: string, fallback: string) => {
    const translated = t(key, { defaultValue: fallback });
    return translated === key ? fallback : translated;
  };

  const baseActionClass = isSheet ? 'site-header-sheet-action' : 'site-header-action';
  const isMac = mounted && typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
  const searchLabel = label('command_palette.title', 'Search Lunidex');
  const searchTitle = label('command_palette.placeholder', 'Search pages, Pokémon, and tools…');
  const searchShortLabel = label('nav.search', 'Search');

  const nextTheme = theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light';
  const themeStateLabel = !mounted
    ? label('settings.system', 'System')
    : theme === 'light'
      ? label('settings.light', 'Light')
      : theme === 'dark'
        ? label('settings.dark', 'Dark')
        : label('settings.system', 'System');
  const themeToggleLabel = `${label('settings.theme', 'Theme')}: ${themeStateLabel}`;

  const ThemeIcon = !mounted ? Sun : theme === 'dark' ? Moon : theme === 'system' ? Monitor : Sun;
  const showStandaloneThemeToggle = !user;

  return (
    <div className={isSheet ? 'site-header-sheet-actions-grid' : 'site-header-actions-list'}>
      {!isSheet && (
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent('primedex:open-command-palette'))}
          aria-label={searchLabel}
          title={searchTitle}
          className={cn(baseActionClass, 'site-header-search-action')}
        >
          <Search aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span className="site-header-search-label hidden xl:inline">{searchShortLabel}…</span>
          <kbd className="site-header-shortcut hidden xl:inline-flex" suppressHydrationWarning>
            {mounted && !isMac ? 'Ctrl+K' : '⌘K'}
          </kbd>
        </button>
      )}

      {showStandaloneThemeToggle && (
        <button
          type="button"
          onClick={() => setTheme(nextTheme)}
          aria-label={themeToggleLabel}
          title={themeToggleLabel}
          className={cn(baseActionClass, 'site-header-theme-action')}
        >
          <ThemeIcon aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span className={isSheet ? 'site-header-sheet-action-label' : 'sr-only'}>{themeToggleLabel}</span>
        </button>
      )}

      <AccountMenu
        placement={placement}
        className={cn(isSheet && !user && 'site-header-sheet-account')}
        showLabel={isSheet}
        onInteraction={onInteraction}
        onRequestAuth={onRequestAuth}
      />
    </div>
  );
}
