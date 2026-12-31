// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ events: [] as string[], pathname: '/fr/team' }));

vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return {
    default: ({ href, children, onClick, onNavigate, prefetch, ...props }: {
      href: string;
      children?: React.ReactNode;
      onClick?: React.MouseEventHandler<HTMLAnchorElement>;
      onNavigate?: () => void;
      prefetch?: boolean;
    }) => {
      void prefetch;
      return createElement('a', {
        ...props,
        href,
        onClick: (event: React.MouseEvent<HTMLAnchorElement>) => {
          onClick?.(event);
          if (event.defaultPrevented) return;
          mocks.events.push(`navigation-accepted:${href}`);
          onNavigate?.();
          event.preventDefault();
        },
      }, children);
    },
  };
});
vi.mock('@/hooks/useLocaleHref', () => ({
  useLocaleHref: () => (path: string) => `/fr${path}`,
  useLanguageSelection: () => 'fr',
}));
vi.mock('@/hooks/useChangeLanguage', () => ({ useChangeLanguage: () => vi.fn() }));
vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({ t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }),
}));
vi.mock('@/store/primedex', () => ({
  usePrimeDexStore: (selector: (state: { toggleSettings: () => void }) => unknown) => selector({ toggleSettings: vi.fn() }),
}));

import { SecondaryNavigationLinks } from './SecondaryNavigationLinks';
import { PWA_INSTALL_OPEN_EVENT } from '@/lib/pwa-install-trigger';

describe('SecondaryNavigationLinks', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.events.length = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('closes the menu only after a same-origin destination is accepted', async () => {
    await act(async () => root.render(createElement(SecondaryNavigationLinks, {
      onNavigate: () => mocks.events.push('close-menu'),
    })));

    const quizLink = container.querySelector<HTMLAnchorElement>('a[href="/fr/quiz"]');
    expect(quizLink).not.toBeNull();
    expect(container.querySelector('select[aria-label="settings.language"]')).not.toBeNull();
    act(() => quizLink?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));

    expect(mocks.events).toEqual(['navigation-accepted:/fr/quiz', 'close-menu']);
  });

  it('excludes footer and personal pages and shows Team Builder only on desktop mode', async () => {
    await act(async () => root.render(createElement(SecondaryNavigationLinks, { mode: 'desktop' })));

    const hrefs = [...container.querySelectorAll<HTMLAnchorElement>('a[href]')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/fr/team');
    expect(hrefs).toContain('/fr/quiz');
    expect(hrefs).toContain('/fr/tcg/deck-builder');
    expect(hrefs).toContain('/fr/tcg/sealed');
    expect(hrefs).toContain('/fr/blog');

    for (const excluded of ['/fr/faq', '/fr/about', '/fr/contact', '/fr/docs', '/fr/compare/lunidex-vs-pokecardex-zebradex', '/fr/dashboard', '/fr/friends', '/fr/favorites']) {
      expect(hrefs).not.toContain(excluded);
    }

    await act(async () => root.render(createElement(SecondaryNavigationLinks, { mode: 'mobile' })));
    const mobileHrefs = [...container.querySelectorAll<HTMLAnchorElement>('a[href]')].map((a) => a.getAttribute('href'));
    expect(mobileHrefs).not.toContain('/fr/team');
    expect(mobileHrefs).toContain('/fr/quiz');
  });

  it('marks nested destinations as the current location rather than the current page', async () => {
    mocks.pathname = '/fr/items/antidote';
    await act(async () => root.render(createElement(SecondaryNavigationLinks)));
    expect(container.querySelector('a[href="/fr/items"]')?.getAttribute('aria-current')).toBe('location');

    mocks.pathname = '/fr/tcg/sealed/releases';
    await act(async () => root.render(createElement(SecondaryNavigationLinks)));
    expect(container.querySelector('a[href="/fr/tcg/sealed/market"]')?.getAttribute('aria-current')).toBe('location');
  });

  it('offers an explicit install action in the secondary menu on iOS browsers', async () => {
    const userAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1',
    });
    const openPrompt = vi.fn();
    const onNavigate = vi.fn();
    window.addEventListener(PWA_INSTALL_OPEN_EVENT, openPrompt);

    try {
      await act(async () => root.render(createElement(SecondaryNavigationLinks, { onNavigate })));
      const installButton = [...container.querySelectorAll('button')]
        .find(button => button.textContent?.includes('Install Lunidex'));

      expect(installButton).toBeDefined();
      await act(async () => installButton?.click());

      expect(openPrompt).toHaveBeenCalledOnce();
      expect(onNavigate).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener(PWA_INSTALL_OPEN_EVENT, openPrompt);
      if (userAgent) Object.defineProperty(navigator, 'userAgent', userAgent);
      else Reflect.deleteProperty(navigator, 'userAgent');
    }
  });
});
