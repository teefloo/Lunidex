// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  pathname: '/fr/team',
  pending: false,
  user: null as { id: string; email: string; user_metadata: { name?: string } } | null,
}));

vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return {
    default: ({ href, children, prefetch, ...props }: {
      href: string;
      children?: React.ReactNode;
      prefetch?: boolean;
    }) => createElement('a', {
      ...props,
      href,
      'data-prefetch-disabled': prefetch === false ? 'true' : undefined,
    }, children),
    useLinkStatus: () => ({ pending: mocks.pending }),
  };
});
vi.mock('@/lib/auth/AuthProvider', () => ({
  useAuth: () => ({ user: mocks.user }),
}));
vi.mock('@/hooks/useLocaleHref', () => ({ useLocaleHref: () => (path: string) => `/fr${path}` }));
vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }),
}));
vi.mock('./SecondaryNavigationLinks', () => ({
  SecondaryNavigationLinks: () => createElement('div', { 'data-testid': 'tools-panel' }),
}));

import { HeaderDesktopNav } from './HeaderDesktopNav';
import { PrimaryBottomNav } from './PrimaryBottomNav';

describe('primary navigation', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.pathname = '/fr/team';
    mocks.pending = false;
    mocks.user = null;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('renders desktop nav with 3 links + Tools trigger and adapts Collection href for guest vs signed-in user', async () => {
    await act(async () => root.render(createElement(HeaderDesktopNav)));

    let links = [...container.querySelectorAll<HTMLAnchorElement>('a[href]')];
    expect(links).toHaveLength(3);
    expect(links.some((link) => link.getAttribute('href') === '/fr/tcg/start')).toBe(true);
    expect(links.some((link) => link.getAttribute('href') === '/fr/tcg')).toBe(true);
    expect(links.some((link) => link.getAttribute('href') === '/fr/pokedex')).toBe(true);
    expect(links.find((link) => link.getAttribute('href') === '/fr/pokedex')?.dataset.prefetchDisabled).toBe('true');
    expect(links.filter((link) => link.getAttribute('href') !== '/fr/pokedex' && link.dataset.prefetchDisabled === 'true')).toHaveLength(0);

    const toolsButton = container.querySelector<HTMLButtonElement>('button[aria-controls]');
    expect(toolsButton).not.toBeNull();
    expect(toolsButton?.textContent?.trim()).toBe('Tools');
    expect(toolsButton?.getAttribute('aria-expanded')).toBe('false');
    const menuId = toolsButton?.getAttribute('aria-controls');
    expect(menuId).toBeTruthy();

    await act(async () => toolsButton?.click());
    expect(toolsButton?.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(menuId!)).not.toBeNull();

    mocks.user = { id: 'u1', email: 'ash@example.com', user_metadata: { name: 'Ash' } };
    await act(async () => root.render(createElement(HeaderDesktopNav)));

    links = [...container.querySelectorAll<HTMLAnchorElement>('a[href]')];
    expect(links.some((link) => link.getAttribute('href') === '/fr/tcg/collection')).toBe(true);
    expect(links.some((link) => link.getAttribute('href') === '/fr/tcg/start')).toBe(false);
  });

  it('closes desktop Tools menu on Escape and outside pointerdown', async () => {
    await act(async () => root.render(createElement(HeaderDesktopNav)));

    const toolsButton = container.querySelector<HTMLButtonElement>('button[aria-controls]')!;
    await act(async () => toolsButton.click());
    expect(toolsButton.getAttribute('aria-expanded')).toBe('true');

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(toolsButton.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toolsButton);

    await act(async () => toolsButton.click());
    expect(toolsButton.getAttribute('aria-expanded')).toBe('true');
    await act(async () => {
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(toolsButton.getAttribute('aria-expanded')).toBe('false');
  });

  it('renders mobile bottom bar with 4 destinations and adapts Collection href for guest vs signed-in user', async () => {
    await act(async () => root.render(createElement(PrimaryBottomNav)));

    let links = [...container.querySelectorAll<HTMLAnchorElement>('a[href]')];
    expect(links).toHaveLength(4);
    expect(links.some((link) => link.getAttribute('href') === '/fr/tcg/start')).toBe(true);
    expect(links.some((link) => link.getAttribute('href') === '/fr/tcg')).toBe(true);
    expect(links.some((link) => link.getAttribute('href') === '/fr/pokedex')).toBe(true);
    expect(links.some((link) => link.getAttribute('href') === '/fr/team')).toBe(true);
    expect(links.find((link) => link.getAttribute('href') === '/fr/pokedex')?.dataset.prefetchDisabled).toBe('true');

    mocks.user = { id: 'u1', email: 'ash@example.com', user_metadata: { name: 'Ash' } };
    mocks.pathname = '/fr/tcg/collection';
    await act(async () => root.render(createElement(PrimaryBottomNav)));

    links = [...container.querySelectorAll<HTMLAnchorElement>('a[href]')];
    const collectionLink = links.find((link) => link.getAttribute('href') === '/fr/tcg/collection');
    expect(collectionLink).toBeDefined();
    expect(collectionLink?.getAttribute('aria-current')).toBe('page');
  });

  it('shows pending feedback only while a navigation remains in progress', async () => {
    await act(async () => root.render(createElement(PrimaryBottomNav)));

    const indicators = [...container.querySelectorAll('.navigation-link-pending')];
    expect(indicators).toHaveLength(4);
    expect(indicators.every((indicator) => !indicator.hasAttribute('data-pending'))).toBe(true);

    mocks.pending = true;
    await act(async () => root.render(createElement(PrimaryBottomNav)));
    expect(indicators.every((indicator) => indicator.getAttribute('data-pending') === 'true')).toBe(true);

    mocks.pending = false;
    await act(async () => root.render(createElement(PrimaryBottomNav)));
    expect(indicators.every((indicator) => !indicator.hasAttribute('data-pending'))).toBe(true);
  });
});
