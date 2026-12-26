import type { Metadata } from 'next';
import Link from 'next/link';

import Header from '@/components/layout/Header';
import { getEditorialDates } from '@/lib/editorial';
import { getServerLanguage, getServerT } from '@/lib/server-i18n';
import {
  buildArticleJsonLd,
  buildBreadcrumbJsonLd,
  buildInLanguage,
  buildPageOgImageUrl,
  buildSocialMetadata,
  buildSubpathLanguages,
  localeHref,
} from '@/lib/seo';
import { serializeJsonLd } from '@/lib/json-ld';
import { GITHUB_REPO_URL, SITE_NAME, SITE_URL } from '@/lib/site';

const PAGE_PATH = '/guides/team-builder-guide';
const { publishedAt: PUBLISHED_AT, updatedAt: LAST_UPDATED } = getEditorialDates(PAGE_PATH);
const POKEAPI_SOURCE = 'https://pokeapi.co';

export const revalidate = 86400;

export async function generateMetadata(): Promise<Metadata> {
  const [t, language] = await Promise.all([getServerT(), getServerLanguage()]);
  const title = t('team_guide.meta_title');
  const description = t('team_guide.meta_description');
  const localizedPath = localeHref(PAGE_PATH, language);

  return {
    title: { absolute: title },
    description,
    alternates: {
      canonical: localizedPath,
      languages: buildSubpathLanguages(PAGE_PATH),
    },
    robots: { index: true, follow: true },
    ...buildSocialMetadata({
      lang: language,
      path: localizedPath,
      title,
      description,
      type: 'article',
      publishedTime: PUBLISHED_AT,
      modifiedTime: LAST_UPDATED,
      image: buildPageOgImageUrl({ variant: 'guide', title, subtitle: description, lang: language }),
    }),
  };
}

