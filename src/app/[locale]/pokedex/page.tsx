import type { Metadata } from 'next';
import Link from 'next/link';
import Header from '@/components/layout/Header';
import PokemonList from '@/components/pokemon/PokemonList';
import ClientRecentlyViewed from '@/components/pokemon/ClientRecentlyViewed';
import PokedexHero from '@/components/pokemon/PokedexHero';
import PokemonOfTheDay from '@/components/pokemon/PokemonOfTheDay';
import { dehydrate, HydrationBoundary, QueryClient } from '@tanstack/react-query';
import { getPokemonListCached, getPokemonSummarySliceCached } from '@/lib/api/server-cache';
import { pokemonKeys } from '@/lib/api/keys';
import { SITE_NAME, SITE_URL } from '@/lib/site';
import { getServerTForLanguage } from '@/lib/server-i18n';
import { DEFAULT_OG_IMAGE, buildBreadcrumbJsonLd, buildSubpathLanguages, buildWebPageJsonLd, localeHref } from '@/lib/seo';
import { isSupportedLanguage, languageToOpenGraphLocale, type SupportedLanguage } from '@/lib/languages';
import { serializeJsonLd } from '@/lib/json-ld';
import { FEATURED_POKEMON } from '@/lib/pokemon-featured';
import { POKEDEX_DEFAULT_DISPLAY_COUNT } from '@/lib/pokemon-filter-url';
import { notFound } from 'next/navigation';

export const revalidate = 3600;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isSupportedLanguage(locale)) notFound();
  const language = locale;
  const t = getServerTForLanguage(language);
  const title = t('pokedex.meta_title');
  const description = t('pokedex.meta_description');

  return {
    title,
    description,
    alternates: {
      canonical: `/${language}/pokedex`,
      languages: buildSubpathLanguages('/pokedex'),
    },
    openGraph: {
      title, description, url: `/${language}/pokedex`, locale: languageToOpenGraphLocale[language], type: 'website', siteName: SITE_NAME,
      images: [{ ...DEFAULT_OG_IMAGE, alt: t('pokedex.og_alt') }],
    },
    twitter: {
      card: 'summary_large_image', title, description,
      images: [{ ...DEFAULT_OG_IMAGE, alt: t('pokedex.og_alt') }],
    },
  };
}

export default async function PokedexPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const queryClient = new QueryClient();
  const { locale } = await params;
  if (!isSupportedLanguage(locale)) notFound();
  const lang: SupportedLanguage = locale;
  const t = getServerTForLanguage(lang);
  const initialDisplayCount = POKEDEX_DEFAULT_DISPLAY_COUNT;
  const baseUrl = SITE_URL;
  const pokedexTitle = t('pokedex.title');

  // The page shell should remain usable when either upstream PokéAPI service
  // is temporarily unavailable. React Query will retry these requests in the
  // browser; a rejected server prefetch must not turn the whole route into a
  // navigation-level error page.
  await Promise.allSettled([
    queryClient.prefetchInfiniteQuery({
      queryKey: pokemonKeys.lists(),
      queryFn: ({ pageParam = 0 }) => getPokemonListCached(pageParam),
      initialPageParam: 0,
    }),
    queryClient.prefetchQuery({
      queryKey: pokemonKeys.summarySlice(0, 80),
      queryFn: () => getPokemonSummarySliceCached(80, 0),
    }),
  ]);
  const featuredPokemon = FEATURED_POKEMON.map((pokemon) => ({
    ...pokemon,
    displayName: t(`pokedex_page.featured_pokemon.${pokemon.slug}`, {
      defaultValue: pokemon.slug.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' '),
    }),
  }));

  const itemListJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    '@id': `${baseUrl}/${lang}/pokedex#pokedex-list`,
    name: t('pokedex.item_list_name'),
    description: t('pokedex.item_list_description'),
    url: `${baseUrl}/${lang}/pokedex`,
    itemListOrder: 'https://schema.org/ItemListOrderAscending',
    itemListElement: featuredPokemon.map((pokemon, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: pokemon.displayName,
      url: `${baseUrl}/${lang}/pokemon/${pokemon.slug}`,
      image: `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${pokemon.id}.png`,
    })),
  };

  const webPageJsonLd = buildWebPageJsonLd({
    lang,
    path: `/${lang}/pokedex`,
    name: pokedexTitle,
    description: t('pokedex.meta_description'),
    about: pokedexTitle,
    keywords: t('pokedex.meta_title'),
  });
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: t('common.home', { defaultValue: 'Lunidex' }), path: '/' },
    { name: pokedexTitle, path: '/pokedex' },
  ], lang);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <script id="pokedex-item-list-jsonld" type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(itemListJsonLd) }} />
      <script id="pokedex-webpage-jsonld" type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(webPageJsonLd) }} />
      <script id="pokedex-breadcrumb-jsonld" type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />
      <div className="app-page pokedex-redesign">
        <Header />
        <main className="pokedex-redesign-main relative z-10 pt-28 pb-8 md:pt-32">
          <PokedexHero lang={lang} />
          <nav className="pokedex-guide-link mx-auto mt-4 flex w-full max-w-7xl flex-wrap items-center gap-x-6 gap-y-1 px-5 md:px-8" aria-label={t('lunidex_home.guide_reference_label')}>
            <Link href={localeHref('/guides/pokemon-reference-guide', lang)} className="inline-flex min-h-11 items-center font-bold text-primary underline decoration-primary/30 underline-offset-4 hover:decoration-primary">
              {t('lunidex_home.guide_reference_label')} <span aria-hidden="true" className="ml-1">↗</span>
            </Link>
            <Link href={localeHref('/types', lang)} className="inline-flex min-h-11 items-center font-bold text-primary underline decoration-primary/30 underline-offset-4 hover:decoration-primary">
              {t('nav.types')}
            </Link>
            <Link href={localeHref('/team', lang)} className="inline-flex min-h-11 items-center font-bold text-primary underline decoration-primary/30 underline-offset-4 hover:decoration-primary">
              {t('nav.team')}
            </Link>
          </nav>
          {lang === 'en' || lang === 'fr' ? (
            <section className="mx-auto mt-6 w-full max-w-7xl px-5 md:px-8" aria-labelledby="pokedex-editorial-title">
              <h2 id="pokedex-editorial-title" className="text-xl font-black tracking-tight sm:text-2xl">{t('pokedex.editorial_heading')}</h2>
              <p className="mt-2 max-w-4xl text-sm leading-7 text-foreground/70">{t('pokedex.editorial_body')}</p>
            </section>
          ) : null}
          <PokemonList initialDisplayCount={initialDisplayCount} />
          <PokemonOfTheDay lang={lang} />
          <ClientRecentlyViewed />
        </main>
      </div>
    </HydrationBoundary>
  );
}
