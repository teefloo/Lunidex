import { cookies, headers } from 'next/headers';
import { createInstance } from 'i18next';
import type { i18n as I18nInstance, ResourceLanguage, TFunction, TOptions } from 'i18next';

import { isSupportedLanguage, type SupportedLanguage } from './languages';

import en from './i18n/en';
import fr from './i18n/fr';
import es from './i18n/es';
import de from './i18n/de';
import it from './i18n/it';
import ja from './i18n/ja';
import ko from './i18n/ko';
import zh from './i18n/zh';

const SERVER_LANG_COOKIE = 'primedex-lang';

const serverResources = {
  en: { translation: en.translation },
  fr: { translation: fr.translation },
  es: { translation: es.translation },
  de: { translation: de.translation },
  it: { translation: it.translation },
  ja: { translation: ja.translation },
  ko: { translation: ko.translation },
  zh: { translation: zh.translation },
};

const serverI18n: I18nInstance = createInstance();
let initialized = false;

function ensureInit(): void {
  if (initialized) return;
  serverI18n.init({
    resources: serverResources,
    fallbackLng: 'en',
    defaultNS: 'translation',
    interpolation: { escapeValue: false },
  });
  initialized = true;
}

async function readLanguageCookie(): Promise<string | null> {
  try {
    const store = await cookies();
    return store.get(SERVER_LANG_COOKIE)?.value ?? null;
  } catch {
    return null;
  }
}

// `proxy.ts` forwards the URL's locale segment (e.g. `/fr/...`) as this
// request header so the current render uses it immediately — the cookie it
// also sets only takes effect on the *next* request.
async function readLanguageHeader(): Promise<string | null> {
  try {
    const store = await headers();
    return store.get('x-primedex-lang');
  } catch {
    return null;
  }
}

export async function getServerLanguage(): Promise<SupportedLanguage> {
  const headerLang = await readLanguageHeader();
  if (isSupportedLanguage(headerLang ?? '')) return headerLang as SupportedLanguage;

  const cookieLang = await readLanguageCookie();
  return isSupportedLanguage(cookieLang ?? '') ? (cookieLang as SupportedLanguage) : 'en';
}

export async function getServerT(): Promise<TFunction> {
  ensureInit();
  const lang = await getServerLanguage();
  return serverI18n.getFixedT(lang, 'translation');
}

export function getServerTranslations(lang: SupportedLanguage): ResourceLanguage {
  return serverResources[lang].translation;
}

const SERVER_ONLY_CLIENT_TRANSLATION_NAMESPACES = [
  'editorial',
  'anniversary_30',
  'faq',
  'about',
  'quiz_guide',
] as const;

export function isEditorialClientRoute(pathname: string): boolean {
  const normalizedPath = pathname.replace(/\/+$/, '');
  return /^\/(?:en|fr|es|de|it|ja|ko|zh)\/(?:guides\/[^/]+|compare\/[^/]+)$/.test(normalizedPath);
}

export function isTcgClientRoute(pathname: string): boolean {
  const normalizedPath = pathname.replace(/\/+$/, '');
  return /^\/(?:en|fr|es|de|it|ja|ko|zh)\/tcg(?:\/|$)/.test(normalizedPath);
}

export function isSealedMarketClientRoute(pathname: string): boolean {
  const normalizedPath = pathname.replace(/\/+$/, '');
  return /^\/(?:en|fr|es|de|it|ja|ko|zh)\/tcg\/sealed\/market$/.test(normalizedPath);
}

export function isPokemonDetailClientRoute(pathname: string): boolean {
  const normalizedPath = pathname.replace(/\/+$/, '');
  return /^\/(?:en|fr|es|de|it|ja|ko|zh)\/pokemon\/[^/]+$/.test(normalizedPath);
}

/**
 * Unrelated Pokédex, game-tool, editorial, and server-rendered namespaces that
 * are never referenced by client components mounted under `/tcg/**`.
 */
