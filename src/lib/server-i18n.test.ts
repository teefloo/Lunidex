import { describe, expect, it } from 'vitest';

import { supportedLanguages } from './languages';
import {
  getEditorialClientTranslations,
  getPublicClientTranslations,
  getStaticLocaleClientTranslations,
  getServerTranslations,
  isEditorialClientRoute,
  STATIC_LOCALE_CLIENT_TRANSLATION_PATHS,
} from './server-i18n';

const serverOnlyNamespaces = ['editorial', 'anniversary_30', 'faq', 'about', 'quiz_guide'] as const;

describe('getPublicClientTranslations', () => {
  it('omits server-rendered namespaces while retaining client strings in every locale', () => {
    for (const language of supportedLanguages) {
      const publicTranslations = getPublicClientTranslations(language) as unknown as Record<string, unknown>;
      const serverTranslations = getServerTranslations(language) as unknown as Record<string, unknown>;

      for (const namespace of serverOnlyNamespaces) {
        expect(publicTranslations).not.toHaveProperty(namespace);
      }

      expect(Object.keys(publicTranslations)).toEqual(
        Object.keys(serverTranslations).filter((namespace) =>
          !serverOnlyNamespaces.includes(namespace as typeof serverOnlyNamespaces[number])
        ),
      );
      expect(publicTranslations.docs).toEqual({
        nav_label: (serverTranslations.docs as Record<string, unknown>).nav_label,
      });
      expect(publicTranslations.api_docs).toEqual({
        nav_label: (serverTranslations.api_docs as Record<string, unknown>).nav_label,
      });
      expect(publicTranslations.docs).not.toHaveProperty('page_intro');
      expect(publicTranslations.api_docs).not.toHaveProperty('page_title');
      expect(publicTranslations.common).toEqual(serverTranslations.common);
      expect(publicTranslations.pwa).toEqual(serverTranslations.pwa);
      expect(publicTranslations.tcg).toEqual(serverTranslations.tcg);
      expect(publicTranslations.pokemon).toEqual(serverTranslations.pokemon);
    }
  });

  it('ships the compact dashboard and account copy in every client locale', () => {
    for (const language of supportedLanguages) {
      const publicTranslations = getPublicClientTranslations(language) as unknown as Record<string, unknown>;
      const dashboard = publicTranslations.dashboard as Record<string, unknown>;
      const account = publicTranslations.account as Record<string, unknown>;

      expect(dashboard.overview_heading).toEqual(expect.any(String));
      expect(dashboard.overview_heading).not.toBe('dashboard.overview_heading');
      expect(dashboard.account_section).toEqual(expect.any(String));
      expect(dashboard.account_section).not.toBe('dashboard.account_section');
      expect(account.data_title).toEqual(expect.any(String));
      expect(account.data_description).toEqual(expect.any(String));
    }
  });
});

describe('isEditorialClientRoute', () => {
  it('keeps the interactive comparison workspace on the full client translation bundle', () => {
    expect(isEditorialClientRoute('/fr/compare')).toBe(false);
    expect(isEditorialClientRoute('/fr/compare/')).toBe(false);
    expect(isEditorialClientRoute('/fr/compare/lunidex-vs-pokecardex-zebradex')).toBe(true);
    expect(isEditorialClientRoute('/fr/guides/quiz-guide')).toBe(true);
    expect(isEditorialClientRoute('/fr/tcg')).toBe(false);
  });
});

describe('getEditorialClientTranslations', () => {
  it('includes the catalog navigation label in every locale', () => {
    for (const language of supportedLanguages) {
      const editorialTranslations = getEditorialClientTranslations(language) as unknown as Record<string, unknown>;
      const serverTranslations = getServerTranslations(language) as unknown as Record<string, unknown>;
      const serverTcg = serverTranslations.tcg as Record<string, unknown>;

      expect(serverTcg.nav_catalog).toEqual(expect.any(String));
      expect(editorialTranslations).toHaveProperty('tcg.nav_catalog', serverTcg.nav_catalog);
      expect(editorialTranslations).toHaveProperty('investments.title', (serverTranslations.investments as { title: string }).title);
    }
  });
});

describe('getStaticLocaleClientTranslations', () => {
  it('ships only the shared shell, home, and Pokédex strings for every locale', () => {
    for (const language of supportedLanguages) {
      const selected = getStaticLocaleClientTranslations(language) as unknown as Record<string, unknown>;
      const serverTranslations = getServerTranslations(language) as unknown as Record<string, unknown>;

      for (const path of STATIC_LOCALE_CLIENT_TRANSLATION_PATHS) {
        const segments = path.split('.');
        let selectedValue: unknown = selected;
        let serverValue: unknown = serverTranslations;

        for (const segment of segments) {
          selectedValue = (selectedValue as Record<string, unknown> | undefined)?.[segment];
          serverValue = (serverValue as Record<string, unknown> | undefined)?.[segment];
        }

        expect(serverValue, `${language}:${path} should exist`).not.toBeUndefined();
        expect(selectedValue, `${language}:${path}`).toEqual(serverValue);
      }

      expect(selected).not.toHaveProperty('editorial');
      expect(selected).not.toHaveProperty('tcg.sets');
      expect(selected).not.toHaveProperty('tcg.collection');
      expect(selected).not.toHaveProperty('dashboard.overview_heading');
      expect(selected).toHaveProperty('favorites.toggle');
      expect((selected.favorites as { toggle: string }).toggle).not.toBe('favorites.toggle');
      expect(Buffer.byteLength(JSON.stringify(selected))).toBeLessThan(30_000);
    }
  });
});
