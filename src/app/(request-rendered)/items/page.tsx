import type { Metadata } from 'next';
import { dehydrate, HydrationBoundary, QueryClient } from '@tanstack/react-query';
import ItemsPageClient from './ItemsPageClient';
import { getServerT, getServerLanguage } from '@/lib/server-i18n';
import { buildBreadcrumbJsonLd, buildSubpathLanguages, buildWebPageJsonLd, DEFAULT_OG_IMAGE } from '@/lib/seo';
import { serializeJsonLd } from '@/lib/json-ld';
import { SITE_NAME } from '@/lib/site';
import { getInitialItemsCached } from '@/lib/api/server-cache';
import { languageToOpenGraphLocale, languageToPokemonLanguageId } from '@/lib/languages';
import { ServerIndexLinks } from '@/components/seo/ServerIndexLinks';

export const revalidate = 3600;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const title = t('items_page.title', { defaultValue: 'Items' });
  const description = t('items_page.subtitle', { defaultValue: 'Browse held items, berries, evolution stones, and more' });

  return {
    title,
    description,
    alternates: {
      canonical: `/${lang}/items`,
      languages: buildSubpathLanguages('/items'),
    },
    openGraph: {
      title,
      description,
      url: `/${lang}/items`,
      locale: languageToOpenGraphLocale[lang],
      siteName: SITE_NAME,
      images: [DEFAULT_OG_IMAGE],
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [DEFAULT_OG_IMAGE.url],
    },
  };
}

export default async function ItemsPage() {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const initialLanguageId = languageToPokemonLanguageId[lang];
  const initialItems = await getInitialItemsCached(initialLanguageId)
    .catch(() => []);
  const queryClient = new QueryClient();
  // This bounded server preview must not mark the complete catalog fresh.
  queryClient.setQueryData(['items', initialLanguageId], initialItems, { updatedAt: 0 });

  const pageTitle = t('items_page.title', { defaultValue: 'Items' });
  const pageDescription = t('items_page.subtitle', { defaultValue: 'Browse held items, berries, evolution stones, and more' });
  const breadcrumb = buildBreadcrumbJsonLd(
    [
      { name: SITE_NAME, path: '/' },
      { name: pageTitle, path: '/items' },
    ],
    lang,
  );
  const webPage = buildWebPageJsonLd({
    lang,
    path: `/${lang}/items`,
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
      <ItemsPageClient initialItems={initialItems} />
      <ServerIndexLinks
        title={pageTitle}
        links={initialItems.slice(0, 12).map((item) => ({
          href: `/${lang}/items/${item.name}`,
          label: item.pokemon_v2_itemnames?.[0]?.name || item.name,
        }))}
      />
    </HydrationBoundary>
  );
}
