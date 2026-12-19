import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const useQueryMock = vi.fn((options: unknown) => {
  void options;
  return {
    data: undefined,
    error: null,
    isPending: true,
  };
});

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: unknown) => useQueryMock(options),
}));

vi.mock('@/hooks/useLocaleHref', () => ({
  useClientLanguage: () => 'fr',
}));

vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import PublicSealedGuideSection, { PublicSealedAnalyticsDisclosure } from './PublicSealedGuideSection';

describe('PublicSealedGuideSection', () => {
  beforeEach(() => {
    useQueryMock.mockClear();
  });

  it('defers the guide query while the public analytics disclosure is collapsed', () => {
    const markup = renderToStaticMarkup(
      createElement(
        PublicSealedAnalyticsDisclosure,
        { summary: 'Analytics' },
        createElement('p', null, 'Methodology'),
      ),
    );

    expect(markup).toContain('<details');
    expect(markup).not.toContain('open=""');
    expect(useQueryMock).toHaveBeenCalledWith(expect.objectContaining({
      queryKey: ['tcg-sealed', 'public-guide'],
      enabled: false,
    }));
  });

  it('enables the guide query by default when rendered directly', () => {
    renderToStaticMarkup(createElement(PublicSealedGuideSection));

    expect(useQueryMock).toHaveBeenCalledWith(expect.objectContaining({
      queryKey: ['tcg-sealed', 'public-guide'],
      enabled: true,
    }));
  });
});
