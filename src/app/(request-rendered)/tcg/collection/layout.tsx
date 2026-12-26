import type { Metadata } from 'next';
import { getServerT, getServerLanguage } from '@/lib/server-i18n';
import { buildPageOgImageUrl, buildSocialMetadata, buildSubpathLanguages } from '@/lib/seo';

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
    ...buildSocialMetadata({
      lang,
      path: `/${lang}/tcg/collection`,
      title,
      description,
      image: buildPageOgImageUrl({ variant: 'collection', title, subtitle: description, lang }),
    }),
  };
}

export default async function CollectionLayout({ children }: { children: React.ReactNode }) {
  return children;
}
