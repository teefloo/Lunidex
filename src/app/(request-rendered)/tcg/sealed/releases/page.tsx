import type { Metadata } from 'next';
import Link from 'next/link';
import Header from '@/components/layout/Header';
import { SealedWorkspaceNavigation } from '@/components/tcg/SealedWorkspaceNavigation';
import { SEALED_RELEASES_V1 } from '@/content/tcg/sealed-releases.v1';
import { formatReleaseVerificationDate, formatReleaseWindow, getReleaseDisplayStatus, sealedReleaseMarketHref } from '@/lib/tcg-release-calendar';
import { getServerLanguage, getServerT } from '@/lib/server-i18n';
import { buildBreadcrumbJsonLd, buildPageOgImageUrl, buildSocialMetadata, buildSubpathLanguages } from '@/lib/seo';
import { serializeJsonLd } from '@/lib/json-ld';
import type { ReleaseWindow, SealedReleaseV1 } from '@/lib/tcg-release-calendar';

const path = '/tcg/sealed/releases';

export const dynamic = 'force-dynamic';

function releaseSortTime(window: ReleaseWindow): number {
  if (window.precision === 'day') return Date.parse(`${window.date}T12:00:00Z`);
  if (window.precision === 'month') return Date.UTC(window.year, window.month - 1, 15);
  return Date.UTC(window.year, (window.quarter - 1) * 3, 15);
}

function sortReleases(releases: readonly SealedReleaseV1[]): SealedReleaseV1[] {
  return [...releases].sort((left, right) => releaseSortTime(left.window) - releaseSortTime(right.window)
    || left.titleFr.localeCompare(right.titleFr, 'fr'));
}

export async function generateMetadata(): Promise<Metadata> {
  const [language, t] = await Promise.all([getServerLanguage(), getServerT()]);
  const title = t('tcg.editorial_sealed.releases.title');
  const description = t('tcg.editorial_sealed.releases.intro');
  return {
    title,
    description,
    alternates: { canonical: `/${language}${path}`, languages: buildSubpathLanguages(path) },
    ...buildSocialMetadata({
      lang: language,
      path: `/${language}${path}`,
      title,
      description,
      image: buildPageOgImageUrl({ variant: 'guide', title, subtitle: description, lang: language }),
    }),
    robots: { index: true, follow: true },
  };
}

export default async function SealedReleasesPage() {
  const [language, t] = await Promise.all([getServerLanguage(), getServerT()]);
  const label = (key: string) => t(`tcg.editorial_sealed.labels.${key}`);
  const price = new Intl.NumberFormat(language, { style: 'currency', currency: 'EUR' });
  const releases = sortReleases(SEALED_RELEASES_V1);
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: t('common.home'), path: '/' },
    { name: t('tcg.nav_catalog'), path: '/tcg' },
    { name: t('tcg.sealed.public_market.title'), path: '/tcg/sealed/market' },
    { name: t('tcg.editorial_sealed.releases.title'), path },
  ], language);

  return <div className="app-page">
    <Header />
    <main className="page-shell page-shell--header-offset relative pb-32 outline-none">
      <SealedWorkspaceNavigation view="releases" currentLabel={t('tcg.editorial_sealed.releases.title')} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />
      <section className="page-header-surface mb-6 p-5 sm:p-7">
        <p className="page-eyebrow">{label('market_fr')}</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">{t('tcg.editorial_sealed.releases.title')}</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-foreground/65">{t('tcg.editorial_sealed.releases.intro')}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link className="inline-flex min-h-11 items-center rounded-sm border border-primary/40 px-4 text-sm font-bold text-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" href={`/${language}/tcg/sealed/market`}>{label('market_link')}</Link>
          <Link className="inline-flex min-h-11 items-center rounded-sm border border-border px-4 text-sm font-bold hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" href={`/${language}/tcg/sealed/buy-safely`}>{t('tcg.editorial_sealed.safety.link')}</Link>
        </div>
      </section>
      <p className="mb-5 text-sm text-foreground/55">{label('date_note')}</p>
      <ol className="grid gap-4 md:grid-cols-2">
        {releases.map((release) => {
          const marketHref = sealedReleaseMarketHref(release.cardmarketProductId, language);
          const displayStatus = getReleaseDisplayStatus(release);
          const statusLabel = displayStatus === 'availability-uncertain' ? 'availability_uncertain' : displayStatus;
          return <li key={release.id} className="rounded-xl border border-border/65 bg-card/65 p-5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-[0.1em]">
              <span className="rounded-sm border border-primary/30 bg-primary/10 px-2 py-1 text-primary">{label(statusLabel)}</span>
              <span className="text-foreground/50">{label(release.kind === 'expansion' ? 'expansion' : 'sealed_product')}</span>
            </div>
            <h2 className="mt-4 text-xl font-black">{release.titleFr}</h2>
            <p className="mt-2 text-lg font-bold">{formatReleaseWindow(release.window, language)}</p>
            {release.retailPriceCents !== undefined && <p className="mt-2 text-sm font-semibold text-foreground/75">{label('suggested_price').replace('{{price}}', price.format(release.retailPriceCents / 100))}</p>}
            {release.retailPriceCents !== undefined && release.priceSource && <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground/55">
              <a href={release.priceSource.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-bold text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">{label('price_source')} · {release.priceSource.publisher}</a>
              <span>{t('tcg.editorial_sealed.labels.verified', { date: formatReleaseVerificationDate(release.priceSource.verifiedAt, language) })}</span>
            </div>}
            <p className="mt-4 text-xs text-foreground/55">{t('tcg.editorial_sealed.labels.verified', { date: formatReleaseVerificationDate(release.source.verifiedAt, language) })}</p>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
              <a href={release.source.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-bold text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">{label('read_source')} · {release.source.publisher}</a>
              {marketHref
                ? <Link href={marketHref} className="inline-flex min-h-11 items-center text-sm font-bold text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">{label('market_link')}</Link>
                : <p className="inline-flex min-h-11 items-center text-xs text-foreground/45">{label('no_match')}</p>}
            </div>
          </li>;
        })}
      </ol>
    </main>
  </div>;
}
