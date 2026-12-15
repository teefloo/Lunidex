// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ pathname: '/fr/tcg/sealed/products/611877' }));

vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return {
    default: ({ href, children, ...props }: { href: string; children?: React.ReactNode }) =>
      createElement('a', { ...props, href }, children),
  };
});
vi.mock('@/hooks/useLocaleHref', () => ({ useLocaleHref: () => (path: string) => `/fr${path}` }));
vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }),
}));
vi.mock('@/components/layout/Breadcrumbs', () => ({ Breadcrumbs: () => null }));
vi.mock('./TCGPageTabs', () => ({ TCGPageTabs: () => null }));

import { SealedWorkspaceNavigation } from './SealedWorkspaceNavigation';

describe('SealedWorkspaceNavigation', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('marks the sealed collection parent as a location on a portfolio product detail', async () => {
    await act(async () => root.render(createElement(SealedWorkspaceNavigation, {
      view: 'portfolio-product',
    })));

    expect(container.querySelector('a[href="/fr/tcg/sealed/collection"]')?.getAttribute('aria-current')).toBe('location');
  });

  it('keeps the open menu inside the viewport and closes it with Escape', async () => {
    await act(async () => root.render(createElement(SealedWorkspaceNavigation, { view: 'journal' })));
    const menu = container.querySelector<HTMLDetailsElement>('.sealed-subnav-menu');
    const panel = menu?.querySelector<HTMLElement>('.sealed-subnav-menu-panel');
    const summary = menu?.querySelector<HTMLElement>('summary');
    expect(menu).not.toBeNull();
    expect(panel).not.toBeNull();
    if (!menu || !panel || !summary) return;

    const navigation = container.querySelector<HTMLElement>('.sealed-subnav');
    if (!navigation) return;
    vi.spyOn(navigation, 'getBoundingClientRect').mockReturnValue({
      left: 100, top: 90, bottom: 150,
    } as DOMRect);
    vi.spyOn(menu, 'getBoundingClientRect').mockReturnValue({
      left: 350, top: 100, bottom: 140,
    } as DOMRect);
    await act(async () => {
      summary.click();
      expect(menu.open).toBe(true);
      expect(panel.style.getPropertyValue('--sealed-menu-left')).toBe('250px');
    });
    expect(panel.style.getPropertyValue('--sealed-menu-left')).toBe('250px');
    expect(panel.dataset.side).toBe('bottom');

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(menu.open).toBe(false);
    expect(document.activeElement).toBe(summary);
    vi.restoreAllMocks();
  });

  it('closes the menu when the user clicks outside', async () => {
    await act(async () => root.render(createElement(SealedWorkspaceNavigation, { view: 'journal' })));
    const menu = container.querySelector<HTMLDetailsElement>('.sealed-subnav-menu');
    expect(menu).not.toBeNull();
    if (!menu) return;
    await act(async () => {
      menu.open = true;
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(menu.open).toBe(false);
  });
});
