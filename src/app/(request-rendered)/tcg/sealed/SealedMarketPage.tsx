import type { TFunction } from 'i18next';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, ExternalLink, Package, Search, SlidersHorizontal } from 'lucide-react';
import type { SealedPriceSnapshot, SealedProduct } from '@primedex/core/types/sealed';
import Header from '@/components/layout/Header';
import { SealedWorkspaceNavigation, type SealedWorkspaceView } from '@/components/tcg/SealedWorkspaceNavigation';
import { PublicSealedAnalyticsDisclosure } from '@/components/tcg/PublicSealedGuideSection';
import { PublicExpansionFilter } from '@/components/tcg/PublicExpansionFilter';
import { hasPublicExpansionName, publicExpansionName, publicMarketContactHref, publicMarketHref, summarizePublicPrice, type PublicMarketFilters } from '@/lib/tcg-sealed-public-market';
import { formatPublicMarketReleaseDate, resolvePublicMarketReleaseDate } from '@/lib/tcg-sealed-market-releases';
import type { SupportedLanguage } from '@/lib/languages';
import { buildBreadcrumbJsonLd, buildInLanguage, localeHref } from '@/lib/seo';
import { serializeJsonLd } from '@/lib/json-ld';
import { SITE_URL } from '@/lib/site';

type Translate = TFunction | ((key: string, options?: Record<string, unknown>) => string);

export interface PublicMarketData {
  products: SealedProduct[];
  prices: SealedPriceSnapshot[];
  expansions: Array<{ id: number; productCount: number }>;
  categories: Array<{ id: number; name: string; productCount: number; pricedCount: number; medianCents: number | null }>;
  total: number;
  pricedCount: number;
  medianCents: number | null;
  page: number;
  pageSize: number;
}

export function marketMoney(cents: number | null, lang: string): string {
  return cents === null ? '—' : new Intl.NumberFormat(lang, { style: 'currency', currency: 'EUR' }).format(cents / 100);
}

export function marketPercent(value: number | null, lang: string): string {
  return value === null ? '—' : `${value > 0 ? '+' : ''}${new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(value)}%`;
}

function marketSourceDate(value: string | null, lang: string): string | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp)
    ? new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(timestamp)
    : null;
}

function compactCategoryLabel(categoryName: string): string {
  return categoryName.replace(/^Pok[eé]mon\s+/i, '').trim() || categoryName;
}

export function MarketFrame({
  children,
  view = 'market',
  currentLabel,
}: {
  children: React.ReactNode;
  view?: SealedWorkspaceView;
  currentLabel?: string;
}) {
  return (
    <div className="app-page">
      <Header />
      <main className="page-shell page-shell--header-offset relative pb-32 outline-none">
        <SealedWorkspaceNavigation view={view} currentLabel={currentLabel} />
        {children}
      </main>
    </div>
  );
}

export function MarketProductImage({ product, large = false, priority = false, t }: { product: SealedProduct; large?: boolean; priority?: boolean; t: Translate }) {
  const classes = large
    ? 'h-64 w-52 sm:h-80 sm:w-64'
    : 'h-full w-full transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transform-none';
  return product.imageAvailable
    ? <Image src={`/api/tcg/sealed/products/${product.cardmarketProductId}/image`} alt={t('tcg.sealed.image_alt', { name: product.name })} width={256} height={320} unoptimized priority={priority} loading={priority ? 'eager' : undefined} className={`${classes} shrink-0 object-contain`} />
    : <div className={`${classes} flex shrink-0 items-center justify-center text-foreground/25`}><Package aria-hidden="true" className={large ? 'h-12 w-12' : 'h-10 w-10'} strokeWidth={1.5} /></div>;
}

function link(lang: SupportedLanguage, filters: PublicMarketFilters): string {
  return `/${lang}${publicMarketHref(filters)}`;
}

