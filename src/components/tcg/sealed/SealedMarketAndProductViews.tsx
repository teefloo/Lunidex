'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Check,
  Database,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import PublicSealedGuideSection from '@/components/tcg/PublicSealedGuideSection';
import { useLocaleHref } from '@/hooks/useLocaleHref';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  updateSealedAlias,
  type SealedCatalogueResponse,
  type SealedProductDetailResponse,
} from '@/lib/api/tcg-sealed';
import {
  dateLabel,
  money,
  presentSealedError,
  transactionGiveProducts,
  type SealedTranslateFn,
} from '@/lib/tcg-sealed-presentation';
import {
  ErrorPanel,
  LoadingState,
  MetricLine,
  PriceStatus,
  ProductThumb,
  TransactionRow,
  type VoidFeedbackProps,
} from './SealedSharedPrimitives';
import type { SealedProduct, SealedTransaction } from '@primedex/core';
import { SealedMetadataSection } from './SealedMetadataSection';

function ProductPriceHistoryChart({
  prices,
  transactions,
  language,
  t,
}: {
  prices: SealedProductDetailResponse['prices'];
  transactions: SealedTransaction[];
  language: string;
  t: SealedTranslateFn;
}) {
  const series = [
    { key: 'trendCents', label: 'Trend', color: 'var(--primary)' },
    { key: 'lowCents', label: 'Low', color: '#fbbf24' },
    { key: 'avg1Cents', label: 'AVG1', color: '#34d399' },
    { key: 'avg7Cents', label: 'AVG7', color: '#a78bfa' },
    { key: 'avg30Cents', label: 'AVG30', color: '#fb7185' },
  ] as const;
  const tradeTotals = new Map<string, { kind: 'buy' | 'sell'; quantity: number; totalCents: number; index: number }>();
  for (const transaction of transactions) {
    if (transaction.voided) continue;
    if (transaction.kind === 'exchange') continue;
    const index = prices.findIndex((price) => price.day === transaction.date);
    if (index < 0) continue;
    const key = `${index}:${transaction.kind}`;
    const current = tradeTotals.get(key) ?? { kind: transaction.kind, quantity: 0, totalCents: 0, index };
    current.quantity += transaction.quantity;
    current.totalCents += transaction.quantity * transaction.unitPriceCents;
    tradeTotals.set(key, current);
  }
  const tradePoints = [...tradeTotals.values()].map((trade) => ({ ...trade, valueCents: trade.totalCents / trade.quantity }));
  const values = [
    ...series.flatMap((item) => prices.map((price) => price.metrics[item.key]).filter((value): value is number => value !== null)),
    ...tradePoints.map((trade) => trade.valueCents),
  ];
  if (prices.length < 2 || values.length === 0) {
    return (
      <div className="flex min-h-56 items-center justify-center rounded-sm border border-dashed border-border/70 text-sm text-foreground/45">
        {t('tcg.sealed.no_history')}
      </div>
    );
  }
  const min = Math.min(...values, 0);
  const max = Math.max(...values, 1);
  const range = Math.max(1, max - min);
  const coordinate = (value: number, index: number) => `${(index / Math.max(1, prices.length - 1)) * 100},${100 - ((value - min) / range) * 82 - 9}`;
  return (
    <div className="rounded-sm border border-border/60 bg-background/20 p-3">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-64 w-full overflow-visible" role="img" aria-label={t('tcg.sealed.price_history')}>
        {series.map((item) => {
          const points = prices.map((price, index) => {
            const value = price.metrics[item.key];
            return value === null ? null : coordinate(value, index);
          }).filter((point): point is string => point !== null).join(' ');
          return points ? <polyline key={item.key} points={points} fill="none" stroke={item.color} strokeWidth="1.15" vectorEffect="non-scaling-stroke" /> : null;
        })}
        {tradePoints.map((trade) => (
          <circle
            key={`${trade.index}-${trade.kind}`}
            cx={(trade.index / Math.max(1, prices.length - 1)) * 100}
            cy={100 - ((trade.valueCents - min) / range) * 82 - 9}
            r="1.8"
            fill={trade.kind === 'buy' ? '#34d399' : '#a78bfa'}
            vectorEffect="non-scaling-stroke"
          >
            <title>{`${trade.kind === 'buy' ? t('tcg.sealed.buy') : t('tcg.sealed.sell')} · ${money(trade.valueCents, language)}`}</title>
          </circle>
        ))}
      </svg>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-[10px] font-bold uppercase tracking-[0.1em] text-foreground/55">
        {series.map((item) => (
          <span key={item.key} className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} aria-hidden="true" />
            {item.label}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
          {t('tcg.sealed.buy')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-violet-400" aria-hidden="true" />
          {t('tcg.sealed.sell')}
        </span>
      </div>
      <div className="mt-2 flex justify-between text-[10px] font-bold uppercase tracking-[0.12em] text-foreground/40">
        <span>{dateLabel(prices[0]?.day, language)}</span>
        <span>{money(prices.at(-1)?.metrics.trendCents, language)}</span>
        <span>{dateLabel(prices.at(-1)?.day, language)}</span>
      </div>
    </div>
  );
}

function AliasEditor({ product, t }: { product: SealedProduct; t: SealedTranslateFn }) {
  const queryClient = useQueryClient();
  const [alias, setAlias] = useState(product.alias ?? '');
  const mutation = useMutation({
    mutationFn: () => updateSealedAlias(product.cardmarketProductId, alias.trim() || null),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tcg-sealed'] });
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('tcg.sealed.alias')}</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-3 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            mutation.mutate();
          }}
        >
          <Input
            value={alias}
            maxLength={512}
            onChange={(event) => setAlias(event.target.value)}
            placeholder={product.name}
            aria-label={t('tcg.sealed.alias')}
          />
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Check aria-hidden="true" />}
            {t('tcg.sealed.save_alias')}
          </Button>
        </form>
        {mutation.error ? <p className="mt-3 text-sm text-rose-300" role="alert">{presentSealedError(mutation.error, t).message}</p> : null}
      </CardContent>
    </Card>
  );
}

