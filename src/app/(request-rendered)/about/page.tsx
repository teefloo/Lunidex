import type { Metadata } from 'next';
import Link from 'next/link';
import { getServerT, getServerLanguage } from '@/lib/server-i18n';
import Header from '@/components/layout/Header';
import {
  SITE_URL,
  SITE_NAME,
  SITE_TAGLINE,
  SITE_DISAMBIGUATION_DESCRIPTION,
  GITHUB_REPO_URL,
  GITHUB_ISSUES_URL,
} from '@/lib/site';
import { buildBreadcrumbJsonLd, buildSubpathLanguages, DEFAULT_OG_IMAGE, localeHref } from '@/lib/seo';
import { languageToOpenGraphLocale } from '@/lib/languages';
import { serializeJsonLd } from '@/lib/json-ld';
import { isEditorialIndexable } from '@/lib/editorial';

export const revalidate = 3600;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const title = t('about.meta_title');
  const description = t('about.meta_description');
  return {
    title: /\blunidex\b/i.test(title) ? { absolute: title } : title,
    description,
    alternates: {
      canonical: `/${lang}/about`,
      languages: buildSubpathLanguages('/about'),
    },
    openGraph: {
      title,
      description,
      url: `/${lang}/about`,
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

export default async function AboutPage() {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const baseUrl = SITE_URL;
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: SITE_NAME, path: '/' },
    { name: t('about.heading'), path: '/about' },
  ], lang);

  const aboutPageJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'AboutPage',
    '@id': `${baseUrl}/${lang}/about#aboutpage`,
    url: `${baseUrl}/${lang}/about`,
    name: `${t('about.heading')} — ${SITE_NAME}`,
    description: t('about.meta_description'),
    disambiguatingDescription: SITE_DISAMBIGUATION_DESCRIPTION,
    isPartOf: { '@id': `${baseUrl}/#website` },
    about: { '@id': `${baseUrl}/#organization` },
    primaryImageOfPage: { '@type': 'ImageObject', url: `${baseUrl}${DEFAULT_OG_IMAGE.url}` },
  };

  const aboutSection = [
    { id: 'identity', title: t('about.identity_title'), body: t('about.identity_body') },
    { id: 'mission', title: t('about.mission_title'), body: t('about.mission_body') },
    { id: 'data-sources', title: t('about.data_sources_title'), body: t('about.data_sources_body') },
    { id: 'features', title: t('about.features_title'), body: t('about.features_body') },
    { id: 'boundaries', title: t('about.boundaries_title'), body: t('about.boundaries_body') },
    { id: 'open-source', title: t('about.opensource_title'), body: t('about.opensource_body') },
    { id: 'contact', title: t('about.contact_title'), body: t('about.contact_body') },
  ];
  const productLinks = [
    { href: '/tcg', label: t('footer.navigation.tcg') },
    { href: '/pokedex', label: t('footer.navigation.pokedex') },
    { href: '/team', label: t('footer.navigation.team_builder') },
    { href: '/faq', label: t('nav.faq') },
    { href: '/privacy', label: t('footer.legal.privacy') },
    { href: '/guides/pokemon-card-collection-tracker', label: t('collection_guide.nav_label') },
    ...(isEditorialIndexable(lang)
      ? [
          { href: '/compare/lunidex-vs-pokecardex-zebradex', label: t('comparison.nav_label') },
          { href: '/guides/organize-pokemon-card-collection', label: t('editorial.guides.organize_pokemon_card_collection.nav_label') },
          { href: '/guides/pokemon-card-collection-value', label: t('editorial.guides.pokemon_card_collection_value.nav_label') },
        ]
      : []),
  ];

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(aboutPageJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }}
      />
      <div className="app-page">
        <Header />
        <main className="page-shell page-shell--hero-header-offset pb-24 relative">
          <article className="mx-auto w-full max-w-4xl px-5 md:px-8">
            <header className="mb-10 md:mb-14 text-center">
              <p className="page-eyebrow justify-center">{t('about.eyebrow')}</p>
              <h1
                id="hero-title"
                className="mt-3 text-4xl md:text-6xl font-extrabold tracking-tight"
              >
                {t('about.heading')}
              </h1>
              <p className="mt-4 text-base md:text-lg text-foreground/70 max-w-2xl mx-auto">
                {t('about.subtitle')}
              </p>
            </header>

            <div className="space-y-8">
              {aboutSection.map((section) => (
                <section
                  key={section.id}
                  id={section.id}
                  aria-labelledby={`${section.id}-title`}
                  className="section-frame p-6 md:p-8"
                >
                  <h2
                    id={`${section.id}-title`}
                    className="text-2xl md:text-3xl font-extrabold tracking-tight mb-3"
                  >
                    {section.title}
                  </h2>
                  <div className="text-foreground/80 leading-relaxed whitespace-pre-line">
                    {section.body}
                  </div>
                </section>
              ))}
            </div>

            <nav className="mt-10 border-t border-border/60 pt-8" aria-label={t('about.features_title')}>
              <div className="flex flex-wrap gap-3">
                {productLinks.map((link) => (
                  <Link key={link.href} href={localeHref(link.href, lang)} className="glass-btn touch-target inline-flex items-center px-4 py-3 text-sm font-bold">
                    {link.label}
                  </Link>
                ))}
              </div>
            </nav>

            <aside className="mt-10 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="section-frame p-5 hover:border-primary transition-colors"
              >
                <p className="text-xs font-bold uppercase tracking-wider text-foreground/50">GitHub</p>
                <p className="mt-1 text-base font-bold">{t('about.cards.github')}</p>
              </a>
              <a
                href={GITHUB_ISSUES_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="section-frame p-5 hover:border-primary transition-colors"
              >
                <p className="text-xs font-bold uppercase tracking-wider text-foreground/50">Issues</p>
                <p className="mt-1 text-base font-bold">{t('about.cards.issues')}</p>
              </a>
            </aside>

            <div className="route-disclaimer mt-12 border-t border-border/60 pt-6 text-center text-sm text-muted-foreground">
              <p>{SITE_NAME} — {SITE_TAGLINE}</p>
              <p className="mt-1">{t('about.footer_license')}</p>
            </div>
          </article>
        </main>
      </div>
    </>
  );
}
