import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, ExternalLink } from 'lucide-react';
import { getPostgresClient } from '@/lib/database/postgres';
import { SealedNotFoundError } from '@/lib/tcg-sealed-server';
import { getPublicSealedProductCached } from '@/lib/tcg-sealed-public-cache';
import { buildPublicPriceChartPoints, publicExpansionName, publicMarketContactHref, summarizePublicPrice } from '@/lib/tcg-sealed-public-market';
import { getServerLanguage, getServerT } from '@/lib/server-i18n';
import { buildBreadcrumbJsonLd, buildSocialMetadata, buildSubpathLanguages } from '@/lib/seo';
import { serializeJsonLd } from '@/lib/json-ld';
import { MarketFrame, MarketProductImage, marketMoney, marketPercent } from '../SealedMarketPage';
import { formatPokepediaReleaseDate, SealedMetadataSection } from '@/components/tcg/sealed/SealedMetadataSection';

interface ProductPageProps { params: Promise<{ id: string }> }

function productId(value: string): number | null {
  if (!/^[1-9]\d{0,9}$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null;
}

function variationToneClass(value: number | null): string {
  if (value === null || value === 0) return 'bg-muted/60 text-foreground/65';
  if (value > 0) return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400';
  return 'bg-rose-500/12 text-rose-700 dark:text-rose-400';
}

export async function generateMetadata({ params }: ProductPageProps): Promise<Metadata> {
  const [lang, t, { id }] = await Promise.all([getServerLanguage(), getServerT(), params]);
  const path = `/tcg/sealed/market/${id}`;
  const idValue = productId(id);
  const sql = idValue === null ? null : getPostgresClient();
  const detail = sql && idValue !== null ? await getPublicSealedProductCached(sql, idValue).catch(() => null) : null;
  const title = detail ? `${detail.product.name} — ${t('tcg.sealed.public_market.title')}` : t('tcg.sealed.public_market.title');
  const description = t('tcg.sealed.public_market.subtitle');
  return {
    title,
    description,
    robots: { index: detail !== null, follow: true },
    alternates: { canonical: `/${lang}${path}`, languages: buildSubpathLanguages(path) },
    ...buildSocialMetadata({
      lang,
      path: `/${lang}${path}`,
      title,
      description,
      image: `/api/og/sealed?id=${id}&lang=${lang}`,
      imageAlt: detail ? detail.product.name : title,
    }),
  };
}

export default async function PublicSealedProductPage({ params }: ProductPageProps) {
  const [lang, t, { id: rawId }] = await Promise.all([getServerLanguage(), getServerT(), params]);
  const id = productId(rawId);
  if (id === null) notFound();
  const sql = getPostgresClient();
  const detail = sql ? await getPublicSealedProductCached(sql, id).catch((error: unknown) => {
    if (error instanceof SealedNotFoundError) notFound();
    return null;
  }) : null;
  const copy = (key: string, options?: Record<string, unknown>) =>
    options ? t(`tcg.sealed.public_market.${key}`, options) : t(`tcg.sealed.public_market.${key}`);
  if (!detail) {
    return (
      <MarketFrame view="product" currentLabel={copy('product_unavailable')}>
        <div className="mx-auto max-w-2xl py-8">
          <h1 className="mb-4 text-2xl font-bold tracking-tight">{copy('product_unavailable')}</h1>
          <p role="alert" className="rounded-2xl border border-dashed border-border/50 bg-card/40 p-10 text-center text-sm text-foreground/60">{copy('error')}</p>
          <Link href={`/${lang}/tcg/sealed/market`} className="mt-5 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
            <ChevronLeft size={16} aria-hidden="true" />
            {copy('back_to_market')}
          </Link>
        </div>
      </MarketFrame>
    );
  }

  const { product, prices } = detail;
  const latest = summarizePublicPrice(prices, new Date().toISOString().slice(0, 10));
  const chartPoints = buildPublicPriceChartPoints(prices).slice(-120);
  const dateTimeLabel = (value: string) => {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp)
      ? new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(timestamp)
      : '—';
  };
  const shortDateLabel = (value: string) => {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp)
      ? new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(timestamp)
      : '—';
  };

  const trimmedNameFr = detail.metadata?.nameFr?.trim() ?? '';
  const showHeroNameFr =
    trimmedNameFr.length > 0 &&
    trimmedNameFr.toLowerCase() !== product.name.trim().toLowerCase();

  const effectiveReleaseDate =
    detail.releaseDate ??
    formatPokepediaReleaseDate(
      detail.metadata?.releaseDateFr ?? null,
      detail.metadata?.releaseDatePrecision ?? 'unknown',
      lang,
    );

  const hasReleaseOrMsrp = effectiveReleaseDate !== null || detail.msrpCents !== null;

  const polylinePoints = chartPoints.map((point) => `${point.x},${point.y}`).join(' ');
  const firstPoint = chartPoints[0];
  const lastPoint = chartPoints.at(-1);
  const areaPath =
    chartPoints.length > 1 && firstPoint && lastPoint
      ? `M ${firstPoint.x} 100 L ${chartPoints.map((point) => `${point.x} ${point.y}`).join(' L ')} L ${lastPoint.x} 100 Z`
      : '';
  const minChartCents = chartPoints.length ? Math.min(...chartPoints.map((point) => point.trendCents)) : null;
  const maxChartCents = chartPoints.length ? Math.max(...chartPoints.map((point) => point.trendCents)) : null;
  const gradientId = `sealed-price-area-${id}`;

  const breadcrumb = buildBreadcrumbJsonLd([
    { name: t('common.home', { defaultValue: 'Lunidex' }), path: '/' },
    { name: t('tcg.nav_catalog', { defaultValue: 'TCG catalog' }), path: '/tcg' },
    { name: copy('title'), path: '/tcg/sealed/market' },
    { name: product.name, path: `/tcg/sealed/market/${id}` },
  ], lang);

  return <MarketFrame view="product" currentLabel={product.name}>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />

    <Link href={`/${lang}/tcg/sealed/market`} className="inline-flex min-h-10 items-center gap-1 text-sm font-medium text-foreground/65 transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">
      <ChevronLeft size={16} aria-hidden="true" />
      <span>{copy('back_to_market')}</span>
    </Link>

    <article className="mt-3 grid gap-6 rounded-3xl bg-card/65 p-5 ring-1 ring-border/40 sm:p-8 md:grid-cols-[minmax(14rem,20rem)_1fr] md:items-center md:gap-10 lg:p-10">
      <div className="flex items-center justify-center rounded-2xl bg-muted/35 p-6 sm:p-8">
        <MarketProductImage product={product} large priority t={t} />
      </div>

      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground/55">
          {product.categoryName} · {publicExpansionName(product.expansionId, lang, copy('unknown_expansion', { id: product.expansionId }))}
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl lg:text-4xl">{product.name}</h1>
        {showHeroNameFr ? (
          <p className="mt-1.5 text-base font-medium text-foreground/60 sm:text-lg">{trimmedNameFr}</p>
        ) : null}

        <div className="mt-6">
          <p className="text-xs font-medium text-foreground/50">{copy('latest_trend')}</p>
          <p className="mt-1 text-4xl font-bold tracking-tight tabular-nums text-foreground sm:text-5xl">{marketMoney(latest.currentCents, lang)}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold tabular-nums ${variationToneClass(latest.sevenDayPercent)}`}>
              <span className="font-normal opacity-80">{copy('change_7d')}</span>
              <span>{marketPercent(latest.sevenDayPercent, lang)}</span>
            </span>
            <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold tabular-nums ${variationToneClass(latest.thirtyDayPercent)}`}>
              <span className="font-normal opacity-80">{copy('change_30d')}</span>
              <span>{marketPercent(latest.thirtyDayPercent, lang)}</span>
            </span>
          </div>
          {latest.sourceAt ? (
            <p className="mt-3 text-xs text-foreground/45">{copy('updated')}: {dateTimeLabel(latest.sourceAt)}</p>
          ) : null}
        </div>

        <dl className="mt-6 flex flex-wrap gap-x-8 gap-y-3 border-t border-border/35 pt-5 text-sm">
          {effectiveReleaseDate ? (
            <div>
              <dt className="text-xs font-medium text-foreground/50">{copy('release_date')}</dt>
              <dd className="mt-0.5 font-semibold text-foreground">{effectiveReleaseDate}</dd>
            </div>
          ) : null}
          {detail.msrpCents !== null ? (
            <div>
              <dt className="text-xs font-medium text-foreground/50">{copy('msrp')}</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-foreground">{marketMoney(detail.msrpCents, lang)}</dd>
            </div>
          ) : null}
          {!hasReleaseOrMsrp ? (
            <div>
              <dt className="text-xs font-medium text-foreground/50">{copy('release_date')}</dt>
              <dd className="mt-0.5 text-foreground/50">{copy('source_unavailable')}</dd>
            </div>
          ) : null}
        </dl>

        <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2">
          <a href={product.cardmarketUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <span>Cardmarket</span>
            <ExternalLink size={15} aria-hidden="true" />
          </a>
          <Link href={`/${lang}/tcg/sealed/buy-safely`} className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">{t('tcg.editorial_sealed.safety.link')}</Link>
          <p className="basis-full text-xs text-foreground/45">{t('tcg.editorial_sealed.labels.external_note')}</p>
        </div>
      </div>
    </article>

    <SealedMetadataSection
      metadata={detail.metadata}
      cardmarketName={product.name}
      language={lang}
      t={t}
      hideHeroFields
    />

    <section className="mt-6 rounded-3xl bg-card/65 p-5 ring-1 ring-border/40 sm:mt-8 sm:p-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl font-semibold tracking-tight">{copy('price_observations')}</h2>
        {minChartCents !== null && maxChartCents !== null ? (
          <p className="text-xs font-medium tabular-nums text-foreground/55">
            {minChartCents === maxChartCents
              ? marketMoney(minChartCents, lang)
              : `${marketMoney(minChartCents, lang)} — ${marketMoney(maxChartCents, lang)}`}
          </p>
        ) : null}
      </div>

      {chartPoints.length ? (
        <div className="mt-5">
          <div className="rounded-2xl bg-muted/25 p-3 sm:p-5">
            <div className="relative h-52 w-full sm:h-60">
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={copy('price_observations')} className="h-full w-full overflow-visible">
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {areaPath ? <path d={areaPath} fill={`url(#${gradientId})`} className="text-primary" /> : null}
                {chartPoints.length > 1 ? (
                  <polyline points={polylinePoints} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" className="text-primary" />
                ) : null}
              </svg>
              {chartPoints.length > 1 && chartPoints.length <= 12
                ? chartPoints.slice(0, -1).map((point) => (
                    <span
                      key={point.sourceAt}
                      aria-hidden="true"
                      className="pointer-events-none absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/80 ring-1 ring-background"
                      style={{ left: `${point.x}%`, top: `${point.y}%` }}
                    />
                  ))
                : null}
              {lastPoint ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-sm ring-2 ring-background"
                  style={
                    chartPoints.length === 1
                      ? { left: '50%', top: '50%' }
                      : { left: `${lastPoint.x}%`, top: `${lastPoint.y}%` }
                  }
                />
              ) : null}
            </div>
          </div>
          {firstPoint && lastPoint ? (
            chartPoints.length === 1 ? (
              <div className="mt-2 flex items-center justify-center text-xs text-foreground/45">
                <span>{shortDateLabel(firstPoint.sourceAt)}</span>
              </div>
            ) : (
              <div className="mt-2 flex items-center justify-between text-xs text-foreground/45">
                <span>{shortDateLabel(firstPoint.sourceAt)}</span>
                <span>{shortDateLabel(lastPoint.sourceAt)}</span>
              </div>
            )
          ) : null}
        </div>
      ) : (
        <p className="mt-5 text-sm text-foreground/55">{t('tcg.sealed.no_history')}</p>
      )}

      {prices.length ? (
        <div className="mt-6 grid gap-x-6 sm:grid-cols-3">
          {prices.slice(-9).reverse().map((entry) => (
            <div key={entry.sourceAt} className="flex items-center justify-between gap-3 border-b border-border/35 py-2.5 text-sm">
              <span className="truncate text-foreground/55">{dateTimeLabel(entry.sourceAt)}</span>
              <strong className="shrink-0 font-semibold tabular-nums text-foreground">{marketMoney(entry.metrics.trendCents, lang)}</strong>
            </div>
          ))}
        </div>
      ) : null}
    </section>

    <section className="mt-6 rounded-2xl bg-card/45 p-5 ring-1 ring-border/35 sm:mt-8 sm:p-7">
      <h2 className="text-lg font-semibold tracking-tight">{copy('methodology')}</h2>
      <p className="mt-2 max-w-4xl text-sm leading-7 text-foreground/60">{copy('methodology_body')}</p>
      <p className="mt-3 text-xs text-foreground/45">{t('tcg.sealed.source_prices')} · Cardmarket</p>
    </section>

    <div className="mt-5 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-foreground/50">
      <Link href={publicMarketContactHref(lang, id)} className="inline-flex min-h-10 items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline">
        <span>{copy('report_issue')}</span>
        <ExternalLink size={13} aria-hidden="true" />
      </Link>
      <span>{copy('report_hint')} · {t('tcg.sealed.id')} {id}</span>
    </div>
  </MarketFrame>;
}
