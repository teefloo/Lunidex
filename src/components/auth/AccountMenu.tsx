'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  ChevronDown,
  Heart,
  LayoutDashboard,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  Settings,
  Sun,
  UserRound,
  Users,
} from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useLocaleHref } from '@/hooks/useLocaleHref';
import { useTranslation } from '@/lib/i18n';
import { LanguageSelect } from '@/components/layout/LanguageSelect';
import { usePrimeDexStore } from '@/store/primedex';
import { cn } from '@/lib/utils';
import { AuthModalBoundary } from './AuthModalBoundary';

const AuthModal = dynamic(() => import('./AuthModal'), { ssr: false });

type ThemePreference = 'light' | 'dark' | 'system';

interface AccountMenuProps {
  className?: string;
  onInteraction?: () => void;
  onRequestAuth?: () => void;
  placement?: 'toolbar' | 'sheet';
  showLabel?: boolean;
}

export default function AccountMenu({
  className,
  onInteraction,
  onRequestAuth,
  placement = 'toolbar',
  showLabel = false,
}: AccountMenuProps) {
  const { enabled, loading, user, signOut } = useAuth();
  const { t } = useTranslation();
  const localeHref = useLocaleHref();
  const theme = usePrimeDexStore((state) => state.theme);
  const setTheme = usePrimeDexStore((state) => state.setTheme);
  const toggleSettings = usePrimeDexStore((state) => state.toggleSettings);

  const [authOpen, setAuthOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const isSheet = placement === 'sheet';

  useEffect(() => {
    if (!menuOpen || isSheet) return;

    const handleOutsidePointer = (event: PointerEvent) => {
      if (containerRef.current && event.target instanceof Node && !containerRef.current.contains(event.target)) {
        setMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setMenuOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', handleOutsidePointer);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isSheet, menuOpen]);

  const tt = (key: string, fallback: string) => {
    const value = t(key, { defaultValue: fallback });
    return value === key ? fallback : value;
  };

  const dashboardLabel = tt('nav.dashboard', 'Dashboard');
  const favoritesLabel = tt('nav.favorites', 'Favorites');
  const friendsLabel = tt('friends.title', 'Friends');
  const settingsLabel = tt('nav.settings', 'Settings');
  const themeLabel = tt('settings.theme', 'Theme');
  const languageLabel = tt('settings.language', 'Language');
  const signOutLabel = tt('auth.signout_cta', 'Sign out');

  // Keep the dashboard route discoverable even when cloud authentication is
  // not configured.
  if (!enabled) {
    return (
      <Link
        href={localeHref('/dashboard')}
        aria-label={dashboardLabel}
        title={dashboardLabel}
        onClick={onInteraction}
        className={cn(isSheet ? 'site-header-sheet-action' : 'site-header-action', className)}
      >
        <UserRound className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className={cn('site-header-account-label', !showLabel && 'hidden sm:inline')}>
          {dashboardLabel}
        </span>
      </Link>
    );
  }

  if (loading && !user) {
    const checkingLabel = tt('auth.session_checking', 'Checking session…');
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={checkingLabel}
        className={cn('site-header-account-skeleton', isSheet && 'w-full', className)}
      />
    );
  }

  if (!user) {
    const actionLabel = tt('auth.signin_cta', 'Sign in');

    return (
      <>
        <button
          type="button"
          onClick={() => {
            if (onRequestAuth) {
              onRequestAuth();
              return;
            }
            onInteraction?.();
            setAuthOpen(true);
          }}
          title={actionLabel}
          className={cn('site-header-signin-cta', isSheet && 'w-full', className)}
          aria-label={actionLabel}
        >
          <LogIn className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className={cn('site-header-account-label', !showLabel && 'hidden sm:inline')}>
            {actionLabel}
          </span>
        </button>
        {authOpen && (
          <AuthModalBoundary onClose={() => setAuthOpen(false)}>
            <AuthModal open onOpenChange={setAuthOpen} />
          </AuthModalBoundary>
        )}
      </>
    );
  }

  const email = user.email ?? '';
  const displayName =
    (typeof user.user_metadata?.name === 'string' && user.user_metadata.name.trim()) ||
    (typeof user.user_metadata?.display_name === 'string' && user.user_metadata.display_name.trim()) ||
    '';
  const primaryIdentity = displayName || email || dashboardLabel;
  const initial = primaryIdentity.charAt(0).toUpperCase() || '?';
  const accountLabel = tt('nav.account', 'Account');

  const themeOptions: readonly { value: ThemePreference; label: string; Icon: typeof Sun }[] = [
    { value: 'light', label: tt('settings.light', 'Light'), Icon: Sun },
    { value: 'dark', label: tt('settings.dark', 'Dark'), Icon: Moon },
    { value: 'system', label: tt('settings.system', 'System'), Icon: Monitor },
  ];

  const closeAndNotify = () => {
    setMenuOpen(false);
    onInteraction?.();
  };

  const handleOpenSettings = () => {
    toggleSettings();
    closeAndNotify();
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
      closeAndNotify();
    } finally {
      setSigningOut(false);
    }
  };

  const themeSelector = (
    <div className="site-header-account-pref-group">
      <span className="site-header-account-pref-label">{themeLabel}</span>
      <div className="site-header-theme-segmented" role="group" aria-label={themeLabel}>
        {themeOptions.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            aria-pressed={theme === value}
            onClick={() => setTheme(value)}
            className="site-header-theme-option"
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  );

  const languageSelector = (
    <div className="site-header-account-pref-group">
      <span className="site-header-account-pref-label">{languageLabel}</span>
      <LanguageSelect
        className="site-header-account-language"
        onLanguageChange={closeAndNotify}
      />
    </div>
  );

  if (isSheet) {
    return (
      <div className={cn('site-header-sheet-account-panel', className)}>
        <div className="site-header-sheet-account-identity" data-ph-no-capture>
          <span className="site-header-account-avatar" aria-hidden="true">
            {initial}
          </span>
          <div className="min-w-0 flex-1">
            <div className="site-header-account-name">{primaryIdentity}</div>
            {displayName && email && (
              <div className="site-header-account-email">{email}</div>
            )}
          </div>
        </div>

        <div className="site-header-sheet-account-links">
          <Link href={localeHref('/dashboard')} onClick={closeAndNotify} className="site-header-sheet-action">
            <LayoutDashboard className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="site-header-sheet-action-label">{dashboardLabel}</span>
          </Link>
          <Link href={localeHref('/favorites')} onClick={closeAndNotify} className="site-header-sheet-action">
            <Heart className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="site-header-sheet-action-label">{favoritesLabel}</span>
          </Link>
          <Link href={localeHref('/friends')} onClick={closeAndNotify} className="site-header-sheet-action">
            <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="site-header-sheet-action-label">{friendsLabel}</span>
          </Link>
          <button type="button" onClick={handleOpenSettings} className="site-header-sheet-action">
            <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="site-header-sheet-action-label">{settingsLabel}</span>
          </button>
        </div>

        <div className="site-header-account-prefs">
          {themeSelector}
          {languageSelector}
        </div>

        <button
          type="button"
          disabled={signingOut}
          onClick={() => void handleSignOut()}
          className="site-header-sheet-action site-header-account-menu-item--danger"
        >
          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="site-header-sheet-action-label">{signOutLabel}</span>
        </button>
      </div>
    );
  }

  return (
    <div ref={containerRef} className={cn('site-header-account', className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuId}
        aria-label={accountLabel}
        title={primaryIdentity}
        data-ph-no-capture
        onClick={() => setMenuOpen((open) => !open)}
        className="site-header-action site-header-account-trigger"
      >
        <span className="site-header-account-avatar" aria-hidden="true">
          {initial}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn('h-3.5 w-3.5 shrink-0 transition-transform duration-150', menuOpen && 'rotate-180')}
        />
      </button>

      {menuOpen && (
        <div
          id={menuId}
          role="menu"
          aria-label={accountLabel}
          className="site-header-account-menu"
        >
          <div className="site-header-account-menu-header" data-ph-no-capture>
            <div className="site-header-account-name">{primaryIdentity}</div>
            {displayName && email && (
              <div className="site-header-account-email">{email}</div>
            )}
          </div>

          <div className="site-header-account-menu-section">
            <Link
              role="menuitem"
              href={localeHref('/dashboard')}
              onClick={closeAndNotify}
              className="site-header-account-menu-item"
            >
              <LayoutDashboard className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{dashboardLabel}</span>
            </Link>
            <Link
              role="menuitem"
              href={localeHref('/favorites')}
              onClick={closeAndNotify}
              className="site-header-account-menu-item"
            >
              <Heart className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{favoritesLabel}</span>
            </Link>
            <Link
              role="menuitem"
              href={localeHref('/friends')}
              onClick={closeAndNotify}
              className="site-header-account-menu-item"
            >
              <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{friendsLabel}</span>
            </Link>
            <button
              type="button"
              role="menuitem"
              onClick={handleOpenSettings}
              className="site-header-account-menu-item"
            >
              <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{settingsLabel}</span>
            </button>
          </div>

          <div className="site-header-account-menu-section">
            <div className="site-header-account-prefs">
              {themeSelector}
              {languageSelector}
            </div>
          </div>

          <div className="site-header-account-menu-section">
            <button
              type="button"
              role="menuitem"
              disabled={signingOut}
              onClick={() => void handleSignOut()}
              className="site-header-account-menu-item site-header-account-menu-item--danger"
            >
              <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{signOutLabel}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
