import type { Metadata } from 'next';
import { getServerT, getServerLanguage } from '@/lib/server-i18n';
import { languageToOpenGraphLocale } from '@/lib/languages';
import { buildSubpathLanguages, DEFAULT_OG_IMAGE } from '@/lib/seo';
import { SITE_NAME } from '@/lib/site';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const title = t('tcg.collection_meta_title', { defaultValue: t('tcg.collection_title') });
  const description = t('tcg.collection_meta_description', { defaultValue: t('tcg.collection_subtitle') });
  return {
    title,
    description,
    robots: {
      index: false,
      follow: true,
    },
    alternates: {
      canonical: `/${lang}/tcg/collection`,
      languages: buildSubpathLanguages('/tcg/collection'),
    },
    openGraph: {
      title,
      description,
      url: `/${lang}/tcg/collection`,
      locale: languageToOpenGraphLocale[lang],
      type: 'website',
      siteName: SITE_NAME,
      images: [DEFAULT_OG_IMAGE],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [DEFAULT_OG_IMAGE],
    },
  };
}

export default async function CollectionLayout({ children }: { children: React.ReactNode }) {
  return children;
}
