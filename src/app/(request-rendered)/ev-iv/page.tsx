import type { Metadata } from 'next';
import { getServerT, getServerLanguage } from '@/lib/server-i18n';
import { buildBreadcrumbJsonLd, buildSubpathLanguages, buildWebPageJsonLd, DEFAULT_OG_IMAGE } from '@/lib/seo';
import { serializeJsonLd } from '@/lib/json-ld';
import { languageToOpenGraphLocale } from '@/lib/languages';
import { SITE_NAME } from '@/lib/site';
import Header from '@/components/layout/Header';
import { BarChart3 } from 'lucide-react';
import EVIVPageClient from './EVIVPageClient';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const title = t('ev_iv.meta_title');
  const description = t('ev_iv.meta_description');
  return {
    title,
    description,
    alternates: {
      canonical: `/${lang}/ev-iv`,
      languages: buildSubpathLanguages('/ev-iv'),
    },
    openGraph: {
      title,
      description,
      url: `/${lang}/ev-iv`,
      type: 'website',
      locale: languageToOpenGraphLocale[lang],
      siteName: SITE_NAME,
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

export default async function EVIVPage() {
  const [t, lang] = await Promise.all([getServerT(), getServerLanguage()]);
  const pageTitle = t('ev_iv.title');
  const pageDescription = t('ev_iv.meta_description');
  const breadcrumb = buildBreadcrumbJsonLd(
    [
      { name: SITE_NAME, path: '/' },
      { name: pageTitle, path: '/ev-iv' },
    ],
    lang,
  );
  const webPage = buildWebPageJsonLd({
    lang,
    path: `/${lang}/ev-iv`,
    name: pageTitle,
    description: pageDescription,
  });

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(webPage) }}
      />
      <Header />
      <main className="min-h-dvh page-shell--header-offset pb-16 px-4 md:px-6">
        <div className="max-w-2xl mx-auto space-y-8">
          {/* Page header */}
          <div className="text-center space-y-3">
            <div className="flex items-center justify-center gap-3 mb-2">
              <div className="p-3 bg-primary/10 rounded-sm border border-primary/20">
                <BarChart3 className="h-7 w-7 text-primary" />
              </div>
            </div>
            <h1 className="text-4xl md:text-5xl font-black tracking-tight text-foreground/90">
              {t('ev_iv.title')}
            </h1>
            <p className="text-sm text-foreground/80 font-medium max-w-md mx-auto">
              {t('ev_iv.meta_description')}
            </p>
          </div>

          <EVIVPageClient />
        </div>
      </main>
    </>
  );
}
