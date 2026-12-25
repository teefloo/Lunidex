import type { Metadata } from 'next';
import { dehydrate, HydrationBoundary, QueryClient } from '@tanstack/react-query';
import AbilitiesPageClient from './AbilitiesPageClient';
import { getServerT, getServerLanguage } from '@/lib/server-i18n';
import { buildBreadcrumbJsonLd, buildSubpathLanguages, buildWebPageJsonLd, DEFAULT_OG_IMAGE } from '@/lib/seo';
import { serializeJsonLd } from '@/lib/json-ld';
import { SITE_NAME } from '@/lib/site';
import { getInitialAbilitiesCached } from '@/lib/api/server-cache';
import { languageToOpenGraphLocale, languageToPokemonLanguageId } from '@/lib/languages';
import { ServerIndexLinks } from '@/components/seo/ServerIndexLinks';

export const revalidate = 3600;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const title = t('abilities_page.title');
  const description = t('abilities_page.subtitle');

  return {
    title,
    description,
    alternates: {
      canonical: `/${lang}/abilities`,
      languages: buildSubpathLanguages('/abilities'),
    },
    openGraph: {
      title,
      description,
      url: `/${lang}/abilities`,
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

export default async function AbilitiesPage() {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const initialLanguageId = languageToPokemonLanguageId[lang];
  const initialAbilities = await getInitialAbilitiesCached(initialLanguageId)
    .catch(() => []);
  const queryClient = new QueryClient();
  // This bounded server preview must not mark the complete catalog fresh.
  queryClient.setQueryData(['abilities', initialLanguageId], initialAbilities, { updatedAt: 0 });

  const pageTitle = t('abilities_page.title', { defaultValue: 'Abilities' });
  const pageDescription = t('abilities_page.subtitle');
  const breadcrumb = buildBreadcrumbJsonLd(
    [
      { name: SITE_NAME, path: '/' },
      { name: pageTitle, path: '/abilities' },
    ],
    lang,
  );
  const webPage = buildWebPageJsonLd({
    lang,
    path: `/${lang}/abilities`,
    name: pageTitle,
    description: pageDescription,
  });

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(webPage) }}
      />
      <AbilitiesPageClient initialAbilities={initialAbilities} />
      <ServerIndexLinks
        title={pageTitle}
        links={initialAbilities.slice(0, 12).map((ability) => ({
          href: `/${lang}/abilities/${ability.name}`,
          label: ability.pokemon_v2_abilitynames?.[0]?.name || ability.name,
        }))}
      />
    </HydrationBoundary>
  );
}
