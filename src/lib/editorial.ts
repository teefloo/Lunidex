import { supportedLanguages, type SupportedLanguage } from '@/lib/languages';

/**
 * The first editorial wave is fully available in English and French. Other
 * UI locales still resolve the English fallback, but are kept out of the
 * index until the article body is translated rather than exposing thin
 * hreflang variants.
 */
export const EDITORIAL_INDEXABLE_LOCALES = ['en', 'fr'] as const;
export type EditorialLanguage = (typeof EDITORIAL_INDEXABLE_LOCALES)[number];

export type EditorialSource = {
  label: string;
  url: string;
};

export const COMPARISON_ROW_KEYS = [
  'platform',
  'scope',
  'scanner',
  'prices',
  'offline',
  'accountSync',
  'cost',
  'wishlist',
  'pokedex',
  'teamBuilder',
  'openSource',
  'limits',
] as const;

export type ComparisonRowKey = (typeof COMPARISON_ROW_KEYS)[number];

export const GUIDE_EVIDENCE_ROW_KEYS = [
  'cardEstimate',
  'sealedPortfolio',
  'priceHistory',
  'sourceFreshness',
  'marketLimits',
] as const;

export type GuideEvidenceRowKey = (typeof GUIDE_EVIDENCE_ROW_KEYS)[number];

export type EditorialDateDefinition = {
  publishedAt: string;
  updatedAt: string;
};

export type CompetitorArticleDefinition = {
  slug: string;
  path: string;
  sources: readonly EditorialSource[];
  productPath: string;
  comparisonRows?: readonly ComparisonRowKey[];
  relatedPaths?: readonly string[];
};

export type FeatureGuideDefinition = {
  slug: string;
  path: string;
  productPaths: string[];
  relatedPaths?: readonly string[];
  sources?: readonly EditorialSource[];
  evidenceRows?: readonly GuideEvidenceRowKey[];
  faqCount?: 2 | 4;
  checklistCount?: number;
  hasExample?: boolean;
  hasPwaInstallInstructions?: boolean;
};

/**
 * Publication dates are intentionally explicit and unique. Keeping them in
 * one map prevents the blog cards, metadata and structured data from drifting
 * apart when an article is updated.
 */
export const EDITORIAL_ARTICLE_DATES = {
  '/guides/pokemon-card-collection-tracker': { publishedAt: '2026-08-08', updatedAt: '2026-12-21' },
  '/guides/team-builder-guide': { publishedAt: '2026-08-09', updatedAt: '2026-09-28' },
  '/guides/quiz-guide': { publishedAt: '2026-08-10', updatedAt: '2026-08-24' },
  '/guides/nuzlocke-guide': { publishedAt: '2026-08-11', updatedAt: '2026-08-24' },
  '/compare/lunidex-vs-pokecardex-zebradex': { publishedAt: '2026-08-12', updatedAt: '2026-12-21' },
  '/compare/lunidex-vs-pokemon-database': { publishedAt: '2026-08-13', updatedAt: '2026-08-22' },
  '/compare/lunidex-vs-bulbapedia': { publishedAt: '2026-08-14', updatedAt: '2026-08-22' },
  '/compare/lunidex-vs-pokemon-showdown': { publishedAt: '2026-08-15', updatedAt: '2026-08-22' },
  '/compare/lunidex-vs-pokecardex': { publishedAt: '2026-08-16', updatedAt: '2026-12-21' },
  '/compare/lunidex-vs-zebradex': { publishedAt: '2026-08-17', updatedAt: '2026-12-21' },
  '/compare/lunidex-vs-collectr': { publishedAt: '2026-08-18', updatedAt: '2026-12-21' },
  '/compare/lunidex-vs-pokellector': { publishedAt: '2026-09-14', updatedAt: '2026-09-14' },
  '/compare/lunidex-vs-cardzia': { publishedAt: '2026-09-14', updatedAt: '2026-09-14' },
  '/compare/lunidex-vs-cardmarket': { publishedAt: '2026-09-21', updatedAt: '2026-09-21' },
  '/compare/lunidex-vs-dex': { publishedAt: '2026-10-05', updatedAt: '2026-12-21' },
  '/guides/pokemon-reference-guide': { publishedAt: '2026-08-19', updatedAt: '2026-09-21' },
  '/guides/team-tools-guide': { publishedAt: '2026-08-20', updatedAt: '2026-09-21' },
  '/guides/tcg-workspace-guide': { publishedAt: '2026-08-21', updatedAt: '2026-09-14' },
  '/guides/progress-account-guide': { publishedAt: '2026-08-22', updatedAt: '2026-12-21' },
  '/guides/pokemon-card-collection-value': { publishedAt: '2026-09-21', updatedAt: '2026-10-05' },
  '/guides/organize-pokemon-card-collection': { publishedAt: '2026-09-28', updatedAt: '2026-09-28' },
} as const satisfies Record<string, EditorialDateDefinition>;