export function SealedMarketPage({ data, filters, lang, t }: { data: PublicMarketData | null; filters: PublicMarketFilters; lang: SupportedLanguage; t: Translate }) {
  const copy = (key: string, options?: Record<string, unknown>) => t(`tcg.sealed.public_market.${key}`, options);
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: t('common.home', { defaultValue: 'Home' }), path: '/' },
    { name: t('tcg.nav_catalog', { defaultValue: 'TCG catalog' }), path: '/tcg' },
    { name: copy('title'), path: '/tcg/sealed/market' },
  ], lang);
  const collectionPage = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': `${SITE_URL}/${lang}/tcg/sealed/market#collection-page`,
    name: copy('meta_title', { defaultValue: copy('title') }),
    description: copy('meta_description', { defaultValue: copy('subtitle') }),
    url: `${SITE_URL}/${lang}/tcg/sealed/market`,
    isPartOf: { '@id': `${SITE_URL}/#website` },
    about: { '@type': 'Thing', name: 'Pokémon TCG sealed products' },
    inLanguage: buildInLanguage(lang),
  };
  const pricesById = new Map<number, SealedPriceSnapshot[]>();
  for (const price of data?.prices ?? []) pricesById.set(price.cardmarketProductId, [...(pricesById.get(price.cardmarketProductId) ?? []), price]);
  const today = new Date().toISOString().slice(0, 10);
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 24)));
  const hasActiveFilters = Boolean(filters.q || filters.category !== undefined || filters.expansion !== undefined || filters.minPriceCents !== undefined || filters.maxPriceCents !== undefined || filters.pricedOnly);
  const activeFilterCount = [filters.q, filters.category, filters.expansion, filters.minPriceCents, filters.maxPriceCents, filters.pricedOnly]
    .filter((value) => value !== undefined && value !== '' && value !== false).length;
  const hasNonDefaultSort = filters.sort !== undefined && filters.sort !== 'release-newest';
  const isReleaseSort = filters.sort === 'release-newest' || filters.sort === 'release-oldest';
  const sortTranslationKey = filters.sort === 'name-desc'
    ? 'sort_name_desc'
    : filters.sort === 'price-asc'
      ? 'sort_price_asc'
      : filters.sort === 'price-desc'
        ? 'sort_price_desc'
        : filters.sort === 'release-newest'
          ? 'sort_release_newest'
          : filters.sort === 'release-oldest'
            ? 'sort_release_oldest'
            : 'sort_release_newest';
  const expansionOptions = (data?.expansions ?? []).map(({ id }) => ({
    id,
    label: hasPublicExpansionName(id)
      ? publicExpansionName(id, lang)
      : copy('unknown_expansion', { id }),
  }));
  if (filters.expansion !== undefined && !expansionOptions.some((option) => option.id === filters.expansion)) {
    const id = filters.expansion;
    expansionOptions.push({ id, label: copy('unknown_expansion', { id }) });
  }

  const categoryLabel = data?.categories.find((category) => category.id === filters.category)?.name;
  const expansionLabel = expansionOptions.find((option) => option.id === filters.expansion)?.label;
  const clearFiltersHref = `/${lang}/tcg/sealed/market`;

  return <MarketFrame>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(collectionPage) }} />
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />

    <header className="mb-6 flex flex-col gap-3 pt-2 sm:mb-8 md:flex-row md:items-end md:justify-between">
      <div className="max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">{copy('title')}</h1>
        <p className="mt-2 text-sm leading-relaxed text-foreground/60 sm:text-base">{copy('subtitle')}</p>
      </div>
      {data ? (
        <p className="shrink-0 text-sm font-medium tabular-nums text-foreground/55">
          {new Intl.NumberFormat(lang).format(data.total)} {copy('products').toLocaleLowerCase(lang)}
        </p>
      ) : null}
    </header>

    <section aria-label={t('tcg.sealed.search')} className="rounded-2xl border border-border/40 bg-card/70 p-3 backdrop-blur-sm sm:p-4">
      <form action={`/${lang}/tcg/sealed/market`} method="get" autoComplete="off">
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">{copy('search_label')}</span>
            <Search aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/45" />
            <input name="q" type="search" defaultValue={filters.q} maxLength={150} placeholder={copy('search_placeholder')} className="h-12 w-full rounded-xl border border-border/50 bg-background/60 pl-11 pr-4 text-sm text-foreground placeholder:text-foreground/45 transition-colors focus:border-primary/60 focus:bg-background focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring/40 sm:text-base" />
          </label>
          <button type="submit" className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <span>{copy('search_action')}</span><ArrowRight aria-hidden="true" size={16} />
          </button>
        </div>

        <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
          <label className="flex shrink-0 items-center gap-2 sm:w-56">
            <span className="sr-only">{copy('sort_label')}</span>
            <select name="sort" defaultValue={filters.sort ?? 'release-newest'} aria-label={copy('sort_label')} className="h-11 w-full rounded-xl border border-border/45 bg-background/50 px-3 text-sm font-medium text-foreground transition-colors focus:border-primary/60 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring/40">
              <option value="name-asc">{copy('sort_name_asc')}</option>
              <option value="name-desc">{copy('sort_name_desc')}</option>
              <option value="price-asc">{copy('sort_price_asc')}</option>
              <option value="price-desc">{copy('sort_price_desc')}</option>
              <option value="release-newest">{copy('sort_release_newest')}</option>
              <option value="release-oldest">{copy('sort_release_oldest')}</option>
            </select>
          </label>
          <details open={hasActiveFilters} className="group min-w-0 rounded-xl border border-border/45 bg-background/40 open:w-full sm:w-fit sm:open:basis-full">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-3.5 text-sm font-medium text-foreground/80 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:inline-flex sm:group-open:flex sm:group-open:w-full [&::-webkit-details-marker]:hidden">
              <span className="inline-flex items-center gap-2"><SlidersHorizontal aria-hidden="true" size={15} />{copy('filters')}</span>
              {activeFilterCount > 0 ? <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold tabular-nums text-primary">{activeFilterCount}</span> : null}
            </summary>
            <div className="grid gap-3 border-t border-border/40 p-3.5 sm:grid-cols-2 xl:grid-cols-4">
              <label className="space-y-1.5 text-xs font-medium text-foreground/65">
                <span>{t('tcg.sealed.category')}</span>
                <select name="category" defaultValue={filters.category ?? ''} className="h-11 w-full rounded-xl border border-border/45 bg-background/70 px-3 text-sm text-foreground focus:border-primary/60 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring/40">
                  <option value="">{copy('all_categories')}</option>
                  {data?.categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                </select>
              </label>
              <PublicExpansionFilter key={filters.expansion ?? 'all'} selectedId={filters.expansion} selectedLabel={expansionLabel} label={copy('expansion_id')} emptyLabel={copy('all_expansions')} hintId="sealed-market-expansion-hint" />
              <label className="space-y-1.5 text-xs font-medium text-foreground/65">
                <span>{copy('minimum_price')}</span>
                <input name="minPrice" type="number" inputMode="decimal" min="0" step="0.01" aria-describedby="sealed-market-price-hint" defaultValue={filters.minPriceCents === undefined ? '' : (filters.minPriceCents / 100).toFixed(2)} className="h-11 w-full rounded-xl border border-border/45 bg-background/70 px-3 text-sm text-foreground focus:border-primary/60 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring/40" />
              </label>
              <label className="space-y-1.5 text-xs font-medium text-foreground/65">
                <span>{copy('maximum_price')}</span>
                <input name="maxPrice" type="number" inputMode="decimal" min="0" step="0.01" aria-describedby="sealed-market-price-hint" defaultValue={filters.maxPriceCents === undefined ? '' : (filters.maxPriceCents / 100).toFixed(2)} className="h-11 w-full rounded-xl border border-border/45 bg-background/70 px-3 text-sm text-foreground focus:border-primary/60 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring/40" />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1 sm:col-span-2 xl:col-span-4">
                <div>
                  <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-foreground/85">
                    <input name="priced" type="checkbox" value="1" aria-describedby="sealed-market-price-hint" defaultChecked={filters.pricedOnly} className="h-4 w-4 rounded accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
                    <span>{copy('priced_only')}</span>
                  </label>
                  <p id="sealed-market-expansion-hint" className="text-xs leading-5 text-foreground/50">{copy('expansion_hint')}</p>
                  <p id="sealed-market-price-hint" className="text-xs leading-5 text-foreground/50">{copy('price_filter_hint')}</p>
                </div>
                <button type="submit" className="inline-flex min-h-11 items-center justify-center rounded-xl bg-primary/12 px-4 text-sm font-semibold text-primary transition-colors hover:bg-primary/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{copy('apply_filters')}</button>
              </div>
            </div>
            <datalist id="sealed-market-expansion-options">
              {expansionOptions.map((option) => <option key={option.id} value={option.label} data-expansion-id={option.id} />)}
            </datalist>
          </details>
        </div>
      </form>

      {hasActiveFilters || hasNonDefaultSort ? <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/35 pt-3">
        <span className="sr-only">{copy('active_filters')}</span>
        {hasNonDefaultSort ? <Link href={link(lang, { ...filters, sort: 'release-newest', page: 0 })} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-background/70 px-3.5 text-xs font-medium text-foreground/80 ring-1 ring-border/45 transition-colors hover:bg-background hover:text-foreground hover:ring-border focus-visible:outline-2 focus-visible:outline-ring">{copy('sort_label')}: {copy(sortTranslationKey)}<span aria-hidden="true" className="text-foreground/45">×</span></Link> : null}
        {filters.q ? <Link href={link(lang, { ...filters, q: '', page: 0 })} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-background/70 px-3.5 text-xs font-medium text-foreground/80 ring-1 ring-border/45 transition-colors hover:bg-background hover:text-foreground hover:ring-border focus-visible:outline-2 focus-visible:outline-ring">{filters.q}<span aria-hidden="true" className="text-foreground/45">×</span></Link> : null}
        {filters.category !== undefined ? <Link href={link(lang, { ...filters, category: undefined, page: 0 })} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-background/70 px-3.5 text-xs font-medium text-foreground/80 ring-1 ring-border/45 transition-colors hover:bg-background hover:text-foreground hover:ring-border focus-visible:outline-2 focus-visible:outline-ring">{categoryLabel ?? filters.category}<span aria-hidden="true" className="text-foreground/45">×</span></Link> : null}
        {filters.expansion !== undefined ? <Link href={link(lang, { ...filters, expansion: undefined, page: 0 })} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-background/70 px-3.5 text-xs font-medium text-foreground/80 ring-1 ring-border/45 transition-colors hover:bg-background hover:text-foreground hover:ring-border focus-visible:outline-2 focus-visible:outline-ring">{expansionLabel ?? filters.expansion}<span aria-hidden="true" className="text-foreground/45">×</span></Link> : null}
        {filters.minPriceCents !== undefined ? <Link href={link(lang, { ...filters, minPriceCents: undefined, page: 0 })} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-background/70 px-3.5 text-xs font-medium text-foreground/80 ring-1 ring-border/45 transition-colors hover:bg-background hover:text-foreground hover:ring-border focus-visible:outline-2 focus-visible:outline-ring">≥ {marketMoney(filters.minPriceCents, lang)}<span aria-hidden="true" className="text-foreground/45">×</span></Link> : null}
        {filters.maxPriceCents !== undefined ? <Link href={link(lang, { ...filters, maxPriceCents: undefined, page: 0 })} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-background/70 px-3.5 text-xs font-medium text-foreground/80 ring-1 ring-border/45 transition-colors hover:bg-background hover:text-foreground hover:ring-border focus-visible:outline-2 focus-visible:outline-ring">≤ {marketMoney(filters.maxPriceCents, lang)}<span aria-hidden="true" className="text-foreground/45">×</span></Link> : null}
        {filters.pricedOnly ? <Link href={link(lang, { ...filters, pricedOnly: false, page: 0 })} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-background/70 px-3.5 text-xs font-medium text-foreground/80 ring-1 ring-border/45 transition-colors hover:bg-background hover:text-foreground hover:ring-border focus-visible:outline-2 focus-visible:outline-ring">{copy('priced_only')}<span aria-hidden="true" className="text-foreground/45">×</span></Link> : null}
        <Link href={clearFiltersHref} className="inline-flex min-h-11 items-center px-2 text-xs font-medium text-primary underline-offset-4 transition-colors hover:underline">{copy('clear_filters')}</Link>
      </div> : null}
    </section>

    {data ? <>
      <div className="mt-7 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="sr-only">{copy('products')}</h2>
        {data.pricedCount > 0 ? <p className="text-xs text-foreground/50">{t('tcg.market_price_indicative')}</p> : <span />}
      </div>
      {data.products.length ? <div className="mt-4 grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">{data.products.map((product, index) => {
        const summary = summarizePublicPrice(pricesById.get(product.cardmarketProductId) ?? [], today);
        const releaseDate = isReleaseSort ? resolvePublicMarketReleaseDate(product.cardmarketProductId, product.expansionId) : null;
        const sourceDate = summary.sourceAt ? marketSourceDate(summary.sourceAt, lang) : null;
        return <article key={product.cardmarketProductId} className="min-w-0">
          <Link href={`/${lang}/tcg/sealed/market/${product.cardmarketProductId}`} prefetch={index < 4 ? undefined : false} className="group flex h-full min-w-0 flex-col rounded-2xl bg-card/65 p-3 ring-1 ring-border/40 transition-all duration-200 hover:bg-card hover:shadow-md hover:ring-border/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:p-4">
            <div className="flex aspect-square items-center justify-center overflow-hidden rounded-xl bg-muted/35 p-3 sm:p-5">
              <MarketProductImage product={product} priority={index < 4} t={t} />
            </div>
            <p className="mt-3 truncate text-[0.7rem] font-medium text-primary/85 sm:text-xs" title={product.categoryName}>{compactCategoryLabel(product.categoryName)}</p>
            <h3 className="mt-1 line-clamp-2 text-[0.9rem] font-semibold leading-snug tracking-tight text-foreground sm:text-[0.95rem]">{product.name}</h3>
            <p className="mt-1 truncate text-xs text-foreground/50">{publicExpansionName(product.expansionId, lang, copy('unknown_expansion', { id: product.expansionId }))}</p>
            {isReleaseSort && releaseDate ? <p className="mt-1 truncate text-[0.7rem] text-foreground/45">{formatPublicMarketReleaseDate(releaseDate, lang)}</p> : null}
            <div className="mt-auto flex items-baseline justify-between gap-2 pt-3">
              {summary.currentCents !== null ? <>
                <p className="truncate text-base font-bold tabular-nums text-foreground sm:text-lg">{marketMoney(summary.currentCents, lang)}</p>
                {sourceDate ? <p className="hidden truncate text-[0.68rem] text-foreground/40 sm:inline">{sourceDate}</p> : null}
              </> : <p className="text-sm font-medium text-foreground/40">—</p>}
            </div>
          </Link>
        </article>;
      })}</div> : <div className="mt-4 rounded-2xl border border-dashed border-border/50 bg-card/30 px-6 py-12 text-center sm:py-16">
        <p className="text-sm text-foreground/65">{t('tcg.sealed.no_catalogue')}</p>
        {hasActiveFilters ? <Link href={clearFiltersHref} className="mt-4 inline-flex min-h-11 items-center rounded-full bg-primary/12 px-5 text-sm font-semibold text-primary transition-colors hover:bg-primary/20">{copy('clear_filters')}</Link> : null}
      </div>}
      {pageCount > 1 ? <nav aria-label={copy('products')} className="mt-8 flex items-center justify-between gap-4 rounded-2xl bg-card/50 px-4 py-2.5 ring-1 ring-border/40 sm:px-6">
        <Link aria-disabled={filters.page === 0} href={link(lang, { ...filters, page: Math.max(0, filters.page - 1) })} className={`inline-flex min-h-11 items-center text-sm font-semibold text-primary transition-colors hover:underline ${filters.page === 0 ? 'pointer-events-none opacity-35' : ''}`}>{copy('previous')}</Link>
        <span className="text-sm font-medium tabular-nums text-foreground/70">{filters.page + 1} / {pageCount}</span>
        <Link aria-disabled={filters.page + 1 >= pageCount} href={link(lang, { ...filters, page: filters.page + 1 })} className={`inline-flex min-h-11 items-center text-sm font-semibold text-primary transition-colors hover:underline ${filters.page + 1 >= pageCount ? 'pointer-events-none opacity-35' : ''}`}>{copy('next')}</Link>
      </nav> : null}
    </> : <div role="alert" className="mt-7 flex flex-wrap items-center justify-center gap-4 rounded-2xl border border-dashed border-border/50 bg-card/30 p-10 text-center text-sm text-foreground/60">
      <p>{copy('error')}</p>
      <a href={link(lang, filters)} className="inline-flex min-h-11 items-center rounded-full bg-primary/12 px-4 font-semibold text-primary transition-colors hover:bg-primary/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{t('common.retry', { defaultValue: 'Retry' })}</a>
    </div>}

    <nav aria-label={copy('title')} className="mt-10 flex flex-wrap gap-x-6 gap-y-2 border-t border-border/35 pt-6 text-sm font-medium text-foreground/70">
      <Link href={`/${lang}/tcg/sealed/releases`} className="inline-flex min-h-11 items-center transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">{t('tcg.editorial_sealed.releases.link')}</Link>
      <Link href={`/${lang}/tcg/sealed/buy-safely`} className="inline-flex min-h-11 items-center transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">{t('tcg.editorial_sealed.safety.link')}</Link>
      <Link href={localeHref('/guides/pokemon-card-collection-value', lang)} className="inline-flex min-h-11 items-center transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">{t('lunidex_home.guide_value_label')}</Link>
      <Link href={localeHref('/tcg', lang)} className="inline-flex min-h-11 items-center transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">{t('tcg.nav_catalog', { defaultValue: 'TCG catalog' })}</Link>
    </nav>

    <PublicSealedAnalyticsDisclosure summary={t('tcg.sealed.analytics')} className="mt-6 rounded-2xl border border-border/40 bg-card/45 px-5 py-3 sm:px-6">
      {data ? <>
        <section aria-label={copy('products')} className="grid gap-3 pt-2 sm:grid-cols-3">
          <div className="rounded-xl bg-background/50 p-4 ring-1 ring-border/35"><p className="text-xs font-medium text-foreground/55">{copy('products')}</p><p className="mt-1.5 text-2xl font-bold tabular-nums sm:text-3xl">{new Intl.NumberFormat(lang).format(data.total)}</p></div>
          <div className="rounded-xl bg-background/50 p-4 ring-1 ring-border/35"><p className="text-xs font-medium text-foreground/55">{copy('priced_products')}</p><p className="mt-1.5 text-2xl font-bold tabular-nums sm:text-3xl">{new Intl.NumberFormat(lang).format(data.pricedCount)}</p></div>
          <div className="rounded-xl bg-background/50 p-4 ring-1 ring-border/35"><p className="text-xs font-medium text-foreground/55">{copy('median_price')}</p><p className="mt-1.5 text-2xl font-bold tabular-nums sm:text-3xl">{marketMoney(data.medianCents, lang)}</p></div>
        </section>
        <section aria-labelledby="sealed-category-medians-heading">
          <h2 id="sealed-category-medians-heading" className="text-lg font-semibold tracking-tight">{copy('category_medians')}</h2>
          <div className="mt-3 flex gap-3 overflow-x-auto pb-2">{data.categories.map((category) => <Link key={category.id} href={link(lang, { q: '', page: 0, category: category.id })} className="min-w-44 rounded-xl bg-background/50 p-4 ring-1 ring-border/35 transition-colors hover:bg-background hover:ring-primary/40 focus-visible:outline-2 focus-visible:outline-ring"><span className="block text-sm font-medium text-foreground/85">{compactCategoryLabel(category.name)}</span><span className="mt-1.5 block text-xl font-bold tabular-nums">{marketMoney(category.medianCents, lang)}</span><span className="mt-1 block text-xs text-foreground/50">{category.productCount} {copy('products').toLocaleLowerCase(lang)}</span></Link>)}</div>
        </section>
      </> : null}
      <section aria-labelledby="sealed-market-methodology-heading" className="pb-2">
        <h2 id="sealed-market-methodology-heading" className="text-lg font-semibold tracking-tight">{copy('methodology')}</h2>
        <p className="mt-2 max-w-4xl text-sm leading-7 text-foreground/65">{copy('methodology_body')}</p>
        <p className="mt-3 text-xs text-foreground/50">{t('tcg.sealed.source_prices')} · Cardmarket</p>
      </section>
    </PublicSealedAnalyticsDisclosure>
    <Link href={publicMarketContactHref(lang)} className="mt-5 inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-foreground/55 transition-colors hover:text-primary"><ExternalLink size={13} aria-hidden="true" />{copy('report_issue')}</Link>
  </MarketFrame>;
}
