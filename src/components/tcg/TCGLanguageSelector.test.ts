// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  search: 'view=table',
  replace: vi.fn(),
  setTCGBrowseLanguage: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/fr/tcg',
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock('@/hooks/useLocaleHref', () => ({
  useClientLanguage: () => 'fr',
}));
vi.mock('@/hooks/useMounted', () => ({
  useMounted: () => true,
}));
vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));
vi.mock('@/store/primedex', () => ({
  usePrimeDexStore: (selector: (state: {
    tcgBrowseLanguage: string;
    _hasHydrated: boolean;
    setTCGBrowseLanguage: (language: string) => void;
  }) => unknown) => selector({
    tcgBrowseLanguage: 'en',
    _hasHydrated: true,
    setTCGBrowseLanguage: mocks.setTCGBrowseLanguage,
  }),
}));

import { TCGLanguageSelector } from './TCGLanguageSelector';

describe('TCGLanguageSelector', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.search = 'view=table';
    mocks.replace.mockClear();
    mocks.setTCGBrowseLanguage.mockClear();
    window.history.replaceState(null, '', '/fr/tcg?view=table#results');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it('synchronously updates ?tcgLang= via history.replaceState while preserving query params and hash', async () => {
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState');

    await act(async () => {
      root.render(createElement(TCGLanguageSelector));
    });

    const select = container.querySelector('select');
    expect(select).not.toBeNull();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter?.call(select, 'fr');
      select?.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(mocks.setTCGBrowseLanguage).toHaveBeenCalledWith('fr');
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(replaceStateSpy).toHaveBeenCalledWith(null, '', '/fr/tcg?view=table&tcgLang=fr#results');
    expect(window.location.search).toBe('?view=table&tcgLang=fr');
    expect(window.location.hash).toBe('#results');
  });

  it('does not call history.replaceState when preserveQuery is false', async () => {
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState');

    await act(async () => {
      root.render(createElement(TCGLanguageSelector, { preserveQuery: false }));
    });

    const select = container.querySelector('select');
    expect(select).not.toBeNull();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter?.call(select, 'fr');
      select?.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(mocks.setTCGBrowseLanguage).toHaveBeenCalledWith('fr');
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(replaceStateSpy).not.toHaveBeenCalled();
  });
});
