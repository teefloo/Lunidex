import type { Metadata } from 'next';
import DeckBuilderClient from './DeckBuilderClient';
import { getServerT, getServerLanguage } from '@/lib/server-i18n';
import { buildBreadcrumbJsonLd, buildSubpathLanguages, buildWebPageJsonLd, DEFAULT_OG_IMAGE } from '@/lib/seo';
import { serializeJsonLd } from '@/lib/json-ld';
import { languageToOpenGraphLocale } from '@/lib/languages';
import { SITE_NAME } from '@/lib/site';

export const revalidate = 3600;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const title = t('tcg.deck_builder.title', { defaultValue: 'Deck Builder' });
  const description = t('tcg.deck_builder.subtitle', { defaultValue: 'Build a 60-card Pokémon TCG deck (max 4 copies per card, except basic Energy)' });

  return {
    title,
    description,
    alternates: {
      canonical: `/${lang}/tcg/deck-builder`,
      languages: buildSubpathLanguages('/tcg/deck-builder'),
    },
    openGraph: {
      title,
      description,
      url: `/${lang}/tcg/deck-builder`,
      type: 'website',
      locale: languageToOpenGraphLocale[lang],
      siteName: SITE_NAME,
      images: [DEFAULT_OG_IMAGE],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [DEFAULT_OG_IMAGE.url],
    },
  };
}

export default async function DeckBuilderPage() {
  const [t, lang] = await Promise.all([getServerT(), getServerLanguage()]);
  const pageTitle = t('tcg.deck_builder.title', { defaultValue: 'Deck Builder' });
  const pageDescription = t('tcg.deck_builder.subtitle', { defaultValue: 'Build a 60-card Pokémon TCG deck (max 4 copies per card, except basic Energy)' });
  const breadcrumb = buildBreadcrumbJsonLd(
    [
      { name: SITE_NAME, path: '/' },
      { name: t('footer.navigation.tcg', { defaultValue: 'TCG' }), path: '/tcg' },
      { name: pageTitle, path: '/tcg/deck-builder' },
    ],
    lang,
  );
  const webPage = buildWebPageJsonLd({
    lang,
    path: `/${lang}/tcg/deck-builder`,
    name: pageTitle,
    description: pageDescription,
  });

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(webPage) }}
      />
      <DeckBuilderClient />
    </>
  );
}
