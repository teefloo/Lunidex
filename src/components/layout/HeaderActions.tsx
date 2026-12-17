'use client';

import { Monitor, Moon, Search, Sun } from 'lucide-react';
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

export function HeaderActions({ placement = 'toolbar', onInteraction, onRequestAuth }: HeaderActionsProps = {}) {
  const mounted = useMounted();
  const { t } = useTranslation();
  const theme = usePrimeDexStore(s => s.theme);
  const setTheme = usePrimeDexStore(s => s.setTheme);
  const isSheet = placement === 'sheet';

  const isMac = mounted && typeof navigator !== 'undefined' && navigator.platform.startsWith('Mac');

  const label = (key: string, fallback: string) => {
    const translated = t(key, { defaultValue: fallback });
    return translated === key ? fallback : translated;
  };

  const searchLabel = label('command_palette.title', 'Search');
  const searchPlaceholder = label('search.placeholder', 'Search Pokémon (name or id)…').replace(/\.\.\./g, '…');
  const baseActionClass = isSheet ? 'site-header-sheet-action' : 'site-header-action';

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

  return (
    <div className={isSheet ? 'site-header-sheet-actions-grid' : 'site-header-actions-list'}>
      {!isSheet ? (
        <button
          type="button"
          disabled={!mounted}
          onClick={() => window.dispatchEvent(new CustomEvent('primedex:open-command-palette'))}
          aria-label={searchLabel}
          title={searchPlaceholder}
          className={cn(baseActionClass, 'site-header-search-action')}
        >
          <Search aria-hidden="true" className="h-4 w-4" />
          <span className="sr-only">{searchLabel}</span>
          <kbd className="site-header-shortcut hidden rounded-sm px-1.5 py-0.5 font-mono text-[10px] font-bold 2xl:inline-flex">
            {isMac ? '⌘K' : 'Ctrl+K'}
          </kbd>
        </button>
      ) : null}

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

      <AccountMenu
        className={cn(isSheet && 'site-header-sheet-action site-header-sheet-account')}
        showLabel={isSheet}
        onInteraction={onInteraction}
        onRequestAuth={onRequestAuth}
      />
    </div>
  );
}
