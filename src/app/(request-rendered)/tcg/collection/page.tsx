import { cookies } from 'next/headers';
import { getCollectionSetCatalogCached } from '@/lib/api/server-cache';
import { getServerLanguage, getServerT } from '@/lib/server-i18n';
import { buildBreadcrumbJsonLd } from '@/lib/seo';
import { serializeJsonLd } from '@/lib/json-ld';
import { resolveRequestedTCGCardLanguage, TCG_BROWSE_LANGUAGE_COOKIE } from '@/lib/tcg-language';
import { TCGCollectionPage } from './TCGCollectionPage';

export default async function CollectionPage() {
  const [lang, t, cookieStore] = await Promise.all([
    getServerLanguage(),
    getServerT(),
    cookies(),
  ]);
  const initialCatalogLanguage =
    resolveRequestedTCGCardLanguage(cookieStore.get(TCG_BROWSE_LANGUAGE_COOKIE)?.value)
    ?? resolveRequestedTCGCardLanguage(lang)
    ?? 'en';
  const initialCatalog = await getCollectionSetCatalogCached(initialCatalogLanguage).catch(() => []);
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: t('common.home', { defaultValue: 'Lunidex' }), path: '/' },
    { name: t('tcg.page_heading', { defaultValue: 'TCG Catalog' }), path: '/tcg' },
    { name: t('tcg.collection_title', { defaultValue: 'Collection' }), path: '/tcg/collection' },
  ], lang);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />
      <TCGCollectionPage initialCatalog={initialCatalog} initialCatalogLanguage={initialCatalogLanguage} />
    </>
  );
}