export default async function TeamBuilderGuide() {
  const [t, language] = await Promise.all([getServerT(), getServerLanguage()]);
  const localizedPath = localeHref(PAGE_PATH, language);
  const pageUrl = `${SITE_URL}${localizedPath}`;
  const dateFormatter = new Intl.DateTimeFormat(buildInLanguage(language), {
    dateStyle: 'medium',
  });
  const formattedDate = dateFormatter.format(new Date(`${LAST_UPDATED}T00:00:00Z`));
  const formattedPublishedDate = dateFormatter.format(new Date(`${PUBLISHED_AT}T00:00:00Z`));

  const tips = [t('team_guide.tip1'), t('team_guide.tip2'), t('team_guide.tip3')];
  const analysisRows = [
    { label: t('team_guide.analysis_row_team'), value: t('team_guide.analysis_value_team') },
    { label: t('team_guide.analysis_row_weaknesses'), value: t('team_guide.analysis_value_weaknesses') },
    { label: t('team_guide.analysis_row_coverage'), value: t('team_guide.analysis_value_coverage') },
    { label: t('team_guide.analysis_row_stats'), value: t('team_guide.analysis_value_stats') },
    { label: t('team_guide.analysis_row_synergy'), value: t('team_guide.analysis_value_synergy') },
  ];

  const faqs = [
    { question: t('team_guide.faq_q1'), answer: t('team_guide.faq_a1') },
    { question: t('team_guide.faq_q2'), answer: t('team_guide.faq_a2') },
    { question: t('team_guide.faq_q3'), answer: t('team_guide.faq_a3') },
    { question: t('team_guide.faq_q4'), answer: t('team_guide.faq_a4') },
  ];

  const breadcrumb = buildBreadcrumbJsonLd([
    { name: SITE_NAME, path: '/' },
    { name: t('blog.nav_label'), path: '/blog' },
    { name: t('team_guide.nav_label'), path: PAGE_PATH },
  ], language);
  const pageJsonLd = {
    ...buildArticleJsonLd({
      lang: language,
      path: localizedPath,
      name: t('team_guide.meta_title'),
      headline: t('team_guide.heading'),
      description: t('team_guide.meta_description'),
      datePublished: PUBLISHED_AT,
      dateModified: LAST_UPDATED,
      about: 'Pokémon team building',
      keywords: 'Pokémon team builder, team analysis, synergy score, type coverage, Showdown import',
    }),
    articleSection: t('team_guide.eyebrow'),
    citation: [
      { '@type': 'WebPage', name: 'Lunidex source repository', url: GITHUB_REPO_URL },
      { '@type': 'WebPage', name: 'PokéAPI', url: POKEAPI_SOURCE },
    ],
  };
  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    '@id': `${pageUrl}#faq`,
    url: pageUrl,
    inLanguage: buildInLanguage(language),
    mainEntity: faqs.map(({ question, answer }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: { '@type': 'Answer', text: answer },
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd({ '@graph': [pageJsonLd, breadcrumb, faqJsonLd] }) }}
      />
      <div className="app-page">
        <Header />
        <main className="page-shell page-shell--hero-header-offset pb-24 relative">
          <article className="mx-auto w-full max-w-5xl px-5 md:px-8">
            <header className="mx-auto max-w-4xl text-center">
              <p className="page-eyebrow justify-center">{t('team_guide.eyebrow')}</p>
              <h1 className="mt-3 text-4xl font-extrabold tracking-tight md:text-6xl">
                {t('team_guide.heading')}
              </h1>
              <p className="mx-auto mt-5 max-w-3xl text-base leading-7 text-foreground/70 md:text-lg">
                {t('team_guide.intro')}
              </p>
              <p className="mt-4 text-xs font-bold uppercase tracking-[0.16em] text-foreground/60">
                <time dateTime={PUBLISHED_AT}>{t('blog.published', { date: formattedPublishedDate })}</time>
                <span aria-hidden="true"> · </span>
                <time dateTime={LAST_UPDATED}>{t('team_guide.updated', { date: formattedDate })}</time>
              </p>
              <p className="mt-2 text-sm text-foreground/60">{t('blog.editorial_signature')}</p>
            </header>

            <section className="mx-auto mt-12 max-w-4xl rounded-sm border border-primary/30 bg-primary/5 p-6 md:p-8" aria-labelledby="team-guide-answer-title">
              <h2 id="team-guide-answer-title" className="text-2xl font-extrabold tracking-tight md:text-3xl">
                {t('team_guide.answer_title')}
              </h2>
              <p className="mt-4 text-base leading-8 text-foreground/80">
                {t('team_guide.answer_body')}
              </p>
            </section>

            <section className="mx-auto mt-10 max-w-4xl section-frame p-6 md:p-8" aria-labelledby="team-guide-analysis-title">
              <h2 id="team-guide-analysis-title" className="text-2xl font-extrabold tracking-tight md:text-3xl">
                {t('team_guide.analysis_title')}
              </h2>
              <p className="mt-4 leading-7 text-foreground/75">{t('team_guide.analysis_intro')}</p>
              <div tabIndex={0} className="mt-5 overflow-x-auto rounded-sm border border-border/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
                  <thead className="bg-card/60 text-xs uppercase tracking-[0.12em] text-foreground/55">
                    <tr>
                      <th scope="col" className="border-b border-border/60 px-4 py-3 font-black">{t('team_guide.analysis_criterion')}</th>
                      <th scope="col" className="border-b border-border/60 px-4 py-3 font-black">{t('team_guide.analysis_result')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysisRows.map((row) => (
                      <tr key={row.label} className="align-top even:bg-card/25">
                        <th scope="row" className="border-b border-border/40 px-4 py-3 font-bold text-foreground/75">{row.label}</th>
                        <td className="border-b border-border/40 px-4 py-3 leading-6 text-foreground/70">{row.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="mx-auto mt-10 max-w-4xl rounded-sm border border-primary/25 bg-primary/5 p-6 md:p-8" aria-labelledby="team-guide-example-title">
              <h2 id="team-guide-example-title" className="text-2xl font-extrabold tracking-tight md:text-3xl">
                {t('team_guide.example_title')}
              </h2>
              <p className="mt-4 leading-7 text-foreground/75">{t('team_guide.example_body')}</p>
              <nav className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm font-bold text-primary" aria-label={t('team_guide.example_links_label')}>
                <Link href={localeHref('/types', language)} className="min-h-11 inline-flex items-center underline-offset-4 hover:underline">{t('team_guide.example_types_link')}</Link>
                <Link href={localeHref('/pokedex', language)} className="min-h-11 inline-flex items-center underline-offset-4 hover:underline">{t('team_guide.example_pokedex_link')}</Link>
              </nav>
            </section>

            <section className="mt-12" aria-labelledby="team-guide-how-title">
              <div className="mx-auto max-w-3xl text-center">
                <h2 id="team-guide-how-title" className="text-3xl font-extrabold tracking-tight md:text-4xl">
                  {t('team_guide.how_title')}
                </h2>
                <p className="mt-4 leading-7 text-foreground/70">{t('team_guide.how_intro')}</p>
              </div>
              <ol className="mt-8 grid gap-4 md:grid-cols-2">
                {[1, 2, 3, 4].map((step) => (
                  <li key={step} className="section-frame flex gap-4 p-5">
                    <span className="font-mono text-sm font-bold text-primary">0{step}</span>
                    <p className="leading-7 text-foreground/75">{t(`team_guide.step${step}`)}</p>
                  </li>
                ))}
              </ol>
            </section>

            <section className="mx-auto mt-12 max-w-4xl section-frame p-6 md:p-8" aria-labelledby="team-guide-tips-title">
              <h2 id="team-guide-tips-title" className="text-2xl font-extrabold tracking-tight md:text-3xl">
                {t('team_guide.tips_title')}
              </h2>
              <ul className="mt-5 space-y-3 text-sm leading-7 text-foreground/75">
                {tips.map((tip) => (
                  <li key={tip}>• {tip}</li>
                ))}
              </ul>
            </section>

            <section className="mx-auto mt-12 max-w-4xl section-frame p-6 md:p-8" aria-labelledby="team-guide-share-title">
              <h2 id="team-guide-share-title" className="text-2xl font-extrabold tracking-tight md:text-3xl">
                {t('team_guide.share_title')}
              </h2>
              <p className="mt-4 leading-7 text-foreground/75">{t('team_guide.share_body')}</p>
            </section>

            <section className="mx-auto mt-12 max-w-4xl section-frame p-6 md:p-8" aria-labelledby="team-guide-faq-title">
              <h2 id="team-guide-faq-title" className="text-2xl font-extrabold tracking-tight md:text-3xl">
                {t('team_guide.faq_title')}
              </h2>
              <div className="mt-5 divide-y divide-border/60">
                {faqs.map(({ question, answer }) => (
                  <details key={question} className="group py-4 first:pt-0 last:pb-0">
                    <summary className="cursor-pointer list-none pr-6 font-bold text-foreground marker:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
                      {question}
                    </summary>
                    <p className="mt-3 text-sm leading-7 text-foreground/70">{answer}</p>
                  </details>
                ))}
              </div>
            </section>

            <section className="mx-auto mt-12 max-w-4xl border-t border-border/60 pt-8" aria-labelledby="team-guide-sources-title">
              <h2 id="team-guide-sources-title" className="text-2xl font-extrabold tracking-tight md:text-3xl">
                {t('team_guide.sources_title')}
              </h2>
              <p className="mt-4 leading-7 text-foreground/70">{t('team_guide.sources_body')}</p>
              <div className="mt-5 flex flex-wrap gap-3 text-sm font-bold">
                <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer" className="text-primary underline decoration-primary/30 underline-offset-4 hover:decoration-primary">
                  {t('team_guide.source_lunidex')}
                </a>
                <a href={POKEAPI_SOURCE} target="_blank" rel="noopener noreferrer" className="text-primary underline decoration-primary/30 underline-offset-4 hover:decoration-primary">
                  PokéAPI
                </a>
              </div>
            </section>

            <nav className="mx-auto mt-10 max-w-4xl" aria-label={t('team_guide.cta_title')}>
              <p className="page-eyebrow">{t('team_guide.cta_title')}</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Link href={localeHref('/team', language)} className="glass-btn glass-btn-active touch-target inline-flex items-center px-4 py-3 text-sm font-bold">
                  {t('team_guide.cta_app')}
                </Link>
                <Link href={localeHref('/blog', language)} className="glass-btn touch-target inline-flex items-center px-4 py-3 text-sm font-bold">
                  {t('team_guide.cta_blog')}
                </Link>
              </div>
            </nav>
          </article>
        </main>
      </div>
    </>
  );
}
