import type { Metadata } from 'next';
import { getServerT, getServerLanguage } from '@/lib/server-i18n';
import { buildBreadcrumbJsonLd, buildSubpathLanguages, buildWebPageJsonLd, DEFAULT_OG_IMAGE } from '@/lib/seo';
import { serializeJsonLd } from '@/lib/json-ld';
import { languageToOpenGraphLocale } from '@/lib/languages';
import { SITE_NAME } from '@/lib/site';
import Header from '@/components/layout/Header';
import { BreedingPageClient } from './BreedingPageClient';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const title = t('breeding.meta_title') || 'Breeding Calculator';
  const description = t('breeding.meta_description') || 'Calculate IV inheritance probability, egg moves, and optimal breeding chains for any Pokémon. Gen 6+ Destiny Knot & Everstone mechanics.';
  return {
    title,
    description,
    alternates: {
      canonical: `/${lang}/breeding`,
      languages: buildSubpathLanguages('/breeding'),
    },
    openGraph: {
      title,
      description,
      url: `/${lang}/breeding`,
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

type SearchParamValue = string | string[] | undefined;

interface Props {
  searchParams: Promise<{ pokemon?: SearchParamValue; tab?: SearchParamValue }>;
}

function firstSearchParam(value: SearchParamValue): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function BreedingPage({ searchParams }: Props) {
  const [t, lang, resolvedSearchParams] = await Promise.all([
    getServerT(),
    getServerLanguage(),
    searchParams,
  ]);
  const initialPokemon = firstSearchParam(resolvedSearchParams.pokemon);
  const initialTab = firstSearchParam(resolvedSearchParams.tab);

  const pageTitle = t('breeding.meta_title') || 'Breeding Calculator';
  const pageDescription = t('breeding.meta_description') || 'Calculate IV inheritance probability, egg moves, and optimal breeding chains for any Pokémon. Gen 6+ Destiny Knot & Everstone mechanics.';
  const breadcrumb = buildBreadcrumbJsonLd(
    [
      { name: SITE_NAME, path: '/' },
      { name: pageTitle, path: '/breeding' },
    ],
    lang,
  );
  const webPage = buildWebPageJsonLd({
    lang,
    path: `/${lang}/breeding`,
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
      <Header />
      <main className="min-h-dvh page-shell--header-offset pb-16 px-4 md:px-6">
        <div className="max-w-4xl mx-auto">
          <BreedingPageClient initialPokemon={initialPokemon} initialTab={initialTab} />
        </div>
      </main>
    </>
  );
}
