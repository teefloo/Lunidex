import type { Metadata } from "next";
import { getServerT, getServerLanguage } from '@/lib/server-i18n';
import { buildPageOgImageUrl, buildSocialMetadata, buildSubpathLanguages } from '@/lib/seo';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const title = t('meta.compare_title');
  const description = t('meta.compare_description');
  return {
    title,
    description,
    alternates: {
      canonical: `/${lang}/compare`,
      languages: buildSubpathLanguages('/compare'),
    },
    robots: {
      index: true,
      follow: true,
    },
    ...buildSocialMetadata({
      lang,
      path: `/${lang}/compare`,
      title,
      description,
      image: buildPageOgImageUrl({ variant: 'guide', title, subtitle: description, lang }),
    }),
  };
}

export default async function CompareLayout({ children }: { children: React.ReactNode }) {
  return children;
}
