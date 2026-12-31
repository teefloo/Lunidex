'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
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

export function HeaderActions({ placement = 'toolbar', onInteraction, onRequestAuth }: HeaderActionsProps = {}) {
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