export function PublicMarketCatalogueView({
  data,
  error,
  query,
  page,
  language,
  t,
  loading,
  onQuery,
  onPage,
  onRetry,
}: {
  data?: SealedCatalogueResponse;
  error: unknown;
  query: string;
  page: number;
  language: string;
  t: SealedTranslateFn;
  loading: boolean;
  onQuery: (value: string) => void;
  onPage: (page: number) => void;
  onRetry: () => void;
}) {
  const localizedHref = useLocaleHref();
  const pricesByProduct = new Map((data?.prices ?? []).map((price) => [price.cardmarketProductId, price]));
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 24)));

  return (
    <div className="space-y-6">
      <section className="page-header-surface relative mb-6 overflow-hidden p-5 sm:p-7">
        <div className="pointer-events-none absolute -right-24 -top-24 h-56 w-56 rounded-full bg-primary/10 blur-3xl" aria-hidden="true" />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="page-eyebrow">{t('tcg.sealed.public_market.eyebrow')}</p>
            <h1 className="mt-4 text-3xl font-black tracking-tight sm:text-4xl">{t('tcg.sealed.public_market.title')}</h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-foreground/60">{t('tcg.sealed.public_market.subtitle')}</p>
            <div className="mt-4 flex flex-wrap gap-4 text-sm font-bold text-primary">
              <Link href={localizedHref('/tcg/sealed/releases')} className="min-h-11 content-center underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-primary">{t('tcg.editorial_sealed.releases.link')}</Link>
              <Link href={localizedHref('/tcg/sealed/buy-safely')} className="min-h-11 content-center underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-primary">{t('tcg.editorial_sealed.safety.link')}</Link>
            </div>
          </div>
          <span className="inline-flex min-h-9 shrink-0 items-center rounded-sm border border-border/60 bg-background/25 px-3 text-xs font-bold text-foreground/65">{t('tcg.sealed.source_prices')}</span>
        </div>
      </section>

      <PublicSealedGuideSection />

      <div className="flex items-center gap-3" aria-busy={loading}>
        <div className="relative min-w-0 flex-1">
          <Input value={query} maxLength={150} onChange={(event) => onQuery(event.target.value)} placeholder={t('tcg.sealed.search')} aria-label={t('tcg.sealed.search')} />
          <Search className="pointer-events-none absolute right-3 top-3 h-5 w-5 text-foreground/35" aria-hidden="true" />
        </div>
        {loading ? <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" aria-label={t('tcg.sealed.public_market.loading')} /> : null}
      </div>

      {error ? (
        <Card role="alert" className="border-dashed">
          <CardContent className="flex flex-col items-center gap-4 py-12 text-center">
            <Database className="h-9 w-9 text-primary/60" aria-hidden="true" />
            <p className="max-w-xl text-sm text-foreground/65">{t('tcg.sealed.public_market.error')}</p>
            <Button type="button" variant="outline" onClick={onRetry}>
              <RefreshCw aria-hidden="true" />
              {t('tcg.sealed.retry')}
            </Button>
          </CardContent>
        </Card>
      ) : data?.products.length ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {data.products.map((product) => {
              const price = pricesByProduct.get(product.cardmarketProductId);
              const trendCents = price?.metrics.trendCents ?? price?.metrics.avgCents ?? null;
              return (
                <Card key={product.cardmarketProductId} className="overflow-hidden p-0">
                  <CardContent className="flex h-full gap-3 p-3">
                    <ProductThumb product={product} size="md" />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <p className="line-clamp-2 text-sm font-black">{product.name}</p>
                      <p className="mt-1 text-xs text-foreground/45">{product.categoryName} · {t('tcg.sealed.id')} {product.cardmarketProductId}</p>
                      <p className="mt-3 text-[10px] font-black uppercase tracking-[0.1em] text-foreground/45">{t('tcg.sealed.market_price')}</p>
                      <p className="text-lg font-black tabular-nums">{trendCents === null ? t('tcg.sealed.price_unavailable') : money(trendCents, language)}</p>
                      {price ? <p className="mt-1 text-[10px] text-foreground/45">{t('tcg.sealed.public_market.updated')} · {dateLabel(price.day, language)}</p> : null}
                      <a href={product.cardmarketUrl} target="_blank" rel="noopener noreferrer" className={`${buttonVariants({ variant: 'outline', size: 'sm' })} mt-auto min-h-10 w-full`}>
                        <span>Cardmarket</span>
                        <ExternalLink aria-hidden="true" />
                      </a>
                      <Link href={localizedHref('/tcg/sealed/buy-safely')} className="mt-2 inline-flex min-h-11 items-center text-xs font-bold text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-primary">{t('tcg.editorial_sealed.safety.link')}</Link>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
          {data.total > data.pageSize ? (
            <div className="flex items-center justify-between gap-3">
              <Button type="button" variant="outline" aria-label={t('tcg.sealed.public_market.previous')} onClick={() => onPage(Math.max(0, page - 1))} disabled={page === 0}>←</Button>
              <span className="text-xs font-bold text-foreground/50">{page + 1} / {pageCount}</span>
              <Button type="button" variant="outline" aria-label={t('tcg.sealed.public_market.next')} onClick={() => onPage(page + 1)} disabled={(page + 1) * data.pageSize >= data.total}>→</Button>
            </div>
          ) : null}
        </>
      ) : (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center py-14 text-center">
            <Database className="h-10 w-10 text-primary/60" aria-hidden="true" />
            <p className="mt-4 text-sm text-foreground/55">{loading ? t('tcg.sealed.public_market.loading') : t('tcg.sealed.no_catalogue')}</p>
            {data ? (
              <Button className="mt-4" type="button" variant="outline" onClick={onRetry}>
                <RefreshCw aria-hidden="true" />
                {t('tcg.sealed.retry')}
              </Button>
            ) : null}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function ProductView({
  data,
  loading,
  error,
  language,
  t,
  localizedHref,
  onAdd,
  onEdit,
  onVoid,
  onRetry,
  voidingTransactionId,
  voidFailureTransactionId,
  voidError,
  onRetryVoid,
}: {
  data?: SealedProductDetailResponse;
  loading: boolean;
  error: unknown;
  language: string;
  t: SealedTranslateFn;
  localizedHref: (path: string) => string;
  onAdd: (product: SealedProduct) => void;
  onEdit: (transaction: SealedTransaction) => void;
  onVoid: (transaction: SealedTransaction) => void;
  onRetry: () => void;
} & VoidFeedbackProps) {
  if (loading) return <LoadingState label={t('tcg.sealed.loading')} />;
  if (error || !data) return <ErrorPanel error={error} fallbackMessage={t('tcg.sealed.load_error')} onRetry={onRetry} t={t} />;
  const productById = new Map(data.products.map((product) => [product.cardmarketProductId, product]));
  const productPositions = data.positions.filter((position) => position.cardmarketProductId === data.product.cardmarketProductId);
  const stock = productPositions.reduce((total, position) => total + position.quantity, 0);
  const cost = productPositions.reduce((total, position) => total + position.costCents, 0);
  const value = productPositions.some((position) => position.quantity > 0 && position.valueCents === null)
    ? null
    : productPositions.reduce((total, position) => total + (position.valueCents ?? 0), 0);
  const latent = value === null ? null : value - cost;
  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-[auto_minmax(0,1fr)_minmax(240px,320px)]">
        <ProductThumb product={data.product} size="lg" />
        <div>
          <Link href={localizedHref('/tcg/sealed/collection')} className="inline-flex min-h-11 items-center gap-2 text-xs font-black uppercase tracking-[0.12em] text-primary transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            {t('tcg.sealed.back_to_collection')}
          </Link>
          <p className="page-eyebrow mt-3">{data.product.categoryName}</p>
          <h2 className="mt-2 text-2xl font-black">{data.product.name}</h2>
          <p className="mt-2 text-sm text-foreground/55">{t('tcg.sealed.expansion')} {data.product.expansionId} · {t('tcg.sealed.id')} {data.product.cardmarketProductId}</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button type="button" onClick={() => onAdd(data.product)}>
              <Plus aria-hidden="true" />
              {t('tcg.sealed.buy')}
            </Button>
            <a href={data.product.cardmarketUrl} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline' })}>
              <ExternalLink aria-hidden="true" />
              Cardmarket
            </a>
            <Link href={localizedHref('/tcg/sealed/buy-safely')} className="inline-flex min-h-11 items-center text-sm font-bold text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-primary">{t('tcg.editorial_sealed.safety.link')}</Link>
          </div>
        </div>
        <Card className="p-0">
          <CardContent className="grid grid-cols-2 gap-4 p-4">
            <div>
              <MetricLine label={t('tcg.sealed.market_price')} value={money(data.valuation.priceCents, language)} />
              <PriceStatus valuation={data.valuation} t={t} />
            </div>
            <MetricLine label={t('tcg.sealed.stock')} value={String(stock)} />
            <MetricLine label={t('tcg.sealed.value')} value={money(value, language)} />
            <MetricLine label={t('tcg.sealed.latent')} value={money(latent, language)} />
          </CardContent>
        </Card>
      </div>
      <SealedMetadataSection
        metadata={data.metadata}
        cardmarketName={data.product.name}
        language={language}
        t={t}
      />
      <AliasEditor key={data.product.cardmarketProductId} product={data.product} t={t} />
      <Card>
        <CardHeader><CardTitle>{t('tcg.sealed.price_history')}</CardTitle></CardHeader>
        <CardContent><ProductPriceHistoryChart prices={data.prices} transactions={data.transactions} language={language} t={t} /></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>{t('tcg.sealed.journal')}</CardTitle></CardHeader>
        <CardContent className="p-0">
          {data.transactions.length
            ? data.transactions.map((transaction) => (
                <TransactionRow
                  key={transaction.id}
                  transaction={transaction}
                  product={productById.get(transaction.cardmarketProductId) ?? data.product}
                  giveProducts={transactionGiveProducts(transaction, productById)}
                  language={language}
                  t={t}
                  onEdit={() => onEdit(transaction)}
                  onVoid={() => onVoid(transaction)}
                  voiding={voidingTransactionId === transaction.id}
                  voidError={voidFailureTransactionId === transaction.id ? voidError : undefined}
                  onRetryVoid={onRetryVoid}
                />
              ))
            : <p className="p-10 text-center text-sm text-foreground/50">{t('tcg.sealed.no_transactions')}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
