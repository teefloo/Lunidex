import type { Metadata } from 'next';
import { getServerT, getServerLanguage } from '@/lib/server-i18n';
import { buildBreadcrumbJsonLd, buildSubpathLanguages, buildWebPageJsonLd, DEFAULT_OG_IMAGE } from '@/lib/seo';
import { serializeJsonLd } from '@/lib/json-ld';
import { languageToOpenGraphLocale } from '@/lib/languages';
import { SITE_NAME } from '@/lib/site';
import Header from '@/components/layout/Header';
import PageHeader from '@/components/layout/PageHeader';
import { Swords, type LucideIcon } from 'lucide-react';
import BattleClient from './BattleClient';

const SwordsIcon = Swords as LucideIcon;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const title = (t('battle.meta_title', { defaultValue: 'Battle Simulator' }) || 'Battle Simulator')
    .replace(/\s*(?:[|—-]\s*)Lunidex\s*$/i, '')
    .trim();
  const description = t('battle.meta_description', { defaultValue: 'Simulate Pokémon battles with the Gen 9 damage formula, calculate damage and KO chances, and run full AI duels.' });
  return {
    title: { absolute: `${title} | Lunidex` },
    description,
    alternates: {
      canonical: `/${lang}/battle`,
      languages: buildSubpathLanguages('/battle'),
    },
    openGraph: {
      title: `${title} | Lunidex`,
      description,
      url: `/${lang}/battle`,
      type: 'website',
      locale: languageToOpenGraphLocale[lang],
      siteName: SITE_NAME,
      images: [DEFAULT_OG_IMAGE],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} | Lunidex`,
      description,
      images: [DEFAULT_OG_IMAGE.url],
    },
  };
}

export default async function BattlePage() {
  const [t, lang] = await Promise.all([getServerT(), getServerLanguage()]);
  const pageTitle = t('battle.meta_title', { defaultValue: 'Battle Simulator' });
  const pageDescription = t('battle.meta_description', { defaultValue: 'Gen 9 damage calculator and AI duel mode' });
  const breadcrumb = buildBreadcrumbJsonLd(
    [
      { name: SITE_NAME, path: '/' },
      { name: pageTitle, path: '/battle' },
    ],
    lang,
  );
  const webPage = buildWebPageJsonLd({
    lang,
    path: `/${lang}/battle`,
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
      <main className="mx-auto max-w-5xl px-4 pb-16 pt-24 md:px-6 md:pt-28">
        <PageHeader
          icon={SwordsIcon}
          title={t('battle.meta_title', { defaultValue: 'Battle Simulator' })}
          description={t('battle.meta_description', { defaultValue: 'Gen 9 damage calculator and AI duel mode' })}
        />
        <BattleClient />
      </main>
    </>
  );
}
