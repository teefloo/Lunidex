// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./HeaderLogo', () => ({ HeaderLogo: () => createElement('div', { className: 'stub-logo' }) }));
vi.mock('./HeaderDesktopNav', () => ({ HeaderDesktopNav: () => createElement('nav', { className: 'stub-desktop-nav' }) }));
vi.mock('./HeaderActions', () => ({ HeaderActions: () => createElement('div', { className: 'stub-actions' }) }));
vi.mock('./HeaderMobileNav', () => ({ HeaderMobileNav: () => createElement('div', { className: 'stub-mobile-nav' }) }));
vi.mock('@/components/auth/SyncWriteIndicator', () => ({ SyncWriteIndicator: () => null }));

import Header from './Header';

describe('Header', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 0 });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('defaults to scrolled=true on standard pages', async () => {
    await act(async () => root.render(createElement(Header)));

    const header = container.querySelector('header');
    expect(header?.getAttribute('data-variant')).toBe('default');
    expect(header?.getAttribute('data-scrolled')).toBe('true');
    expect(container.querySelector('.site-header-backdrop')).not.toBeNull();
    expect(container.querySelector('.site-header-utilities')?.getAttribute('data-search-slot-ready')).toBe('true');
  });

  it('toggles data-scrolled on landing variant based on window.scrollY', async () => {
    await act(async () => root.render(createElement(Header, { variant: 'landing' })));

    const header = container.querySelector('header');
    expect(header?.getAttribute('data-variant')).toBe('landing');
    expect(header?.getAttribute('data-scrolled')).toBe('false');

    await act(async () => {
      window.scrollY = 40;
      window.dispatchEvent(new Event('scroll'));
    });
    expect(header?.getAttribute('data-scrolled')).toBe('true');

    await act(async () => {
      window.scrollY = 0;
      window.dispatchEvent(new Event('scroll'));
    });
    expect(header?.getAttribute('data-scrolled')).toBe('false');
  });
});
