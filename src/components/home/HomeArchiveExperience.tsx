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
import { HomeFanToBinderStage } from './HomeFanToBinderStage';
import { HomeFinalCta } from './HomeFinalCta';
import HomeHeader from './HomeHeader';
import { HomeMotionProvider } from './HomeMotionProvider';
import { HomePokedexShowcase } from './HomePokedexShowcase';
import { HomeScrollProgress } from './HomeScrollProgress';

const uncutSans = localFont({
  src: '../../lib/fonts/uncut-sans-bold.woff2',
  variable: '--font-uncut-sans',
  weight: '700',
  display: 'swap',
  preload: true,
  adjustFontFallback: 'Arial',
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

  const guideLinks = [
    { href: '/guides/pokemon-card-collection-tracker', label: t('collection_guide.nav_label') },
    { href: '/guides/organize-pokemon-card-collection', label: t('lunidex_home.guide_organize_label') },
    { href: '/guides/pokemon-card-collection-value', label: t('lunidex_home.guide_value_label') },
    { href: '/guides/team-builder-guide', label: t('team_guide.nav_label') },
    { href: '/compare/lunidex-vs-pokecardex-zebradex', label: t('comparison.nav_label') },
    ...(isAnniversary30Language(language)
      ? [{ href: ANNIVERSARY_30_PATH, label: t('anniversary_30.nav_label') }]
      : []),
  ];

  // Rendered server-side so <h1> preserves Uncut Sans font & SSR HTML
  const heroCopy = (
    <>
      <h1
        id="home-hero-title"
        className={`home-landing-hero-title ${!['ja', 'ko', 'zh'].includes(language) ? uncutSans.variable : ''}`}
      >
        {t('lunidex_home.hero_title')}
      </h1>
      <p className="home-landing-hero-body">{t('lunidex_home.hero_body')}</p>
      <div className="home-landing-hero-actions">
        <HomeCollectionEntry
          allowDemo
          locale={language}
          startLabel={t(initialSignedIn ? 'lunidex_home.cta_start' : 'lunidex_home.cta_try_tracking')}
          resumeLabel={t('lunidex_home.cta_resume')}
          unavailableLabel={t('lunidex_home.cta_collection_info')}
          className="home-btn-mono"
          initialSignedIn={initialSignedIn}
          serviceAvailable={collectionServiceAvailable}
          showArrow={false}
        />
        <Link href={localeHref('/tcg', language)} className="home-text-link home-text-link--underlined">
          <span>{t('tcg.nav_catalog')}</span>
          <span aria-hidden="true">→</span>
        </Link>
      </div>
      <p className="home-hero-trust">{t('lunidex_home.band_final_subtitle')}</p>
    </>
  );

  return (
    <HomeMotionProvider>
      <div className="lunidex-home">
        <HomeHeader language={language} initialSignedIn={initialSignedIn} serviceAvailable={collectionServiceAvailable} />
        <HomeScrollProgress />

        <main id="home-main" tabIndex={-1} className="home-landing-main">
          {/* Acts 1 & 2 · Continuous Sticky Stage (5-Card Fan → 5-Slot Recessed Binder) */}
          <HomeFanToBinderStage language={language} heroCopy={heroCopy} />

          {/* Act 3 · Seamless Sticky Specimen Stage (Umbreon #0197) */}
          <HomePokedexShowcase language={language} />

          {/* Act 4 · Free-scroll Catalog */}
          <div className="home-band home-band--catalog">
            <div className="home-band-inner">
              <HomeCatalogPreview cards={HOME_CATALOG_PREVIEW_CARDS} language={language} />
            </div>
          </div>

          {/* Final CTA */}
          <HomeFinalCta>
            <h2 id="home-final-cta-title">{t('lunidex_home.final_title')}</h2>
            <p className="home-final-cta-subtitle">{t('lunidex_home.band_final_subtitle')}</p>
            <div className="home-final-cta-actions">
              <HomeCollectionEntry
                allowDemo
                locale={language}
                startLabel={t(initialSignedIn ? 'lunidex_home.cta_start' : 'lunidex_home.cta_try_tracking')}
                resumeLabel={t('lunidex_home.cta_resume')}
                unavailableLabel={t('lunidex_home.cta_collection_info')}
                className="home-btn-mono"
                initialSignedIn={initialSignedIn}
                serviceAvailable={collectionServiceAvailable}
                showArrow={false}
              />
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noreferrer"
                className="home-text-link"
              >
                <span>{t('footer.resources.github')}</span>
                <span aria-hidden="true">↗</span>
              </a>
            </div>
          </HomeFinalCta>

          {/* Compact SEO shelf right before SiteFooter */}
          <div className="home-seo-shelf">
            <div className="home-band-inner">
              <HomeFaqSection language={language} />

              <section id="guides" className="home-guides-quiet" aria-labelledby="home-guides-title">
                <div className="home-guides-quiet-heading">
                  <h2 id="home-guides-title">{t('lunidex_home.guides_title')}</h2>
                  <p>{t('lunidex_home.guides_body')}</p>
                </div>
                <nav aria-label={t('lunidex_home.guides_title')}>
                  <ul className="home-guides-quiet-list">
                    {guideLinks.map(({ href, label }) => (
                      <li key={href}>
                        <Link href={localeHref(href, language)} className="home-guides-quiet-link">
                          <span>{label}</span>
                          <span aria-hidden="true">↗</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </nav>
              </section>
            </div>
          </div>
        </main>
      </div>
    </HomeMotionProvider>
  );
}

export default HomeArchiveExperience;
