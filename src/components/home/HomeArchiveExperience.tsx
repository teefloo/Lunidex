import Link from 'next/link';
import localFont from 'next/font/local';
import HomeFaqSection from '@/components/layout/HomeFaqSection';
import { isPostgresConfigured } from '@/lib/database/postgres';
import { getServerAuthUser } from '@/lib/auth/server';
import { getServerLanguage, getServerTForLanguage } from '@/lib/server-i18n';
import type { SupportedLanguage } from '@/lib/languages';
import { localeHref } from '@/lib/seo';
import { ANNIVERSARY_30_PATH, isAnniversary30Language } from '@/lib/anniversary-30';
import { GITHUB_REPO_URL } from '@/lib/site';
import { HOME_CATALOG_PREVIEW_CARDS } from '@/lib/home-catalog-preview';
import { HomeCollectionEntry } from './HomeCollectionEntry';
import HomeCatalogPreview from './HomeCatalogPreview';
import { HomeCollectionPreview } from './HomeCollectionPreview';
import HomeCollectionSteps from './HomeCollectionSteps';
import HomeHeader from './HomeHeader';
import HomePokedexPreview from './HomePokedexPreview';
import HomeTeamPreview from './HomeTeamPreview';

const uncutSans = localFont({
  src: '../../lib/fonts/uncut-sans-bold.woff2',
  variable: '--font-uncut-sans',
  weight: '700',
  display: 'optional',
  preload: false,
});

interface HomeArchiveExperienceProps {
  language?: SupportedLanguage;
  initialSignedIn?: boolean;
  serviceAvailable?: boolean;
}

