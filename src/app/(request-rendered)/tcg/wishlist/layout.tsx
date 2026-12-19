import type { Metadata } from 'next';
import { getServerT, getServerLanguage } from '@/lib/server-i18n';
import { buildBreadcrumbJsonLd, buildSubpathLanguages, DEFAULT_OG_IMAGE } from '@/lib/seo';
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
    openGraph: {
      title,
      description,
      url: `/${lang}/tcg/wishlist`,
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
