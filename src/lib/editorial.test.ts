import { describe, expect, it } from 'vitest';

import {
  COMPETITOR_ARTICLES,
  COMPARISON_ROW_KEYS,
  EDITORIAL_ROUTES,
  FEATURE_GUIDES,
  GUIDE_EVIDENCE_ROW_KEYS,
  buildEditorialLanguages,
  getCompetitorArticle,
  getEditorialDates,
  getFeatureGuide,
  isEditorialIndexable,
} from './editorial';
import de from './i18n/de';
import en from './i18n/en';
import es from './i18n/es';
import fr from './i18n/fr';
import itLocale from './i18n/it';
import ja from './i18n/ja';
import ko from './i18n/ko';
import zh from './i18n/zh';

const localizedCollectionGuides: Array<Record<string, string>> = [
  en.translation.collection_guide,
  fr.translation.collection_guide,
  es.translation.collection_guide,
  de.translation.collection_guide,
  itLocale.translation.collection_guide,
  ja.translation.collection_guide,
  ko.translation.collection_guide,
  zh.translation.collection_guide,
];

const localizedAccountBoundaries = [
  { about: en.translation.about, collection: en.translation.collection_guide, terms: ['personal collection', 'account', 'sync'] },
  { about: fr.translation.about, collection: fr.translation.collection_guide, terms: ['collection personnelle', 'compte', 'synchronisation'] },
  { about: es.translation.about, collection: es.translation.collection_guide, terms: ['colección personal', 'cuenta', 'sincronización'] },
  { about: de.translation.about, collection: de.translation.collection_guide, terms: ['persönlich', 'konto', 'synchron'] },
  { about: itLocale.translation.about, collection: itLocale.translation.collection_guide, terms: ['collezione personale', 'account', 'sincronizzazione'] },
  { about: ja.translation.about, collection: ja.translation.collection_guide, terms: ['個人コレクション', 'アカウント', '同期'] },
  { about: ko.translation.about, collection: ko.translation.collection_guide, terms: ['개인 컬렉션', '계정', '동기화'] },
  { about: zh.translation.about, collection: zh.translation.collection_guide, terms: ['个人收藏', '账户', '同步'] },
];

const optionalCollectionWording = /local[- ]first|optional|optionnel|facultati(?:f|ve|va)|opcional|opzionale|任意|선택.?사항|可选/i;

const collectionGuideMatrixKeys = [
  'matrix_title',
  'matrix_intro',
  'matrix_criterion',
  'matrix_lunidex',
  'matrix_catalog_value',
  'matrix_ownership_value',
  'matrix_progress_value',
  'matrix_sync_value',
  'matrix_scanner_label',
  'matrix_scanner_value',
  'matrix_market_label',
  'matrix_market_value',
  'matrix_platform_label',
  'matrix_platform_value',
  'cta_workspace',
  'cta_collectr',
  'cta_pokellector',
  'cta_cardzia',
] as const;

const collectionGuideFactKeys = [
  'manual_title',
  'manual_intro',
  'manual_step1',
  'manual_step2',
  'manual_step3',
  'manual_step4',
  'manual_step5',
  'tool_choice_title',
  'tool_choice_intro',
  'tool_choice_manual',
  'tool_choice_lunidex',
  'tool_choice_scanner',
  'tool_choice_dex_link',
  'tool_choice_cardzia_link',
  'tool_choice_or',
  'source_dex',
  'source_cardzia',
  'facts_title',
  'facts_intro',
  'fact_free_title',
  'fact_free_body',
  'fact_start_title',
  'fact_start_body',
  'fact_offline_title',
  'fact_offline_body',
  'fact_sync_title',
  'fact_sync_body',
  'fact_platform_title',
  'fact_platform_body',
] as const;

const competitorRequiredFields = [
  'name',
  'nav_label',
  'heading',
  'meta_title',
  'meta_description',
  'intro',
  'answer',
  'scope',
  'shared',
  'difference',
  'fit',
  'faq_q1',
  'faq_a1',
  'faq_q2',
  'faq_a2',
] as const;

