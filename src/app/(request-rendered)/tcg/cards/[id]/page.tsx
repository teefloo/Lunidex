import type { Metadata } from 'next';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { getTCGCardPageDetailCached } from '@/lib/api/server-cache';
import { SITE_URL } from '@/lib/site';
import { TCGCardDetailRoute } from '@/components/tcg/TCGCardDetailRoute';
import { Breadcrumbs } from '@/components/layout/Breadcrumbs';
import Header from '@/components/layout/Header';
import { getServerLanguage, getServerT } from '@/lib/server-i18n';
import { supportedLanguages } from '@/lib/languages';
import { serializeJsonLd } from '@/lib/json-ld';
import { normalizeTCGCardLanguage, type TCGCardLanguage } from '@/lib/tcg-language';
import { buildTCGDetailPath, getTCGCardMetaDescriptionKey, PUBLIC_TCG_CARD_ROBOTS } from '@/lib/tcg-seo';
import { normalizeNavigationPath } from '@/lib/navigation-registry';

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function getCardReturnHref(
  query: Awaited<PageProps['searchParams']>,
  language: string,
): string | undefined {
  const value = query.from;
  const from = Array.isArray(value) ? value[0] : value;
  if (from && from.startsWith('/') && !from.startsWith('//')) {
    try {
      const base = new URL('https://lunidex.invalid');
      const target = new URL(from, base);
      const path = normalizeNavigationPath(target.pathname);
      if (target.origin === base.origin && path.startsWith('/tcg') && !path.startsWith('/tcg/cards/')) {
        return `/${language}${path}${target.search}`;
      }
    } catch {
      // Ignore malformed return paths and fall back to the card's set.
    }
  }

  const hasCatalogState = ['q', 'set', 'view', 'sortBy', 'sortOrder'].some((key) => query[key] !== undefined);
  if (!hasCatalogState) return undefined;
  const params = new URLSearchParams();
  for (const [key, rawValue] of Object.entries(query)) {
    if (key === 'from') continue;
    if (Array.isArray(rawValue)) {
      rawValue.forEach((item) => params.append(key, item));
    } else if (rawValue !== undefined) {
      params.set(key, rawValue);
    }
  }
  return `/${language}/tcg${params.size > 0 ? `?${params.toString()}` : ''}`;
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const currentLang = await getServerLanguage();
  const query = await searchParams;
  const requestedTcgLanguage = Array.isArray(query.tcgLang) ? query.tcgLang[0] : query.tcgLang;
  const tcgLanguage = normalizeTCGCardLanguage(requestedTcgLanguage, 'en') as TCGCardLanguage;
  const canonicalLanguage = currentLang;
  const t = await getServerT();
  const card = await getPageCard(id, tcgLanguage);

  if (!card) {
    notFound();
  }

  const setName = card.set?.name ?? '';
  const rarity = card.rarity ?? '';
  const title = t('tcg.card_meta_title', {
    name: card.name,
    set: setName || t('tcg.unknown', { defaultValue: 'TCG' }),
  });
  const description = t(
    getTCGCardMetaDescriptionKey(rarity),
    {
      name: card.name,
      rarity,
      set: setName || t('tcg.unknown', { defaultValue: 'TCG' }),
      hp: card.hp ?? '?',
    },
  );
  // Dynamic Soft Pixel OG image (card art + name + rarity), localized via ?lang=.
  const encodedCardId = encodeURIComponent(id);
  const canonicalPath = buildTCGDetailPath('cards', id, tcgLanguage);
  const ogImage = `${SITE_URL}/api/og/tcg-card?id=${encodedCardId}&lang=${tcgLanguage}`;
  const indexableLanguages = supportedLanguages;
  const languages = Object.fromEntries(
    indexableLanguages.map((language) => [language, `/${language}${canonicalPath}`]),
  );

  return {
    // Bundled titles already carry the "| Lunidex" suffix; absolute prevents
    // the root layout template from appending a second one.
    title: { absolute: title },
    description,
    robots: PUBLIC_TCG_CARD_ROBOTS,
    alternates: {
      canonical: `/${canonicalLanguage}${canonicalPath}`,
      languages: { ...languages, 'x-default': `/en${canonicalPath}` },
    },
    openGraph: {
      title,
      description,
      url: `/${canonicalLanguage}${canonicalPath}`,
      type: 'website',
      images: [{ url: ogImage, width: 1200, height: 630, alt: card.name }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [ogImage],
    },
  };
}

export default async function TCGCardPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const currentLang = await getServerLanguage();
  const query = await searchParams;
  const requestedTcgLanguage = Array.isArray(query.tcgLang) ? query.tcgLang[0] : query.tcgLang;
  const tcgLanguage = normalizeTCGCardLanguage(requestedTcgLanguage, 'en') as TCGCardLanguage;
  const canonicalLanguage = currentLang;
  const t = await getServerT();
  const card = await getPageCard(id, tcgLanguage);
  if (!card) notFound();

  const setName = card.set?.name ?? '';
  const setId = card.set?.id ?? '';
  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: t('common.home', { defaultValue: 'Lunidex' }), item: `${SITE_URL}/${currentLang}` },
      { '@type': 'ListItem', position: 2, name: t('tcg.page_heading', { defaultValue: 'TCG Catalog' }), item: `${SITE_URL}/${currentLang}/tcg` },
      ...(setId ? [{ '@type': 'ListItem', position: 3, name: setName, item: `${SITE_URL}/${canonicalLanguage}${buildTCGDetailPath('sets', setId, tcgLanguage)}` }] : []),
      { '@type': 'ListItem', position: setId ? 4 : 3, name: card.name, item: `${SITE_URL}/${canonicalLanguage}${buildTCGDetailPath('cards', card.id, tcgLanguage)}` },
    ],
  };

  return (
    <>
      <Header />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbJsonLd) }}
      />
      <Breadcrumbs
        items={[
          { label: t('common.home', { defaultValue: 'Home' }), href: `/${currentLang}` },
          { label: t('tcg.page_heading', { defaultValue: 'TCG Catalog' }), href: `/${currentLang}/tcg?tcgLang=${encodeURIComponent(tcgLanguage)}` },
          ...(setId ? [{ label: setName, href: `/${currentLang}/tcg/sets/${encodeURIComponent(setId)}?tcgLang=${encodeURIComponent(tcgLanguage)}` }] : []),
          { label: card.name },
        ]}
        homeLabel={t('common.home', { defaultValue: 'Home' })}
      />
      <TCGCardDetailRoute card={card} tcgLanguage={tcgLanguage} returnHref={getCardReturnHref(query, currentLang)} />
    </>
  );
}

const getPageCard = cache(getTCGCardPageDetailCached);
