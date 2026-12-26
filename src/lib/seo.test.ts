import { describe, expect, it } from 'vitest';

import {
  buildArticleJsonLd,
  buildCreatorJsonLd,
  buildOrganizationJsonLd,
  buildPageOgImageUrl,
  buildSocialMetadata,
  stripBrandSuffix,
} from './seo';

describe('SEO entity graph', () => {
  it('exposes the verified Lunidex creator and connects the organization', () => {
    const creator = buildCreatorJsonLd();
    const organization = buildOrganizationJsonLd();

    expect(creator).toMatchObject({
      '@type': 'Person',
      '@id': 'https://lunidex.app/#person-esteban-deloge',
      name: 'Esteban Deloge',
      sameAs: ['https://github.com/teefloo'],
    });
    expect(organization).toMatchObject({
      founder: { '@id': 'https://lunidex.app/#person-esteban-deloge' },
    });
  });

  it('attributes editorial articles to the visible Lunidex editorial signature', () => {
    const article = buildArticleJsonLd({
      lang: 'en',
      path: '/en/guides/example',
      name: 'Example guide',
      headline: 'Example guide',
      description: 'Example description',
      datePublished: '2026-09-21',
      dateModified: '2026-09-21',
    });

    expect(article.author).toEqual({ '@id': 'https://lunidex.app/#organization' });
    expect(article.publisher).toEqual({ '@id': 'https://lunidex.app/#organization' });
  });
});

describe('stripBrandSuffix', () => {
  it('strips pipe, em-dash, and hyphen brand suffixes case-insensitively', () => {
    expect(stripBrandSuffix('Pokédex | Lunidex')).toBe('Pokédex');
    expect(stripBrandSuffix('Team Builder — lunidex')).toBe('Team Builder');
    expect(stripBrandSuffix('TCG Checklist - LUNIDEX  ')).toBe('TCG Checklist');
  });

  it('leaves unrelated suffixes untouched', () => {
    expect(stripBrandSuffix('Lunidex Guides | Pokémon')).toBe('Lunidex Guides | Pokémon');
    expect(stripBrandSuffix('Pikachu #025')).toBe('Pikachu #025');
  });
});

describe('buildPageOgImageUrl', () => {
  it('builds a parameterized OG image URL with stripped brand suffix and truncation', () => {
    const url = new URL(
      buildPageOgImageUrl({
        variant: 'guide',
        title: `${'A'.repeat(130)} | Lunidex`,
        subtitle: 'B'.repeat(180),
        badge: 'C'.repeat(60),
        lang: 'fr',
      }),
    );

    expect(url.origin).toBe('https://lunidex.app');
    expect(url.pathname).toBe('/api/og/page');
    expect(url.searchParams.get('variant')).toBe('guide');
    expect(url.searchParams.get('lang')).toBe('fr');

    const titleParam = url.searchParams.get('title') ?? '';
    expect(titleParam).not.toMatch(/lunidex/i);
    expect(Array.from(titleParam).length).toBeLessThanOrEqual(110);
    expect(titleParam.endsWith('…')).toBe(true);

    const subtitleParam = url.searchParams.get('subtitle') ?? '';
    expect(Array.from(subtitleParam).length).toBeLessThanOrEqual(150);
    expect(subtitleParam.endsWith('…')).toBe(true);

    const badgeParam = url.searchParams.get('badge') ?? '';
    expect(Array.from(badgeParam).length).toBeLessThanOrEqual(40);
    expect(badgeParam.endsWith('…')).toBe(true);
  });
});

describe('buildSocialMetadata', () => {
  it('builds absolute website Open Graph and Twitter metadata with underscore locales', () => {
    const frMeta = buildSocialMetadata({
      lang: 'fr',
      path: '/fr/pokedex',
      title: 'Pokédex | Lunidex',
      description: 'Browse all Pokémon.',
      image: '/og/custom.png',
    });

    expect(frMeta.openGraph).toMatchObject({
      type: 'website',
      title: 'Pokédex',
      description: 'Browse all Pokémon.',
      url: 'https://lunidex.app/fr/pokedex',
      siteName: 'Lunidex',
      locale: 'fr_FR',
      images: [
        {
          url: 'https://lunidex.app/og/custom.png',
          width: 1200,
          height: 630,
          alt: 'Pokédex',
        },
      ],
    });
    expect(frMeta.twitter).toMatchObject({
      card: 'summary_large_image',
      title: 'Pokédex',
      description: 'Browse all Pokémon.',
      images: [{ url: 'https://lunidex.app/og/custom.png', alt: 'Pokédex' }],
    });

    const enMeta = buildSocialMetadata({
      lang: 'en',
      path: '/en',
      title: 'Home',
      description: 'Home desc',
    });
    expect(enMeta.openGraph.locale).toBe('en_US');

    const jaMeta = buildSocialMetadata({
      lang: 'ja',
      path: '/ja',
      title: 'ホーム',
      description: '説明',
    });
    expect(jaMeta.openGraph.locale).toBe('ja_JP');
  });

  it('includes article fields when type is article', () => {
    const meta = buildSocialMetadata({
      lang: 'en',
      path: '/en/guides/shiny-hunting',
      title: 'Shiny Hunting Guide — Lunidex',
      description: 'How to hunt shiny Pokémon.',
      type: 'article',
      publishedTime: '2026-01-10',
      modifiedTime: '2026-02-15',
      section: 'Guides',
      authors: ['Lunidex'],
      tags: ['shiny', 'guide'],
    });

    expect(meta.openGraph).toMatchObject({
      type: 'article',
      title: 'Shiny Hunting Guide',
      publishedTime: '2026-01-10',
      modifiedTime: '2026-02-15',
      section: 'Guides',
      authors: ['Lunidex'],
      tags: ['shiny', 'guide'],
    });
  });

  it('sets profile type when type is profile', () => {
    const meta = buildSocialMetadata({
      lang: 'en',
      path: '/en/u/ash',
      title: 'Ash',
      description: 'Trainer profile.',
      type: 'profile',
    });

    expect(meta.openGraph).toMatchObject({
      type: 'profile',
      url: 'https://lunidex.app/en/u/ash',
    });
  });
});
