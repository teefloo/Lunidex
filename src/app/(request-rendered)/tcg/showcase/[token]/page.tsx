import type { Metadata } from 'next';
import { buildPageOgImageUrl, buildSocialMetadata, buildSubpathLanguages } from '@/lib/seo';
import { getServerLanguage, getServerT } from '@/lib/server-i18n';
import { TCGCollectionShowcasePage } from '@/components/tcg/TCGCollectionShowcasePage';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const [{ token }, language, t] = await Promise.all([params, getServerLanguage(), getServerT()]);
  const path = `/tcg/showcase/${token}`;
  const title = t('tcg.custom_collections.showcase_title');
  const description = t('tcg.custom_collections.share_description');
  return {
    title,
    description,
    alternates: {
      canonical: `/${language}${path}`,
      languages: buildSubpathLanguages(path),
    },
    ...buildSocialMetadata({
      lang: language,
      path: `/${language}${path}`,
      title,
      description,
      image: buildPageOgImageUrl({ variant: 'collection', title, subtitle: description, lang: language }),
    }),
    robots: {
      index: false,
      follow: false,
      noarchive: true,
      googleBot: { index: false, follow: false, noimageindex: true, noarchive: true },
    },
  };
}

export default async function TCGCollectionShowcaseRoute({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <TCGCollectionShowcasePage token={token} />;
}