export const TCG_SERVER_ONLY_CLIENT_TRANSLATION_NAMESPACES = [
  'abilities_page',
  'account',
  'api_keys',
  'battle',
  'blog',
  'breeding',
  'builds',
  'capabilities',
  'card',
  'caught_filter',
  'collection_guide',
  'colors',
  'compare',
  'comparison',
  'competitive',
  'contact',
  'egg_groups',
  'ev_iv',
  'favorites',
  'feedback',
  'footer',
  'friends',
  'generations',
  'growth_rates',
  'habitats',
  'home',
  'items_page',
  'list',
  'loading',
  'lunidex_archive',
  'lunidex_home',
  'meta',
  'moves',
  'moves_page',
  'not_found_page',
  'nuzlocke',
  'nuzlocke_guide',
  'offline',
  'pokedex',
  'pokedex_page',
  'pokemon',
  'profile',
  'quiz',
  'recently_viewed',
  'regions',
  'shapes',
  'sort',
  'team',
  'team_guide',
  'types_page',
] as const;

const TCG_TRIMMED_SHARED_NAMESPACES = [
  'detail',
  'legal',
  'booster_guides',
] as const;

const TCG_TRIMMED_SHARED_PATHS = [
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

/**
 * TCG routes keep their full interactive workspace and shared shell namespaces
 * while omitting unrelated Pokédex, game-tool, and server-rendered namespaces
 * and leaf-trimming bloated shared namespaces from the serialized RSC client
 * payload. The complete locale bundle remains available on demand via
 * `loadLanguage` when navigating outside `/tcg/**`.
 */
export function getTcgClientTranslations(lang: SupportedLanguage): ResourceLanguage {
  const source = serverResources[lang].translation as unknown as Record<string, unknown>;
  const selected = {
    ...getPublicClientTranslations(lang),
  } as Record<string, unknown>;

  for (const namespace of TCG_SERVER_ONLY_CLIENT_TRANSLATION_NAMESPACES) {
    delete selected[namespace];
  }

  for (const namespace of TCG_TRIMMED_SHARED_NAMESPACES) {
    delete selected[namespace];
  }

  Object.assign(selected, selectTranslationPaths(source, TCG_TRIMMED_SHARED_PATHS));

  return selected as ResourceLanguage;
}

export const SEALED_MARKET_CLIENT_TRANSLATION_PATHS = [
  'common',
  'nav',
  'header',
  'settings',
  'languages',
  'auth',
  'pwa',
  'command_palette',
  'search',
  'docs.nav_label',
  'api_docs.nav_label',
  'dashboard',
  'investments.title',
  'legal.banner',
  'legal.common.back_to_top',
  'booster_guides.links.pull',
  'booster_guides.links.value',
  'tcg.nav_catalog',
  'tcg.nav_collection',
  'tcg.nav_wishlist',
  'tcg.nav_sealed_market',
  'tcg.nav_deck_builder',
  'tcg.page_title',
  'tcg.collection_title',
  'tcg.collection_cards_nav',
  'tcg.market_price_indicative',
  'tcg.sealed',
  'tcg.editorial_sealed',
] as const;

/**
 * `/pokemon/[name]` renders a single Pokémon detail page. Keep only the
 * shared shell, navigation, and Pokémon detail interactive strings in the
 * initial RSC payload; the complete locale bundle loads on idle via
 * `loadLanguage` so client navigation to `/dashboard` or `/tcg` stays intact.
 */
export const POKEMON_DETAIL_CLIENT_TRANSLATION_PATHS = [
  'common',
  'nav',
  'header',
  'settings',
  'languages',
  'pwa',
  'auth',
  'command_palette',
  'search',
  'docs.nav_label',
  'api_docs.nav_label',
  'legal.banner',
  'legal.common.back_to_top',
  'dashboard.title',
  'friends.title',
  'investments.title',
  'booster_guides.links.pull',
  'booster_guides.links.value',
  'nuzlocke.title',
  'collection_guide.nav_label',
  'team_guide.nav_label',
  'quiz_guide.nav_label',
  'nuzlocke_guide.nav_label',
  'comparison.nav_label',
  'about.heading',
  'contact.title',
  'tcg.nav_catalog',
  'tcg.nav_collection',
  'tcg.nav_wishlist',
  'tcg.nav_sealed_market',
  'tcg.nav_deck_builder',
  'tcg.page_heading',
  'tcg.open_card_detail',
  'tcg.sealed.title',
  'tcg.demo.start_title',
  'tcg.demo.try_checklist',
  'detail',
  'card',
  'stats',
  'types',
  'colors',
  'habitats',
  'egg_groups',
  'growth_rates',
  'generations',
  'builds',
  'competitive',
  'moves',
  'breeding',
  'share_menu',
  'list.pokemon',
  'favorites.toggle',
  'recently_viewed',
] as const;

export function getPokemonDetailClientTranslations(lang: SupportedLanguage): ResourceLanguage {
  const source = serverResources[lang].translation as unknown as Record<string, unknown>;
  return selectTranslationPaths(source, POKEMON_DETAIL_CLIENT_TRANSLATION_PATHS);
}

/**
 * `/tcg/sealed/market` renders its product grid, filters, and methodology on
 * the server. Keep only the shared shell, navigation, and sealed-market client
 * strings in the initial RSC payload; the complete locale bundle remains
 * available via `loadLanguage` when idle or navigating to other workspaces.
 */
export function getSealedMarketClientTranslations(lang: SupportedLanguage): ResourceLanguage {
  const source = serverResources[lang].translation as unknown as Record<string, unknown>;
  return selectTranslationPaths(source, SEALED_MARKET_CLIENT_TRANSLATION_PATHS);
}

/**
 * Public pages render these translation namespaces entirely on the server.
 * Keep them out of the serialized client provider payload while preserving
 * the complete server bundle for page rendering and metadata.
 */
export function getPublicClientTranslations(lang: SupportedLanguage): ResourceLanguage {
  const selected = {
    ...serverResources[lang].translation,
  } as Record<string, unknown>;

  for (const namespace of SERVER_ONLY_CLIENT_TRANSLATION_NAMESPACES) {
    delete selected[namespace];
  }

  for (const namespace of ['docs', 'api_docs']) {
    const translations = selected[namespace];
    if (isTranslationRecord(translations) && translations.nav_label !== undefined) {
      selected[namespace] = { nav_label: translations.nav_label };
    }
  }

  return selected as ResourceLanguage;
}

const EDITORIAL_CLIENT_TRANSLATION_PATHS = [
  'common',
  'nav',
  'tcg.nav_catalog',
  'tcg.nav_collection',
  'investments.title',
  'header',
  'languages',
  'settings',
  'auth',
  'dashboard.title',
  'command_palette',
  'search',
  'legal.banner',
  'pwa',
] as const;

/**
 * The static locale root layout currently serves only the home page and the
 * Pokédex. These are the client-facing shell and feature strings used by both
 * routes. Keep this explicit list aligned with the interactive components;
 * server components continue using the complete locale dictionary.
 */
export const STATIC_LOCALE_CLIENT_TRANSLATION_PATHS = [
  'common',
  'nav',
  'header',
  'settings',
  'languages',
  'pwa',
  'auth',
  'command_palette',
  'search',
  'filters',
  'list',
  'sort',
  'types',
  'regions',
  'caught_filter',
  'favorites.toggle',
  'recently_viewed',
  'card',
  'compare',
  'generations',
  'egg_groups',
  'colors',
  'shapes',
  'stats',
  'detail.total',
  'lunidex_home',
  'legal.banner',
  'dashboard.title',
  'friends.title',
  'investments.title',
  'booster_guides.links.pull',
  'booster_guides.links.value',
  'nuzlocke.title',
  'collection_guide.nav_label',
  'team_guide.nav_label',
  'quiz_guide.nav_label',
  'nuzlocke_guide.nav_label',
  'comparison.nav_label',
  'about.heading',
  'contact.title',
  'tcg.nav_catalog',
  'tcg.nav_collection',
  'tcg.nav_wishlist',
  'tcg.nav_sealed_market',
  'tcg.nav_deck_builder',
  'tcg.sealed.title',
  'tcg.demo.start_title',
  'tcg.demo.try_checklist',
] as const;

function isTranslationRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function selectTranslationPaths(
  source: Record<string, unknown>,
  paths: readonly string[],
): ResourceLanguage {
  const selected: Record<string, unknown> = {};

  for (const path of paths) {
    const segments = path.split('.');
    let sourceValue: unknown = source;
    let target: Record<string, unknown> = selected;

    for (const [index, segment] of segments.entries()) {
      if (!isTranslationRecord(sourceValue)) break;
      sourceValue = sourceValue[segment];
      if (index === segments.length - 1 || sourceValue === undefined) {
        if (index === segments.length - 1 && sourceValue !== undefined) {
          target[segment] = sourceValue;
        }
        break;
      }

      const existing = target[segment];
      if (!isTranslationRecord(existing)) {
        target[segment] = {};
      }
      target = target[segment] as Record<string, unknown>;
    }
  }

  return selected as ResourceLanguage;
}

/**
 * Editorial pages render their article copy on the server. Keep only the
 * client-facing shell strings in the RSC payload; the complete locale bundle
 * remains available through `loadLanguage` when an interactive feature needs
 * it or the user changes language.
 */
export function getEditorialClientTranslations(lang: SupportedLanguage): ResourceLanguage {
  const source = serverResources[lang].translation as unknown as Record<string, unknown>;
  return selectTranslationPaths(source, EDITORIAL_CLIENT_TRANSLATION_PATHS);
}

/**
 * Return the small client bundle needed by the two statically rendered locale
 * routes. Deep paths keep the shared TCG navigation labels without serializing
 * the large interactive TCG workspace translations.
 */
export function getStaticLocaleClientTranslations(lang: SupportedLanguage): ResourceLanguage {
  const source = serverResources[lang].translation as unknown as Record<string, unknown>;
  return selectTranslationPaths(source, STATIC_LOCALE_CLIENT_TRANSLATION_PATHS);
}

// Synchronous, language-explicit translator. Used where the locale comes from
// the request (e.g. `?lang=` on OG image routes) instead of the cookie.
export function getServerTForLanguage(lang: SupportedLanguage): TFunction {
  ensureInit();
  return serverI18n.getFixedT(lang, 'translation');
}

// Map SupportedLanguage -> PokeAPI species `language.name` values.
// PokeAPI uses BCP-47 codes for the `names[]` array (en, fr, de, es, it, ja, ko, zh-Hans, zh-Hant).
// Portuguese has no PokeAPI species translation, so it falls back to English.
const POKEAPI_SPECIES_LANGUAGE: Record<SupportedLanguage, string> = {
  en: 'en',
  fr: 'fr',
  de: 'de',
  es: 'es',
  it: 'it',
  ja: 'ja',
  ko: 'ko',
  zh: 'zh-Hans',
};

export async function getServerPokemonLanguage(): Promise<string> {
  const lang = await getServerLanguage();
  return POKEAPI_SPECIES_LANGUAGE[lang];
}

// Sync fallback that always renders in English.
// Prefer `getServerT()` in async server components for language-aware rendering.
export const t = (key: string, options?: TOptions): string => {
  ensureInit();
  return options
    ? serverI18n.getFixedT('en', 'translation')(key, options)
    : serverI18n.getFixedT('en', 'translation')(key);
};
