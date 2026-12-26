import type { Metadata } from "next";
import { getServerT, getServerLanguage } from '@/lib/server-i18n';
import { buildBreadcrumbJsonLd, buildPageOgImageUrl, buildSocialMetadata, buildSubpathLanguages } from '@/lib/seo';
import { serializeJsonLd } from '@/lib/json-ld';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const title = t('meta.quiz_title');
  const description = t('meta.quiz_description');
  return {
    title,
    description,
    alternates: {
      canonical: `/${lang}/quiz`,
      languages: buildSubpathLanguages('/quiz'),
    },
    robots: {
      index: true,
      follow: true,
    },
    ...buildSocialMetadata({
      lang,
      path: `/${lang}/quiz`,
      title,
      description,
      image: buildPageOgImageUrl({ variant: 'tool', title, subtitle: description, lang }),
    }),
  };
}

export default async function QuizLayout({ children }: { children: React.ReactNode }) {
  const lang = await getServerLanguage();
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: 'Lunidex', path: '/' },
    { name: 'Quiz', path: '/quiz' },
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