describe('editorial SEO registry', () => {
  it('registers the value guide and Cardmarket comparison with evidence metadata', () => {
    const valueGuide = getFeatureGuide('pokemon-card-collection-value');
    const cardmarket = getCompetitorArticle('cardmarket');

    expect(valueGuide).toMatchObject({
      path: '/guides/pokemon-card-collection-value',
      productPaths: ['/tcg', '/tcg/sealed/market', '/tcg/collection', '/tcg/sealed', '/faq'],
      evidenceRows: [...GUIDE_EVIDENCE_ROW_KEYS],
      faqCount: 4,
    });
    expect(valueGuide?.sources?.every((source) => source.url.startsWith('https://'))).toBe(true);
    expect(getFeatureGuide('organize-pokemon-card-collection')).toMatchObject({
      path: '/guides/organize-pokemon-card-collection',
      checklistCount: 6,
      hasExample: true,
    });
    expect(getEditorialDates('/guides/organize-pokemon-card-collection')).toEqual({
      publishedAt: '2026-09-28',
      updatedAt: '2026-09-28',
    });
    expect(cardmarket).toMatchObject({
      path: '/compare/lunidex-vs-cardmarket',
      productPath: '/tcg',
      comparisonRows: ['platform', 'scope', 'prices', 'cost'],
    });
    expect(cardmarket?.sources.length).toBeGreaterThan(0);
  });

  it('uses only source-supported comparison rows for each competitor', () => {
    const supportedRows: Record<string, string[]> = {
      pokecardex: ['platform', 'scope', 'scanner', 'prices', 'offline', 'accountSync', 'cost', 'wishlist'],
      zebradex: ['platform', 'scope', 'scanner', 'prices', 'accountSync', 'cost', 'wishlist'],
      collectr: ['platform', 'scope', 'scanner', 'prices', 'cost'],
      pokellector: ['platform', 'scope', 'pokedex'],
      cardzia: ['platform', 'scope', 'scanner', 'prices', 'cost'],
      cardmarket: ['platform', 'scope', 'prices', 'cost'],
      dex: ['platform', 'scope', 'scanner', 'prices', 'cost', 'wishlist', 'pokedex'],
    };

    for (const [slug, rows] of Object.entries(supportedRows)) {
      expect(getCompetitorArticle(slug)?.comparisonRows).toEqual(rows);
    }

    expect(COMPARISON_ROW_KEYS).toEqual([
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
    ]);
  });

  it('registers the new source-backed competitor pages', () => {
    for (const slug of ['pokellector', 'cardzia', 'dex']) {
      const article = getCompetitorArticle(slug);
      expect(article).toBeDefined();
      expect(article?.sources.length).toBeGreaterThan(0);
      expect(article?.sources.every((source) => source.url.startsWith('https://'))).toBe(true);
      expect(article?.comparisonRows?.length).toBeLessThan(COMPARISON_ROW_KEYS.length);
    }
  });

  it('dates and links the Dex comparison to its official product and scanner sources', () => {
    const article = getCompetitorArticle('dex');

    expect(article).toMatchObject({
      path: '/compare/lunidex-vs-dex',
      productPath: '/tcg',
      comparisonRows: ['platform', 'scope', 'scanner', 'prices', 'cost', 'wishlist', 'pokedex'],
      relatedPaths: ['/guides/pokemon-card-collection-tracker', '/guides/tcg-workspace-guide'],
    });
    expect(EDITORIAL_ROUTES).toContain('/compare/lunidex-vs-dex');
    expect(article?.sources).toEqual(expect.arrayContaining([
      { label: 'Dex official site (Dexbit)', url: 'https://dextcg.com/' },
      { label: 'Dex official card scanner help', url: 'https://dextcg.com/help/collection/scanning-your-cards' },
      { label: 'Dex official app availability', url: 'https://dextcg.com/help/getting-started/installing-dex' },
      { label: 'Dex Web and Android Early Access', url: 'https://dextcg.com/help/getting-started/dex-early-access-for-web-and-android' },
    ]));
    expect(article?.sources.every(({ url }) => url.startsWith('https://'))).toBe(true);
    expect(getEditorialDates('/compare/lunidex-vs-dex')).toEqual({
      publishedAt: '2026-10-05',
      updatedAt: '2026-12-21',
    });

    for (const copy of [en.translation.editorial.competitors.dex, fr.translation.editorial.competitors.dex]) {
      expect(copy.intro).toMatch(/December 21|21 décembre 2026/);
      expect(copy.matrix.platform.competitor).toMatch(/Early Access|accès anticipé/i);
      expect(copy.matrix.platform.competitor).toMatch(/not yet available|pas encore disponibles/i);
      expect(copy.matrix.limits.competitor).toMatch(/scan(?:ner)?/i);
    }
  });

  it('keeps editorial paths unique and dated', () => {
    const paths = COMPETITOR_ARTICLES.map((article) => article.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const path of [
      '/compare/lunidex-vs-pokecardex',
      '/compare/lunidex-vs-zebradex',
      '/compare/lunidex-vs-collectr',
      '/compare/lunidex-vs-dex',
    ]) {
      expect(getEditorialDates(path).updatedAt).toBe('2026-12-21');
    }
    expect(getEditorialDates('/compare/lunidex-vs-pokellector')).toEqual({
      publishedAt: '2026-09-14',
      updatedAt: '2026-09-14',
    });
    expect(getEditorialDates('/compare/lunidex-vs-cardzia')).toEqual({
      publishedAt: '2026-09-14',
      updatedAt: '2026-09-14',
    });
    expect(getEditorialDates('/guides/pokemon-card-collection-value')).toEqual({
      publishedAt: '2026-09-21',
      updatedAt: '2026-10-05',
    });
    expect(getEditorialDates('/guides/progress-account-guide')).toEqual({
      publishedAt: '2026-08-22',
      updatedAt: '2026-12-21',
    });
    expect(getEditorialDates('/compare/lunidex-vs-cardmarket')).toEqual({
      publishedAt: '2026-09-21',
      updatedAt: '2026-09-21',
    });
  });

  it('keeps the editorial locale policy explicit', () => {
    const path = '/compare/lunidex-vs-cardzia';
    expect(buildEditorialLanguages(path)).toEqual({
      en: '/en/compare/lunidex-vs-cardzia',
      fr: '/fr/compare/lunidex-vs-cardzia',
      es: null,
      de: null,
      it: null,
      ja: null,
      ko: null,
      zh: null,
      'x-default': '/en/compare/lunidex-vs-cardzia',
    });
    expect(buildEditorialLanguages(path, false)).toEqual({
      en: null,
      fr: null,
      es: null,
      de: null,
      it: null,
      ja: null,
      ko: null,
      zh: null,
      'x-default': null,
    });
    expect(isEditorialIndexable('en')).toBe(true);
    expect(isEditorialIndexable('fr')).toBe(true);
    expect(isEditorialIndexable('de')).toBe(false);
  });

  it('connects TCG comparisons to the collection intent hub', () => {
    for (const slug of ['pokecardex', 'zebradex', 'collectr', 'pokellector', 'cardzia']) {
      const article = getCompetitorArticle(slug);
      expect(article?.relatedPaths).toEqual([
        '/guides/pokemon-card-collection-tracker',
        '/guides/tcg-workspace-guide',
      ]);
    }

    expect(getCompetitorArticle('cardmarket')?.relatedPaths).toEqual([
      '/guides/pokemon-card-collection-tracker',
      '/guides/pokemon-card-collection-value',
      '/guides/tcg-workspace-guide',
    ]);
  });

  it('keeps the collection matrix complete in every supported locale', () => {
    for (const guide of localizedCollectionGuides) {
      for (const key of collectionGuideMatrixKeys) {
        expect(guide[key]).toBeTruthy();
      }
      for (const key of collectionGuideFactKeys) {
        expect(guide[key]).toBeTruthy();
      }
    }

    expect(getEditorialDates('/guides/pokemon-card-collection-tracker').updatedAt).toBe('2026-12-21');
  });

  it('states in all eight locales that personal collection use needs an account and available sync', () => {
    for (const locale of localizedAccountBoundaries) {
      const collectionCopy = `${locale.collection.fact_sync_title} ${locale.collection.fact_sync_body}`;
      expect(collectionCopy).not.toMatch(optionalCollectionWording);
      expect(locale.about.boundaries_title).not.toMatch(optionalCollectionWording);
      expect(locale.about.boundaries_body).not.toMatch(optionalCollectionWording);
      expect(locale.about.boundaries_body).toContain('lunidex.app');
      expect(locale.about.boundaries_body).toContain('Ludex');

      for (const term of locale.terms) {
        expect(collectionCopy.toLocaleLowerCase()).toContain(term.toLocaleLowerCase());
      }
    }
  });

  it('adds installation steps and a reproducible example to the account and value guides', () => {
    const accountGuide = getFeatureGuide('progress-account-guide');
    const valueGuide = getFeatureGuide('pokemon-card-collection-value');

    expect(accountGuide?.hasPwaInstallInstructions).toBe(true);
    expect(accountGuide?.sources?.map(({ url }) => url)).toEqual([
      'https://support.apple.com/en-lamr/guide/iphone/iphea86e5236/ios',
      'https://web.dev/learn/pwa/installation?hl=en',
    ]);
    expect(valueGuide?.hasExample).toBe(true);

    for (const locale of [en.translation, fr.translation]) {
      const accountCopy = locale.editorial.guides.progress_account;
      const valueCopy = locale.editorial.guides.pokemon_card_collection_value;
      for (const field of ['install_title', 'install_intro', 'install_ios', 'install_android', 'install_desktop', 'install_note']) {
        expect(accountCopy[field as keyof typeof accountCopy]).toBeTruthy();
      }
      expect(valueCopy.example_title).toBeTruthy();
      expect(valueCopy.example).toBeTruthy();
      expect(valueCopy.example).toMatch(/1\.50|1,50/);
      expect(valueCopy.example).toMatch(/3\.00|3,00/);
    }
  });

  it('dates the generic intent guides and links the TCG guide to the collection hub', () => {
    for (const path of [
      '/guides/pokemon-reference-guide',
      '/guides/team-tools-guide',
      '/guides/tcg-workspace-guide',
    ]) {
      expect(getEditorialDates(path).updatedAt).toBe(path === '/guides/tcg-workspace-guide' ? '2026-09-14' : '2026-09-21');
    }

    expect(FEATURE_GUIDES.find((guide) => guide.slug === 'tcg-workspace-guide')?.relatedPaths).toEqual([
      '/guides/pokemon-card-collection-tracker',
    ]);
  });

  it('keeps English and French competitor copy complete', () => {
    const localeCompetitors = [
      en.translation.editorial.competitors,
      fr.translation.editorial.competitors,
    ] as unknown as Array<Record<string, Record<string, unknown>>>;

    for (const competitors of localeCompetitors) {
      for (const article of COMPETITOR_ARTICLES) {
        const copy = competitors[article.slug.replaceAll('-', '_')];
        expect(copy).toBeDefined();

        for (const field of competitorRequiredFields) {
          expect(copy?.[field]).toEqual(expect.any(String));
          expect(String(copy?.[field] ?? '').trim()).not.toBe('');
        }

        if (article.comparisonRows) {
          const matrix = copy?.matrix as Record<string, Record<string, unknown>> | undefined;
          expect(matrix).toBeDefined();
          for (const row of COMPARISON_ROW_KEYS) {
            expect(matrix?.[row]?.label).toEqual(expect.any(String));
            expect(matrix?.[row]?.lunidex).toEqual(expect.any(String));
            expect(matrix?.[row]?.competitor).toEqual(expect.any(String));
          }
        }
      }
    }

    for (const locale of localeCompetitors) {
      for (const slug of ['pokellector', 'cardzia']) {
        expect(locale[slug]?.faq_q1).toEqual(expect.any(String));
        expect(locale[slug]?.faq_a1).toEqual(expect.any(String));
        expect(locale[slug]?.faq_q2).toEqual(expect.any(String));
        expect(locale[slug]?.faq_a2).toEqual(expect.any(String));
      }
    }
  });

  it('keeps the value guide copy complete in English and French', () => {
    const locales = [en.translation.editorial.guides.pokemon_card_collection_value,
      fr.translation.editorial.guides.pokemon_card_collection_value] as Array<Record<string, unknown>>;

    for (const copy of locales) {
      for (const field of [
        'nav_label', 'heading', 'meta_title', 'meta_description', 'intro', 'answer', 'scope',
        'step1', 'step2', 'step3', 'step4', 'limits',
        'faq_q1', 'faq_a1', 'faq_q2', 'faq_a2', 'faq_q3', 'faq_a3', 'faq_q4', 'faq_a4',
        'evidence_title', 'evidence_intro',
        'evidence_card_estimate_label', 'evidence_card_estimate_value',
        'evidence_sealed_portfolio_label', 'evidence_sealed_portfolio_value',
        'evidence_price_history_label', 'evidence_price_history_value',
        'evidence_source_freshness_label', 'evidence_source_freshness_value',
        'evidence_market_limits_label', 'evidence_market_limits_value',
      ]) {
        expect(copy[field]).toEqual(expect.any(String));
        expect(String(copy[field] ?? '').trim()).not.toBe('');
      }
    }
  });
});
