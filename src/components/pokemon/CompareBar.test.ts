// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  compareList: [] as number[],
  lang: 'en' as const,
  removeFromCompare: vi.fn(),
  clearCompare: vi.fn(),
  queries: [] as Array<{
    isLoading: boolean;
    data?: {
      name: string;
      species: { name: string };
      sprites: { front_default: string | null };
    };
  }>,
  getPokemonDisplayName: vi.fn(({ name }: { name: string; lang: string }) => name),
}));

vi.mock('@/store/primedex', () => ({
  usePrimeDexStore: (selector: (state: {
    compareList: number[];
    removeFromCompare: (id: number) => void;
    clearCompare: () => void;
  }) => unknown) => selector({
    compareList: fixture.compareList,
    removeFromCompare: fixture.removeFromCompare,
    clearCompare: fixture.clearCompare,
  }),
}));

vi.mock('@tanstack/react-query', () => ({
  useQueries: () => fixture.queries,
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, className }: { children?: ReactNode; className?: string }) =>
      createElement('div', { className }, children),
  },
  AnimatePresence: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));

vi.mock('next/image', () => ({
  default: ({ src, alt }: { src: string; alt: string }) => createElement('img', { src, alt }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children?: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...props }, children),
}));

vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/hooks/useLocaleHref', () => ({
  useClientLanguage: () => fixture.lang,
  useLocaleHref: () => (path: string) => `/${fixture.lang}${path}`,
}));

vi.mock('@/lib/form-names', () => ({
  getPokemonDisplayName: fixture.getPokemonDisplayName,
}));

import CompareBar from './CompareBar';

function mount(element: ReactNode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('CompareBar', () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    fixture.compareList = [];
    fixture.queries = [];
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('renders nothing when compareList is empty', () => {
    const view = mount(createElement(CompareBar));
    expect(view.container.innerHTML).toBe('');
    view.unmount();
  });

  it('renders keyboard-focusable remove button, clear button, and disabled compare button with one item', () => {
    fixture.compareList = [25];
    fixture.queries = [{
      isLoading: false,
      data: {
        name: 'pikachu',
        species: { name: 'pikachu' },
        sprites: { front_default: 'https://example.com/pikachu.png' },
      },
    }];

    const view = mount(createElement(CompareBar));

    const removeButton = view.container.querySelector('button[aria-label="card.remove_compare"]');
    expect(removeButton).not.toBeNull();
    expect(removeButton?.className).toContain('focus-visible:opacity-100');
    expect(removeButton?.className).toContain('focus-visible:ring-2');

    const clearButton = view.container.querySelector('button[aria-label="compare.clear"]');
    expect(clearButton).not.toBeNull();

    const compareButton = view.container.querySelector('button[aria-disabled="true"]');
    expect(compareButton).not.toBeNull();
    expect(compareButton?.textContent).toContain('nav.compare');

    expect(fixture.getPokemonDisplayName).toHaveBeenCalledWith(
      expect.objectContaining({ lang: 'en', name: 'pikachu' }),
    );

    act(() => {
      removeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      clearButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(fixture.removeFromCompare).toHaveBeenCalledWith(25);
    expect(fixture.clearCompare).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  it('renders an active compare link when two or more Pokémon are selected', () => {
    fixture.compareList = [1, 4];
    fixture.queries = [
      {
        isLoading: false,
        data: {
          name: 'bulbasaur',
          species: { name: 'bulbasaur' },
          sprites: { front_default: 'https://example.com/bulbasaur.png' },
        },
      },
      {
        isLoading: false,
        data: {
          name: 'charmander',
          species: { name: 'charmander' },
          sprites: { front_default: 'https://example.com/charmander.png' },
        },
      },
    ];

    const view = mount(createElement(CompareBar));
    const compareLink = view.container.querySelector('a[href="/en/compare"]');
    expect(compareLink).not.toBeNull();
    expect(compareLink?.textContent).toContain('nav.compare');

    view.unmount();
  });
});
