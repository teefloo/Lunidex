// @vitest-environment jsdom

import { act, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supportedLanguages, type SupportedLanguage } from '@/lib/languages';
import en from '@/lib/i18n/en';
import fr from '@/lib/i18n/fr';
import es from '@/lib/i18n/es';
import de from '@/lib/i18n/de';
import italian from '@/lib/i18n/it';
import ja from '@/lib/i18n/ja';
import ko from '@/lib/i18n/ko';
import zh from '@/lib/i18n/zh';

const mocks = vi.hoisted(() => ({
  language: 'en' as SupportedLanguage,
  user: null as { id: string } | null,
  translate: vi.fn(),
  translateForLanguage: vi.fn(),
}));

vi.mock('@/lib/server-i18n', () => ({
  getServerLanguage: async () => mocks.language,
  getServerT: async () => mocks.translate,
  getServerTForLanguage: (language: SupportedLanguage) => (key: string) => mocks.translateForLanguage(language, key),
}));
vi.mock('@/lib/auth/server', () => ({ getServerAuthUser: async () => mocks.user }));
vi.mock('./TCGStartPage', async () => {
  const { createElement } = await import('react');
  return {
    TCGStartPage: ({ initialAuthenticated }: { initialAuthenticated: boolean }) => createElement('output', {
      'data-initial-authenticated': String(initialAuthenticated),
    }),
  };
});
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return {
    default: ({ href, children }: { href: string; children: ReactNode }) => createElement('a', { href }, children),
  };
});
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('lucide-react', () => ({ ArrowRight: () => null, Check: () => null, Minus: () => null }));
vi.mock('@/lib/seo', () => ({ localeHref: (path: string, language: string) => `/${language}${path}` }));
vi.mock('@/lib/home-catalog-preview', () => ({ HOME_CATALOG_PREVIEW_CARDS: [], getHomeCatalogPreviewImageSrcSet: () => '' }));

import TCGStartRoute, { generateMetadata } from './page';
import { HomeCollectionPreview } from '@/components/home/HomeCollectionPreview';

const bundles = { en, fr, es, de, it: italian, ja, ko, zh };

function localizedString(language: SupportedLanguage, key: string): string {
  let value: unknown = bundles[language].translation;
  for (const segment of key.split('.')) {
    if (typeof value !== 'object' || value === null) return key;
    value = (value as Record<string, unknown>)[segment];
  }
  return typeof value === 'string' ? value : key;
}

describe('TCG checklist start title', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.language = 'en';
    mocks.user = null;
    mocks.translate.mockImplementation((key: string) => localizedString(mocks.language, key));
    mocks.translateForLanguage.mockImplementation((language: SupportedLanguage, key: string) => localizedString(language, key));
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it.each(supportedLanguages)('uses the trial title for anonymous metadata in %s', async (language) => {
    mocks.language = language;
    mocks.user = null;
    const metadata = await generateMetadata();
    const translations = bundles[language].translation;
    const trialTitle = translations.tcg.demo.start_title;

    expect(metadata.title).toBe(trialTitle);
    expect(translations.tcg.demo.try_checklist).toBe(trialTitle);
    expect(metadata.description).toBe(translations.auth.signup_subtitle);
    expect(metadata.alternates).toEqual({ canonical: `/${language}/tcg/start` });
    expect(metadata.robots).toEqual({ index: false, follow: true });
  });

  it.each(supportedLanguages)('preserves the authenticated collection title in %s', async (language) => {
    mocks.language = language;
    mocks.user = { id: 'collector-1' };
    const metadata = await generateMetadata();

    expect(metadata.title).toBe(bundles[language].translation.tcg.activation.start_title);
    expect(metadata.alternates).toEqual({ canonical: `/${language}/tcg/start` });
    expect(metadata.robots).toEqual({ index: false, follow: true });
  });

  it('passes the server-authenticated state into the first client render', async () => {
    mocks.user = { id: 'collector-1' };
    const page = await TCGStartRoute();

    expect(renderToStaticMarkup(page)).toContain('data-initial-authenticated="true"');
  });

  it('marks a server-anonymous first render as a guest checklist', async () => {
    mocks.user = null;
    const page = await TCGStartRoute();

    expect(renderToStaticMarkup(page)).toContain('data-initial-authenticated="false"');
  });

  it.each(supportedLanguages)('labels the home entry link like the trial heading in %s', async (language) => {
    const preview = await HomeCollectionPreview({ language });
    await act(async () => root.render(preview));

    const link = container.querySelector<HTMLAnchorElement>(`a[href="/${language}/tcg/start?source=home_cta"]`);
    const trialTitle = bundles[language].translation.tcg.demo.start_title;
    expect(link?.textContent?.trim()).toBe(trialTitle);
    expect(bundles[language].translation.tcg.demo.try_checklist).toBe(trialTitle);
  });
});