export async function HomeArchiveExperience({
  language: requestedLanguage,
  initialSignedIn: requestedInitialSignedIn,
  serviceAvailable: requestedServiceAvailable,
}: HomeArchiveExperienceProps = {}) {
  const language = requestedLanguage ?? await getServerLanguage();
  const t = getServerTForLanguage(language);
  const initialSignedIn = requestedInitialSignedIn ?? Boolean(await getServerAuthUser());
  const collectionServiceAvailable = requestedServiceAvailable ?? Boolean(
    process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED === 'true'
      && isPostgresConfigured,
  );
  return (
    <div className="lunidex-home">
      <HomeHeader language={language} initialSignedIn={initialSignedIn} serviceAvailable={collectionServiceAvailable} />
      <main id="home-main" tabIndex={-1} className="home-landing-main">
        <section id="threshold" className="home-landing-hero" aria-labelledby="home-hero-title">
          <div className="home-landing-hero-copy">
            <p className="home-section-kicker">{t('lunidex_home.hero_eyebrow')}</p>
            <h1
              id="home-hero-title"
              className={`home-landing-hero-title ${!['ja', 'ko', 'zh'].includes(language) ? uncutSans.variable : ''}`}
            >
              {t('lunidex_home.hero_title')}
              <span className="home-landing-hero-outcome">{t('lunidex_home.hero_outcome')}</span>
            </h1>
            <p className="home-landing-hero-body">{t('lunidex_home.hero_body')}</p>
            <div className="home-landing-hero-actions">
              <HomeCollectionEntry
                allowDemo
                locale={language}
                startLabel={t(initialSignedIn ? 'lunidex_home.cta_start' : 'lunidex_home.cta_try_tracking')}
                resumeLabel={t('lunidex_home.cta_resume')}
                unavailableLabel={t('lunidex_home.cta_collection_info')}
                className="home-primary-cta"
                initialSignedIn={initialSignedIn}
                serviceAvailable={collectionServiceAvailable}
              />
              <Link href={localeHref('/tcg', language)} className="home-secondary-cta">
                {t('tcg.nav_catalog')}
                <span aria-hidden="true">↗</span>
              </Link>
            </div>
            <p className="home-landing-hero-note">{t('lunidex_home.demo_note')}</p>
            <nav className="home-landing-hero-tools" aria-label={t('lunidex_home.tools_eyebrow')}>
              <Link href={localeHref('/pokedex', language)}>{t('nav.pokedex')}</Link>
              <Link href={localeHref('/team', language)}>{t('nav.team')}</Link>
              <a href={GITHUB_REPO_URL} target="_blank" rel="noreferrer">{t('about.opensource_title')}</a>
            </nav>
          </div>
          <HomeCollectionPreview language={language} />
        </section>

        <HomeCollectionSteps language={language} />
        <div className="home-catalog-section">
          <HomeCatalogPreview cards={HOME_CATALOG_PREVIEW_CARDS} language={language} />
        </div>

        <section id="tools" className="home-tools-section" aria-labelledby="home-tools-title">
          <div className="home-section-heading">
            <div>
              <p className="home-section-kicker">{t('lunidex_home.tools_eyebrow')}</p>
              <h2 id="home-tools-title">{t('lunidex_home.tools_title')}</h2>
            </div>
            <p>{t('lunidex_home.tools_body')}</p>
          </div>
          <div className="home-tools-grid">
            <article id="pokedex" className="home-tool-card" aria-labelledby="home-pokedex-title">
              <h3 id="home-pokedex-title" className="sr-only">{t('lunidex_home.tools_pokedex_title')}</h3>
              <HomePokedexPreview language={language} />
            </article>
            <article id="team" className="home-tool-card" aria-labelledby="home-team-title">
              <h3 id="home-team-title" className="sr-only">{t('lunidex_home.tools_team_title')}</h3>
              <HomeTeamPreview language={language} />
            </article>
          </div>
        </section>

        <section id="guides" className="home-tools-section" aria-labelledby="home-guides-title">
          <div className="home-section-heading">
            <div>
              <p className="home-section-kicker">{t('lunidex_home.guides_eyebrow')}</p>
              <h2 id="home-guides-title">{t('lunidex_home.guides_title')}</h2>
            </div>
            <p>{t('lunidex_home.guides_body')}</p>
          </div>
          <nav aria-label={t('lunidex_home.guides_title')}>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {[
                { href: '/guides/pokemon-card-collection-tracker', label: t('collection_guide.nav_label') },
                { href: '/guides/organize-pokemon-card-collection', label: t('lunidex_home.guide_organize_label') },
                { href: '/guides/pokemon-card-collection-value', label: t('lunidex_home.guide_value_label') },
                { href: '/guides/team-builder-guide', label: t('team_guide.nav_label') },
                { href: '/compare/lunidex-vs-pokecardex-zebradex', label: t('comparison.nav_label') },
                ...(isAnniversary30Language(language)
                  ? [{ href: ANNIVERSARY_30_PATH, label: t('anniversary_30.nav_label') }]
                  : []),
              ].map(({ href, label }) => (
                <li key={href}>
                  <Link href={localeHref(href, language)} className="home-secondary-cta w-full justify-between text-left normal-case tracking-normal">
                    <span>{label}</span>
                    <span aria-hidden="true">↗</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </section>

        <section id="collection-access" className="home-local-first" aria-labelledby="home-local-first-title">
          <div className="home-local-first-copy">
            <p className="home-section-kicker">{t('lunidex_home.access_eyebrow')}</p>
            <h2 id="home-local-first-title">{t('lunidex_home.access_title')}</h2>
            <p>{t('lunidex_home.trust_body')}</p>
            <p className="home-local-first-independent">{t('lunidex_home.independent')}</p>
            <div className="home-support-actions">
              <HomeCollectionEntry
                locale={language}
                startLabel={t('lunidex_home.cta_start')}
                resumeLabel={t('lunidex_home.cta_resume')}
                unavailableLabel={t('lunidex_home.cta_collection_info')}
                className="home-secondary-cta"
                initialSignedIn={initialSignedIn}
                serviceAvailable={collectionServiceAvailable}
              />
              <Link href={localeHref('/about', language)} className="home-inline-link">
                {t('lunidex_home.about')}
                <span aria-hidden="true">↗</span>
              </Link>
            </div>
          </div>

          <article id="open-source" className="home-open-source" aria-labelledby="home-open-source-title">
            <h2 id="home-open-source-title">{t('about.opensource_title')}</h2>
            <p>{t('about.cards.github')}</p>
            <p>{t('about.opensource_body').split('\n')[0]}</p>
            <a href={GITHUB_REPO_URL} target="_blank" rel="noreferrer" className="home-primary-cta">
              {t('footer.resources.github')}
              <span aria-hidden="true">↗</span>
            </a>
          </article>
        </section>

        <HomeFaqSection language={language} />

        <section className="home-final-cta" aria-labelledby="home-final-cta-title">
          <div>
            <p className="home-section-kicker">{t('lunidex_home.final_eyebrow')}</p>
            <h2 id="home-final-cta-title">{t('lunidex_home.final_title')}</h2>
            <p>{t('lunidex_home.final_body')}</p>
            <div className="home-landing-hero-actions">
              <HomeCollectionEntry
                allowDemo
                locale={language}
                startLabel={t(initialSignedIn ? 'lunidex_home.cta_start' : 'lunidex_home.cta_try_tracking')}
                resumeLabel={t('lunidex_home.cta_resume')}
                unavailableLabel={t('lunidex_home.cta_collection_info')}
                className="home-primary-cta"
                initialSignedIn={initialSignedIn}
                serviceAvailable={collectionServiceAvailable}
              />
              <Link href={localeHref('/tcg', language)} className="home-secondary-cta">
                {t('tcg.nav_catalog')}
                <span aria-hidden="true">↗</span>
              </Link>
            </div>
            <p className="home-landing-hero-note">{t('lunidex_home.demo_note')}</p>
          </div>
        </section>
      </main>
    </div>
  );
}

export default HomeArchiveExperience;
