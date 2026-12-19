import { describe, expect, it } from 'vitest';

import { supportedLanguages } from './languages';
import {
  getEditorialClientTranslations,
  getPokemonDetailClientTranslations,
  getPublicClientTranslations,
  getSealedMarketClientTranslations,
  getStaticLocaleClientTranslations,
  getTcgClientTranslations,
  getServerTranslations,
  isEditorialClientRoute,
  isPokemonDetailClientRoute,
  isSealedMarketClientRoute,
  isTcgClientRoute,
  POKEMON_DETAIL_CLIENT_TRANSLATION_PATHS,
  SEALED_MARKET_CLIENT_TRANSLATION_PATHS,
  STATIC_LOCALE_CLIENT_TRANSLATION_PATHS,
  TCG_SERVER_ONLY_CLIENT_TRANSLATION_NAMESPACES,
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

describe('isTcgClientRoute', () => {
  it('matches locale-prefixed TCG routes and ignores non-TCG routes', () => {
    expect(isTcgClientRoute('/fr/tcg')).toBe(true);
    expect(isTcgClientRoute('/fr/tcg/')).toBe(true);
    expect(isTcgClientRoute('/fr/tcg/sealed/market')).toBe(true);
    expect(isTcgClientRoute('/en/tcg/sets/sv08')).toBe(true);
    expect(isTcgClientRoute('/fr/tcg-other')).toBe(false);
    expect(isTcgClientRoute('/fr/pokedex')).toBe(false);
    expect(isTcgClientRoute('/fr/compare')).toBe(false);
    expect(isTcgClientRoute('/fr')).toBe(false);
  });
});

describe('getTcgClientTranslations', () => {
  const requiredTcgNamespaces = [
    'common',
    'nav',
    'header',
    'settings',
    'auth',
    'tcg',
    'filters',
    'search',
    'types',
    'pwa',
    'command_palette',
    'investments',
    'languages',
    'stats',
    'share_menu',
    'dashboard',
  ] as const;

  const requiredTrimmedPaths = [
    'detail.view_card_aria',
    'detail.copied',
    'detail.share',
    'detail.weaknesses',
    'detail.resistances',
    'detail.moveset',
    'legal.banner',
    'legal.common.back_to_top',
    'booster_guides.links.pull',
    'booster_guides.links.value',
  ] as const;

  it('prunes unrelated namespaces and leaf-trims shared namespaces in every locale', () => {
    for (const language of supportedLanguages) {
      const publicTranslations = getPublicClientTranslations(language) as unknown as Record<string, unknown>;
      const tcgTranslations = getTcgClientTranslations(language) as unknown as Record<string, unknown>;
      const serverTranslations = getServerTranslations(language) as unknown as Record<string, unknown>;

      for (const namespace of TCG_SERVER_ONLY_CLIENT_TRANSLATION_NAMESPACES) {
        expect(tcgTranslations, `${language} should omit ${namespace}`).not.toHaveProperty(namespace);
      }

      for (const namespace of serverOnlyNamespaces) {
        expect(tcgTranslations, `${language} should omit ${namespace}`).not.toHaveProperty(namespace);
      }

      for (const namespace of requiredTcgNamespaces) {
        expect(tcgTranslations[namespace], `${language}:${namespace}`).toEqual(serverTranslations[namespace]);
      }

      for (const path of requiredTrimmedPaths) {
        const segments = path.split('.');
        let selectedValue: unknown = tcgTranslations;
        let serverValue: unknown = serverTranslations;
        for (const segment of segments) {
          selectedValue = (selectedValue as Record<string, unknown> | undefined)?.[segment];
          serverValue = (serverValue as Record<string, unknown> | undefined)?.[segment];
        }
        expect(serverValue, `${language}:${path} should exist`).not.toBeUndefined();
        expect(selectedValue, `${language}:${path}`).toEqual(serverValue);
      }

      expect(tcgTranslations).not.toHaveProperty('detail.base_stats');
      expect(tcgTranslations).not.toHaveProperty('booster_guides.pull');
      expect(tcgTranslations.docs).toEqual(publicTranslations.docs);
      expect(tcgTranslations.api_docs).toEqual(publicTranslations.api_docs);

      const beforeBytes = Buffer.byteLength(JSON.stringify(publicTranslations));
      const afterBytes = Buffer.byteLength(JSON.stringify(tcgTranslations));
      expect(afterBytes, `${language} TCG bundle should be at least 50% smaller`).toBeLessThan(beforeBytes * 0.5);
    }
  });
});

describe('isSealedMarketClientRoute', () => {
  it('matches only locale-prefixed /tcg/sealed/market routes', () => {
    expect(isSealedMarketClientRoute('/fr/tcg/sealed/market')).toBe(true);
    expect(isSealedMarketClientRoute('/en/tcg/sealed/market/')).toBe(true);
    expect(isSealedMarketClientRoute('/fr/tcg/sealed/market/12345')).toBe(false);
    expect(isSealedMarketClientRoute('/fr/tcg/sealed')).toBe(false);
    expect(isSealedMarketClientRoute('/fr/tcg')).toBe(false);
    expect(isSealedMarketClientRoute('/fr/pokedex')).toBe(false);
  });
});

describe('getSealedMarketClientTranslations', () => {
  it('ships only the sealed-market and shell strings in every locale', () => {
    for (const language of supportedLanguages) {
      const selected = getSealedMarketClientTranslations(language) as unknown as Record<string, unknown>;
      const serverTranslations = getServerTranslations(language) as unknown as Record<string, unknown>;

      for (const path of SEALED_MARKET_CLIENT_TRANSLATION_PATHS) {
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

      expect(selected).not.toHaveProperty('tcg.custom_collections');
      expect(selected).not.toHaveProperty('tcg.demo');
      expect(selected).not.toHaveProperty('tcg.activation');
      expect(selected).not.toHaveProperty('tcg.deck_builder');
      expect(selected).toHaveProperty('investments.title', (serverTranslations.investments as { title: string }).title);
      expect(selected).not.toHaveProperty('investments.subtitle');
      expect(selected).not.toHaveProperty('investments.add');
    }
  });
});

describe('isPokemonDetailClientRoute', () => {
  it('matches locale-prefixed /pokemon/[name] routes only', () => {
    expect(isPokemonDetailClientRoute('/fr/pokemon/pikachu')).toBe(true);
    expect(isPokemonDetailClientRoute('/en/pokemon/charizard-mega-x/')).toBe(true);
    expect(isPokemonDetailClientRoute('/fr/pokemon')).toBe(false);
    expect(isPokemonDetailClientRoute('/fr/pokemon/pikachu/extra')).toBe(false);
    expect(isPokemonDetailClientRoute('/fr/pokedex')).toBe(false);
    expect(isPokemonDetailClientRoute('/fr/tcg')).toBe(false);
  });
});

describe('getPokemonDetailClientTranslations', () => {
  it('ships only shell and Pokémon detail strings while shrinking the payload in every locale', () => {
    for (const language of supportedLanguages) {
      const publicTranslations = getPublicClientTranslations(language) as unknown as Record<string, unknown>;
      const selected = getPokemonDetailClientTranslations(language) as unknown as Record<string, unknown>;
      const serverTranslations = getServerTranslations(language) as unknown as Record<string, unknown>;

      for (const path of POKEMON_DETAIL_CLIENT_TRANSLATION_PATHS) {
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

      expect(selected).not.toHaveProperty('tcg.sets');
      expect(selected).not.toHaveProperty('tcg.custom_collections');
      expect(selected).not.toHaveProperty('tcg.deck_builder');
      expect(selected).not.toHaveProperty('dashboard.overview_heading');
      expect(selected).not.toHaveProperty('editorial');

      const beforeBytes = Buffer.byteLength(JSON.stringify(publicTranslations));
      const afterBytes = Buffer.byteLength(JSON.stringify(selected));
      expect(afterBytes, `${language} Pokemon detail bundle should be at least 50% smaller`).toBeLessThan(beforeBytes * 0.5);
    }
  });
});
