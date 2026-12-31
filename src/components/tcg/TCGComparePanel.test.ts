// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi, beforeEach } from 'vitest';

const mockRefetch = vi.fn();
const mockQueryResult = {
  data: undefined as { cards: unknown[] } | undefined,
  isFetching: false,
  error: null as Error | null,
  refetch: mockRefetch,
};

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => mockQueryResult,
}));

vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

vi.mock('@/hooks/useMounted', () => ({
  useMounted: () => true,
}));

vi.mock('@/store/primedex', () => {
  const state = {
    tcgCompareList: ['base1-1'],
    tcgBrowseLanguage: 'en',
    tcgDisplayCurrency: 'EUR',
    removeTCGCompare: vi.fn(),
    clearTCGCompare: vi.fn(),
  };
  return {
    usePrimeDexStore: (selector?: (store: typeof state) => unknown) =>
      selector ? selector(state) : state,
  };
});

import { TCGComparePanel } from './TCGComparePanel';

describe('TCGComparePanel', () => {
  beforeEach(() => {
    mockRefetch.mockReset();
    mockQueryResult.data = undefined;
    mockQueryResult.isFetching = false;
    mockQueryResult.error = null;
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  it('calls onClose when Escape is pressed while open', async () => {
    const onClose = vi.fn();
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(createElement(TCGComparePanel, { isOpen: true, onClose }));
      });

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });

      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('renders a Retry button in the error state that calls refetch', async () => {
    mockQueryResult.error = new Error('Network error');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(createElement(TCGComparePanel, { isOpen: true, onClose: vi.fn() }));
      });

      const retryButton = Array.from(document.querySelectorAll('button')).find(
        (button) => button.textContent?.trim() === 'Retry',
      );
      expect(retryButton).toBeDefined();

      await act(async () => {
        retryButton?.click();
      });

      expect(mockRefetch).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});
