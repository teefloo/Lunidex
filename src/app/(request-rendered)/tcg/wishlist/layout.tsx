import type { Metadata } from 'next';
import { getServerT, getServerLanguage } from '@/lib/server-i18n';
import { buildBreadcrumbJsonLd, buildPageOgImageUrl, buildSocialMetadata, buildSubpathLanguages } from '@/lib/seo';
import { serializeJsonLd } from '@/lib/json-ld';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const title = t('tcg.wishlist_title');
  const description = t('tcg.wishlist_title') + ' — ' + t('tcg.collection_subtitle');
  return {
    title,
    description,
    robots: {
      index: false,
      follow: true,
    },
    alternates: {
      canonical: `/${lang}/tcg/wishlist`,
      languages: buildSubpathLanguages('/tcg/wishlist'),
    },
    ...buildSocialMetadata({
      lang,
      path: `/${lang}/tcg/wishlist`,
      title,
      description,
      image: buildPageOgImageUrl({ variant: 'collection', title, subtitle: description, lang }),
    }),
  };
}

export default async function WishlistLayout({ children }: { children: React.ReactNode }) {
  const lang = await getServerLanguage();
  const t = await getServerT();
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: 'Lunidex', path: '/' },
    { name: 'TCG', path: '/tcg' },
    { name: t('tcg.wishlist_title'), path: '/tcg/wishlist' },
  ], lang);
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }}
      />
      {children}
    </>
  );
}
