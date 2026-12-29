import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import HomeArchiveExperience from '@/components/home/HomeArchiveExperience';
import { getServerTForLanguage } from '@/lib/server-i18n';
import { isSupportedLanguage } from '@/lib/languages';
import { buildPageOgImageUrl, buildSocialMetadata, buildWebPageJsonLd } from '@/lib/seo';
import { buildLunidexHomeFaqJsonLd } from '@/lib/lunidex-home-content';
import { serializeJsonLd } from '@/lib/json-ld';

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
  const description = t('lunidex_home.meta_description');
  const ogTitle = t('lunidex_home.og_title');
  return {
    title: { absolute: t('lunidex_home.meta_title') },
    description,
    alternates: {
      canonical: `/${language}`,
      languages: { en: '/en', fr: '/fr', es: '/es', de: '/de', it: '/it', ja: '/ja', ko: '/ko', zh: '/zh', 'x-default': '/en' },
    },
    ...buildSocialMetadata({
      lang: language,
      path: `/${language}`,
      title: ogTitle,
      description,
      image: buildPageOgImageUrl({ variant: 'brand', title: ogTitle, subtitle: description, lang: language }),
      imageAlt: t('lunidex_home.og_alt'),
    }),
  };
}

export default async function LocalizedHomePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isSupportedLanguage(locale)) notFound();
  const language = locale;
  const t = getServerTForLanguage(language);
  const jsonLd = [
    buildWebPageJsonLd({ lang: language, path: `/${language}`, name: t('lunidex_home.meta_title'), description: t('lunidex_home.meta_description') }),
    buildLunidexHomeFaqJsonLd(t, language),
  ];

  return (
    <div className="app-page">
      <HomeArchiveExperience
        language={locale}
        initialSignedIn={false}
        serviceAvailable={process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED === 'true'}
      />
      <script id="lunidex-home-jsonld" type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd({ '@graph': jsonLd }) }} />
    </div>
  );
}
