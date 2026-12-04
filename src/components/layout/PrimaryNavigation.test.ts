// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ pathname: '/fr/team', pending: false }));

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
vi.mock('@/hooks/useLocaleHref', () => ({ useLocaleHref: () => (path: string) => `/fr${path}` }));
vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }),
}));
vi.mock('./SecondaryNavigationLinks', () => ({ SecondaryNavigationLinks: () => null }));

import { HeaderDesktopNav } from './HeaderDesktopNav';
import { PrimaryBottomNav } from './PrimaryBottomNav';

describe('primary navigation', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.pathname = '/fr/team';
    mocks.pending = false;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it.each([
    ['desktop header', HeaderDesktopNav],
    ['mobile bottom bar', PrimaryBottomNav],
  ])('renders the four %s destinations with route-aware prefetching', async (_label, Navigation) => {
    await act(async () => root.render(createElement(Navigation)));

    const links = [...container.querySelectorAll<HTMLAnchorElement>('a[href]')];
    expect(links).toHaveLength(4);
    expect(links.some((link) => link.href.endsWith('/fr/tcg/collection'))).toBe(true);
    expect(links.some((link) => link.href.endsWith('/fr/tcg'))).toBe(true);
    expect(links.some((link) => link.href.endsWith('/fr/pokedex'))).toBe(true);
    expect(links.some((link) => link.href.endsWith('/fr/team'))).toBe(true);
    expect(links.find((link) => link.href.endsWith('/fr/pokedex'))?.dataset.prefetchDisabled).toBe('true');
    expect(links.filter((link) => !link.href.endsWith('/fr/pokedex') && link.dataset.prefetchDisabled === 'true')).toHaveLength(0);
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
