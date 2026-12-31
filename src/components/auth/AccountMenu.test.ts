// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enabled: true,
  loading: false,
  user: null as { id: string; email: string; user_metadata: { name?: string } } | null,
  signOut: vi.fn().mockResolvedValue(undefined),
  theme: 'light' as 'light' | 'dark' | 'system',
  setTheme: vi.fn(),
  toggleSettings: vi.fn(),
}));

vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return {
    default: ({ href, children, ...props }: { href: string; children?: React.ReactNode }) =>
      createElement('a', { ...props, href }, children),
  };
});
vi.mock('next/dynamic', () => ({
  default: () => () => null,
}));
vi.mock('@/lib/auth/AuthProvider', () => ({
  useAuth: () => ({
    enabled: mocks.enabled,
    loading: mocks.loading,
    user: mocks.user,
    signOut: mocks.signOut,
  }),
}));
vi.mock('@/hooks/useLocaleHref', () => ({
  useLocaleHref: () => (path: string) => `/fr${path}`,
  useLanguageSelection: () => 'fr',
}));
vi.mock('@/hooks/useChangeLanguage', () => ({
  useChangeLanguage: () => vi.fn(),
}));
vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
  }),
}));
vi.mock('@/store/primedex', () => ({
  usePrimeDexStore: (selector: (state: {
    theme: 'light' | 'dark' | 'system';
    setTheme: (theme: 'light' | 'dark' | 'system') => void;
    toggleSettings: () => void;
  }) => unknown) => selector({
    theme: mocks.theme,
    setTheme: mocks.setTheme,
    toggleSettings: mocks.toggleSettings,
  }),
}));

import AccountMenu from './AccountMenu';
import { HeaderActions } from '@/components/layout/HeaderActions';

describe('AccountMenu & HeaderActions', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.enabled = true;
    mocks.loading = false;
    mocks.user = null;
    mocks.theme = 'light';
    mocks.signOut.mockClear();
    mocks.setTheme.mockClear();
    mocks.toggleSettings.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('renders a compact dashboard link when auth is disabled', async () => {
    mocks.enabled = false;
    await act(async () => root.render(createElement(AccountMenu)));

    const link = container.querySelector<HTMLAnchorElement>('a[href="/fr/dashboard"]');
    expect(link).not.toBeNull();
  });

  it('renders an anti-CLS skeleton while auth session is loading', async () => {
    mocks.loading = true;
    await act(async () => root.render(createElement(AccountMenu)));

    const skeleton = container.querySelector('.site-header-account-skeleton');
    expect(skeleton).not.toBeNull();
    expect(skeleton?.getAttribute('aria-busy')).toBe('true');
  });

  it('renders primary Sign in CTA when signed out', async () => {
    await act(async () => root.render(createElement(AccountMenu)));

    const cta = container.querySelector<HTMLButtonElement>('.site-header-signin-cta');
    expect(cta).not.toBeNull();
    expect(cta?.textContent).toContain('Sign in');
  });

  it('renders standalone theme toggle in HeaderActions only when signed out', async () => {
    await act(async () => root.render(createElement(HeaderActions)));
    expect(container.querySelector('.site-header-theme-action')).not.toBeNull();

    mocks.user = { id: 'u1', email: 'ash@example.com', user_metadata: { name: 'Ash' } };
    await act(async () => root.render(createElement(HeaderActions)));
    expect(container.querySelector('.site-header-theme-action')).toBeNull();
  });

  it('renders search trigger across all auth states in toolbar and dispatches command palette event', async () => {
    const authStates = [
      { label: 'disabled', enabled: false, loading: false, user: null },
      { label: 'loading', enabled: true, loading: true, user: null },
      { label: 'signed out', enabled: true, loading: false, user: null },
      { label: 'signed in', enabled: true, loading: false, user: { id: 'u1', email: 'ash@example.com', user_metadata: { name: 'Ash' } } },
    ] as const;

    const listener = vi.fn();
    window.addEventListener('primedex:open-command-palette', listener);

    try {
      for (const state of authStates) {
        mocks.enabled = state.enabled;
        mocks.loading = state.loading;
        mocks.user = state.user;
        await act(async () => root.render(createElement(HeaderActions, { placement: 'toolbar' })));

        const searchButton = container.querySelector<HTMLButtonElement>('.site-header-search-action');
        expect(searchButton, state.label).not.toBeNull();
        expect(searchButton?.disabled, state.label).toBe(false);
        expect(searchButton?.getAttribute('aria-label'), state.label).toBe('Search Lunidex');

        await act(async () => searchButton?.click());
      }

      expect(listener).toHaveBeenCalledTimes(authStates.length);
    } finally {
      window.removeEventListener('primedex:open-command-palette', listener);
    }
  });

  it('omits search trigger when HeaderActions is rendered inside the mobile sheet', async () => {
    await act(async () => root.render(createElement(HeaderActions, { placement: 'sheet' })));
    expect(container.querySelector('.site-header-search-action')).toBeNull();
  });

  it('opens Avatar dropdown with account links, settings, theme, language and sign out', async () => {
    mocks.user = { id: 'u1', email: 'ash@example.com', user_metadata: { name: 'Ash' } };
    await act(async () => root.render(createElement(AccountMenu)));

    const trigger = container.querySelector<HTMLButtonElement>('.site-header-account-trigger')!;
    expect(trigger).not.toBeNull();
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    const menuId = trigger.getAttribute('aria-controls')!;

    await act(async () => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    const menu = document.getElementById(menuId)!;
    expect(menu).not.toBeNull();
    expect(menu.querySelector('a[href="/fr/dashboard"]')).not.toBeNull();
    expect(menu.querySelector('a[href="/fr/favorites"]')).not.toBeNull();
    expect(menu.querySelector('a[href="/fr/friends"]')).not.toBeNull();
    expect(menu.querySelector('select[aria-label="settings.language"]')).not.toBeNull();

    const darkButton = [...menu.querySelectorAll<HTMLButtonElement>('.site-header-theme-option')]
      .find((btn) => btn.textContent?.includes('Dark'));
    expect(darkButton).toBeDefined();
    await act(async () => darkButton?.click());
    expect(mocks.setTheme).toHaveBeenCalledWith('dark');

    const settingsButton = [...menu.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')]
      .find((btn) => btn.textContent?.includes('Settings'));
    expect(settingsButton).toBeDefined();
    await act(async () => settingsButton?.click());
    expect(mocks.toggleSettings).toHaveBeenCalledOnce();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await act(async () => trigger.click());
    const signOutButton = [...document.getElementById(menuId)!.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')]
      .find((btn) => btn.textContent?.includes('Sign out'));
    expect(signOutButton).toBeDefined();
    await act(async () => signOutButton?.click());
    expect(mocks.signOut).toHaveBeenCalledOnce();
  });

  it('closes Avatar dropdown on Escape and outside pointerdown', async () => {
    mocks.user = { id: 'u1', email: 'ash@example.com', user_metadata: { name: 'Ash' } };
    await act(async () => root.render(createElement(AccountMenu)));

    const trigger = container.querySelector<HTMLButtonElement>('.site-header-account-trigger')!;
    await act(async () => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);

    await act(async () => trigger.click());
    await act(async () => {
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });
});