export const COMPETITOR_ARTICLES: CompetitorArticleDefinition[] = [
  {
    slug: 'pokemon-database',
    path: '/compare/lunidex-vs-pokemon-database',
    sources: [{ label: 'Pokémon Database Pokédex', url: 'https://pokemondb.net/pokedex' }],
    productPath: '/pokedex',
  },
  {
    slug: 'bulbapedia',
    path: '/compare/lunidex-vs-bulbapedia',
    sources: [{ label: 'Bulbapedia About page', url: 'https://bulbapedia.bulbagarden.net/wiki/Bulbapedia:About' }],
    productPath: '/pokedex',
  },
  {
    slug: 'pokemon-showdown',
    path: '/compare/lunidex-vs-pokemon-showdown',
    sources: [{ label: 'Pokémon Showdown simulator overview', url: 'https://www.smogon.com/sim/' }],
    productPath: '/team',
  },
  {
    slug: 'pokecardex',
    path: '/compare/lunidex-vs-pokecardex',
    sources: [
      { label: 'PokéCardex official application page', url: 'https://www.pokecardex.com/app' },
      { label: 'PokéCardex App Store listing', url: 'https://apps.apple.com/fr/app/pok%C3%A9cardex/id6451395407' },
      { label: 'PokéCardex Google Play listing', url: 'https://play.google.com/store/apps/details?id=com.application.pokecardex' },
    ],
    productPath: '/tcg',
    comparisonRows: COMPARISON_ROW_KEYS.filter((key) => !['pokedex', 'teamBuilder', 'openSource', 'limits'].includes(key)),
    relatedPaths: ['/guides/pokemon-card-collection-tracker', '/guides/tcg-workspace-guide'],
  },
  {
    slug: 'zebradex',
    path: '/compare/lunidex-vs-zebradex',
    sources: [
      { label: 'ZebraDex official site', url: 'https://zebradex.fr/index.php' },
      { label: 'ZebraDex binders and cross-device access', url: 'https://zebradex.fr/binders' },
    ],
    productPath: '/tcg',
    comparisonRows: COMPARISON_ROW_KEYS.filter((key) => !['offline', 'pokedex', 'teamBuilder', 'openSource', 'limits'].includes(key)),
    relatedPaths: ['/guides/pokemon-card-collection-tracker', '/guides/tcg-workspace-guide'],
  },
  {
    slug: 'collectr',
    path: '/compare/lunidex-vs-collectr',
    sources: [{ label: 'Collectr official site', url: 'https://www.getcollectr.com/' }],
    productPath: '/tcg',
    comparisonRows: ['platform', 'scope', 'scanner', 'prices', 'cost'],
    relatedPaths: ['/guides/pokemon-card-collection-tracker', '/guides/tcg-workspace-guide'],
  },
  {
    slug: 'pokellector',
    path: '/compare/lunidex-vs-pokellector',
    sources: [{ label: 'Pokéllector official site', url: 'https://www.pokellector.com/' }],
    productPath: '/tcg',
    comparisonRows: ['platform', 'scope', 'pokedex'],
    relatedPaths: ['/guides/pokemon-card-collection-tracker', '/guides/tcg-workspace-guide'],
  },
  {
    slug: 'cardzia',
    path: '/compare/lunidex-vs-cardzia',
    sources: [
      { label: 'Cardzia official site', url: 'https://cardzia.fr/' },
      { label: 'Cardzia Google Play listing', url: 'https://play.google.com/store/apps/details?id=fr.cardzia.app' },
    ],
    productPath: '/tcg',
    comparisonRows: ['platform', 'scope', 'scanner', 'prices', 'cost'],
    relatedPaths: ['/guides/pokemon-card-collection-tracker', '/guides/tcg-workspace-guide'],
  },
  {
    slug: 'cardmarket',
    path: '/compare/lunidex-vs-cardmarket',
    sources: [
      { label: 'Cardmarket Pokémon marketplace', url: 'https://www.cardmarket.com/en/Pokemon' },
      { label: 'Cardmarket product catalogue', url: 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_6.json' },
      { label: 'Cardmarket price guide', url: 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json' },
    ],
    productPath: '/tcg',
    comparisonRows: ['platform', 'scope', 'prices', 'cost'],
    relatedPaths: [
      '/guides/pokemon-card-collection-tracker',
      '/guides/pokemon-card-collection-value',
      '/guides/tcg-workspace-guide',
    ],
  },
  {
    slug: 'dex',
    path: '/compare/lunidex-vs-dex',
    sources: [
      { label: 'Dex official site (Dexbit)', url: 'https://dextcg.com/' },
      { label: 'Dex official card scanner help', url: 'https://dextcg.com/help/collection/scanning-your-cards' },
      { label: 'Dex official app availability', url: 'https://dextcg.com/help/getting-started/installing-dex' },
      { label: 'Dex Web and Android Early Access', url: 'https://dextcg.com/help/getting-started/dex-early-access-for-web-and-android' },
    ],
    productPath: '/tcg',
    comparisonRows: ['platform', 'scope', 'scanner', 'prices', 'cost', 'wishlist', 'pokedex'],
    relatedPaths: ['/guides/pokemon-card-collection-tracker', '/guides/tcg-workspace-guide'],
  },
];

export const FEATURE_GUIDES: FeatureGuideDefinition[] = [
  {
    slug: 'organize-pokemon-card-collection',
    path: '/guides/organize-pokemon-card-collection',
    productPaths: ['/tcg', '/guides/pokemon-card-collection-tracker'],
    relatedPaths: ['/guides/pokemon-card-collection-tracker', '/guides/pokemon-card-collection-value'],
    sources: [{ label: 'TCGdex', url: 'https://www.tcgdex.net/' }],
    checklistCount: 6,
    hasExample: true,
  },
  {
    slug: 'pokemon-reference-guide',
    path: '/guides/pokemon-reference-guide',
    productPaths: ['/pokedex', '/types', '/moves', '/abilities', '/items'],
  },
  {
    slug: 'team-tools-guide',
    path: '/guides/team-tools-guide',
    productPaths: ['/team', '/compare', '/ev-iv', '/breeding', '/battle'],
  },
  {
    slug: 'tcg-workspace-guide',
    path: '/guides/tcg-workspace-guide',
    productPaths: ['/tcg', '/tcg/start', '/tcg/collection', '/tcg/wishlist', '/tcg/deck-builder'],
    relatedPaths: ['/guides/pokemon-card-collection-tracker'],
  },
  {
    slug: 'progress-account-guide',
    path: '/guides/progress-account-guide',
    productPaths: ['/dashboard', '/favorites', '/friends', '/tcg/collection', '/tcg/wishlist'],
    sources: [
      { label: 'Apple iPhone User Guide: add a website to the Home Screen', url: 'https://support.apple.com/en-lamr/guide/iphone/iphea86e5236/ios' },
      { label: 'Chrome for Developers: PWA installation', url: 'https://web.dev/learn/pwa/installation?hl=en' },
    ],
    hasPwaInstallInstructions: true,
  },
  {
    slug: 'pokemon-card-collection-value',
    path: '/guides/pokemon-card-collection-value',
    productPaths: ['/tcg', '/tcg/sealed/market', '/tcg/collection', '/tcg/sealed', '/faq'],
    relatedPaths: [
      '/guides/pokemon-card-collection-tracker',
      '/guides/tcg-workspace-guide',
      '/compare/lunidex-vs-cardmarket',
    ],
    sources: [
      { label: 'TCGdex', url: 'https://www.tcgdex.net/' },
      { label: 'Cardmarket product catalogue', url: 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_6.json' },
      { label: 'Cardmarket price guide', url: 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json' },
    ],
    evidenceRows: GUIDE_EVIDENCE_ROW_KEYS,
    faqCount: 4,
    hasExample: true,
  },
];

export const EDITORIAL_ROUTES = [
  ...COMPETITOR_ARTICLES.map(({ path }) => path),
  ...FEATURE_GUIDES.map(({ path }) => path),
] as const;

export function isEditorialIndexable(language: SupportedLanguage): language is EditorialLanguage {
  return (EDITORIAL_INDEXABLE_LOCALES as readonly string[]).includes(language);
}

export function getEditorialCanonicalLanguage(language: SupportedLanguage): EditorialLanguage {
  return isEditorialIndexable(language) ? language : 'en';
}

export function buildEditorialLanguages(path: string, indexable = true): Record<string, string | null> {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return {
    ...Object.fromEntries(supportedLanguages.map((language) => [
      language,
      indexable && (language === 'en' || language === 'fr') ? `/${language}${normalized}` : null,
    ])),
    'x-default': indexable ? `/en${normalized}` : null,
  };
}

export function getCompetitorArticle(slug: string): CompetitorArticleDefinition | undefined {
  return COMPETITOR_ARTICLES.find((article) => (
    article.slug === slug || article.path.split('/').filter(Boolean).at(-1) === slug
  ));
}

export function getFeatureGuide(slug: string): FeatureGuideDefinition | undefined {
  return FEATURE_GUIDES.find((guide) => guide.slug === slug);
}

export function getEditorialDates(path: string): EditorialDateDefinition {
  const dates = (EDITORIAL_ARTICLE_DATES as Record<string, EditorialDateDefinition | undefined>)[path];
  if (!dates) {
    throw new Error(`Missing editorial dates for ${path}`);
  }
  return dates;
}
