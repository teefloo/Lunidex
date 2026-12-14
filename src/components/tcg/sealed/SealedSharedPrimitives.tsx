'use client';

import Image from 'next/image';
import { useState } from 'react';
import {
  AlertTriangle,
  Ban,
  ExternalLink,
  Loader2,
  Package,
  Pencil,
  RefreshCw,
} from 'lucide-react';
import { useTranslation } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { getSealedProductCardmarketUrl } from '@/lib/tcg-sealed-marketplace';
import { formatSealedExchangeSummary } from '@/lib/tcg-sealed-display';
import {
  dateLabel,
  money,
  presentSealedError,
  productImagePath,
  quantityLabel,
  transactionGiveLegs,
  type SealedTranslateFn,
} from '@/lib/tcg-sealed-presentation';
import type { SealedOverviewResponse } from '@/lib/api/tcg-sealed';
import type {
  SealedProduct,
  SealedProductLanguage,
  SealedTransaction,
} from '@primedex/core';

export interface VoidFeedbackProps {
  voidingTransactionId: string | null;
  voidFailureTransactionId: string | null;
  voidError?: string;
  onRetryVoid: () => void;
}

export function ProductThumb({ product, size = 'md' }: { product: SealedProduct; size?: 'sm' | 'md' | 'lg' }) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const dimensions = size === 'lg' ? { width: 112, height: 148 } : size === 'sm' ? { width: 52, height: 68 } : { width: 76, height: 100 };
  if (!product.imageAvailable || failed) {
    return (
      <div
        className={`flex shrink-0 items-center justify-center rounded-sm border border-border/60 bg-muted/30 text-primary/50 ${size === 'lg' ? 'h-36 w-28' : size === 'sm' ? 'h-[4.25rem] w-[3.25rem]' : 'h-[6.25rem] w-[4.75rem]'}`}
        aria-label={t('tcg.sealed.no_price')}
      >
        <Package className="h-6 w-6" aria-hidden="true" />
      </div>
    );
  }
  return (
    <Image
      src={productImagePath(product)}
      alt={t('tcg.sealed.image_alt', { name: product.name })}
      width={dimensions.width}
      height={dimensions.height}
      unoptimized
      className={`shrink-0 rounded-sm object-cover ${size === 'lg' ? 'h-36 w-28' : size === 'sm' ? 'h-[4.25rem] w-[3.25rem]' : 'h-[6.25rem] w-[4.75rem]'}`}
      onError={() => setFailed(true)}
    />
  );
}

export function SealedCollectionProductIdentity({
  product,
  language,
  t,
}: {
  product: SealedProduct;
  language: SealedProductLanguage;
  t: SealedTranslateFn;
}) {
  const href = getSealedProductCardmarketUrl(product);
  const name = product.alias ?? product.name;
  const content = (
    <>
      <ProductThumb product={product} size="md" />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-black">{name}</span>
          {href ? <ExternalLink className="h-3.5 w-3.5 shrink-0 text-foreground/45" aria-hidden="true" /> : null}
        </span>
        <span className="mt-1 block truncate text-xs text-foreground/50">{product.categoryName} · {language.toUpperCase()}</span>
      </span>
    </>
  );

  if (!href) return <div className="flex min-w-0 items-center gap-4">{content}</div>;

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${t('tcg.view_on_cardmarket')}: ${name}`}
      className="flex min-w-0 items-center gap-4 rounded-sm text-left hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      {content}
    </a>
  );
}

export function StatCard({
  icon: Icon,
  label,
  value,
  tone = 'default',
  hint,
}: {
  icon: typeof Package;
  label: string;
  value: string;
  tone?: 'default' | 'positive' | 'negative';
  hint?: string;
}) {
  return (
    <Card className="min-w-0 border-primary/15 bg-card/65 p-0">
      <CardContent className="flex min-h-28 flex-col justify-between p-4">
        <div className="flex items-center justify-between gap-3 text-[10px] font-black uppercase tracking-[0.14em] text-muted-foreground">
          <span>{label}</span>
          <Icon className="h-4 w-4 text-primary/65" aria-hidden="true" />
        </div>
        <p className={`mt-4 truncate text-2xl font-black tracking-tight ${tone === 'positive' ? 'text-emerald-700 dark:text-emerald-300' : tone === 'negative' ? 'text-rose-700 dark:text-rose-300' : 'text-foreground'}`}>{value}</p>
        {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

export function PriceStatus({
  valuation,
  t,
}: {
  valuation: SealedOverviewResponse['positions'][number]['valuation'];
  t: SealedTranslateFn;
}) {
  const label = valuation.priceCents === null
    ? t('tcg.sealed.price_unavailable')
    : valuation.stale
      ? t('tcg.sealed.stale_price')
      : null;
  return label ? <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.08em] text-amber-300/80">{label}</p> : null;
}

export function MetricLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-sm border border-border/50 bg-background/20 p-4">
      <p className="text-[10px] font-black uppercase tracking-[0.12em] text-muted-foreground">{label}</p>
      <p className="mt-2 text-lg font-black">{value}</p>
    </div>
  );
}

export function LoadingState({ label }: { label: string }) {
  return (
    <div className="space-y-4" aria-busy="true" role="status">
      <span className="sr-only">{label}</span>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="motion-safe:animate-pulse rounded-xl border border-border/50 bg-card/55 p-5">
          <div className="h-3 w-24 rounded bg-muted/70" />
          <div className="mt-6 h-8 w-32 rounded bg-muted/70" />
        </div>
        <div className="motion-safe:animate-pulse rounded-xl border border-border/50 bg-card/55 p-5">
          <div className="h-3 w-28 rounded bg-muted/70" />
          <div className="mt-6 h-8 w-24 rounded bg-muted/70" />
        </div>
        <div className="motion-safe:animate-pulse rounded-xl border border-border/50 bg-card/55 p-5">
          <div className="h-3 w-20 rounded bg-muted/70" />
          <div className="mt-6 h-8 w-28 rounded bg-muted/70" />
        </div>
      </div>
      <div className="motion-safe:animate-pulse h-64 rounded-xl border border-border/50 bg-card/55" />
    </div>
  );
}

export function ErrorPanel({
  error,
  onRetry,
  t,
  compact = false,
  fallbackMessage,
}: {
  error?: unknown;
  onRetry: () => void;
  t: SealedTranslateFn;
  compact?: boolean;
  fallbackMessage?: string;
}) {
  const presentation = error
    ? presentSealedError(error, t)
    : {
        title: t('tcg.sealed.error_title'),
        message: fallbackMessage ?? t('tcg.sealed.error_description'),
        unavailable: false,
      };
  return (
    <div className={`mb-6 rounded-xl border border-destructive/30 bg-destructive/[0.07] ${compact ? 'p-3' : 'p-4'}`} role="alert" aria-live="assertive">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-sm border border-destructive/30 bg-destructive/10 text-destructive">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="font-bold">{presentation.title}</p>
            <p className="mt-1 text-sm leading-5 text-foreground/65">{presentation.message}</p>
          </div>
        </div>
        <Button type="button" variant="outline" className="w-full sm:w-auto" size="sm" onClick={onRetry}>
          <RefreshCw aria-hidden="true" />
          {t('tcg.sealed.retry')}
        </Button>
      </div>
    </div>
  );
}

export function TransactionRow({
  transaction,
  product,
  giveProduct,
  giveProducts = [],
  language,
  t,
  onEdit,
  onVoid,
  voiding = false,
  voidError,
  onRetryVoid,
}: {
  transaction: SealedTransaction;
  product?: SealedProduct;
  giveProduct?: SealedProduct;
  giveProducts?: SealedProduct[];
  language: string;
  t: SealedTranslateFn;
  onEdit: () => void;
  onVoid: () => void;
  voiding?: boolean;
  voidError?: string;
  onRetryVoid?: () => void;
}) {
  const isExchange = transaction.kind === 'exchange';
  const gives = transactionGiveLegs(transaction);
  const exchangeSummary = formatSealedExchangeSummary(
    transaction,
    new Map([
      ...(giveProduct ? [[giveProduct.cardmarketProductId, giveProduct.alias ?? giveProduct.name] as const] : []),
      ...giveProducts.map((givenProduct) => [givenProduct.cardmarketProductId, givenProduct.alias ?? givenProduct.name] as const),
      ...(product ? [[product.cardmarketProductId, product.alias ?? product.name] as const] : []),
    ]),
  );
  return (
    <div className={`flex flex-col gap-3 border-b border-border/50 px-4 py-4 last:border-b-0 sm:grid sm:grid-cols-[minmax(0,1fr)_100px_100px_96px_auto] sm:items-center ${transaction.voided ? 'opacity-50' : ''}`}>
      <div className="flex min-w-0 items-center gap-3">
        {product ? <ProductThumb product={product} size="sm" /> : null}
        <div className="min-w-0">
          <p className="truncate font-bold">{isExchange ? exchangeSummary : product?.name ?? `#${transaction.cardmarketProductId}`}</p>
          <p className="mt-1 text-xs text-foreground/45">
            {dateLabel(transaction.date, language)} · {transaction.language.toUpperCase()} · {quantityLabel(transaction.quantity, t)}
          </p>
          {isExchange ? (
            <div className="mt-2 space-y-1 text-xs text-foreground/55">
              {gives.map((give, index) => {
                const givenProduct = giveProducts.find((candidate) => candidate.cardmarketProductId === give.cardmarketProductId)
                  ?? (giveProduct?.cardmarketProductId === give.cardmarketProductId ? giveProduct : undefined);
                const givenName = givenProduct?.alias ?? givenProduct?.name ?? `#${give.cardmarketProductId}`;
                const allocationText = give.allocations?.map((allocation) => `${allocation.lotId} × ${allocation.quantity} · ${money(allocation.costCents, language)}`).join(', ');
                return (
                  <p key={`${give.cardmarketProductId}-${give.language}-${index}`}>
                    {t('tcg.sealed.give')}: {give.quantity} × {givenName} ({give.language.toUpperCase()}) · {money(give.costCents, language)}
                    {allocationText ? <span className="block pl-2 text-[10px] text-foreground/40">{t('tcg.sealed.allocation')}: {allocationText}</span> : null}
                  </p>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
      <Badge variant={transaction.kind === 'buy' ? 'secondary' : 'default'}>
        {transaction.kind === 'buy' ? t('tcg.sealed.buy') : isExchange ? t('tcg.sealed.exchange_badge') : t('tcg.sealed.sell')}
      </Badge>
      {isExchange ? (
        <span className="text-sm font-bold text-primary">{t('tcg.sealed.exchange_summary')}</span>
      ) : (
        <span className="text-sm font-bold">
          {money(transaction.unitPriceCents, language)} <span className="text-xs font-normal text-foreground/45">× {transaction.quantity}</span>
        </span>
      )}
      <span className="text-xs text-foreground/50">
        {transaction.voided ? t('tcg.sealed.transaction_voided') : isExchange ? t('tcg.sealed.exchange') : transaction.allocationMethod.toUpperCase()}
      </span>
      <div className="flex items-center gap-2 sm:justify-end">
        <Button variant="ghost" size="icon-sm" className="min-h-11 min-w-11" type="button" onClick={onEdit} aria-label={t('tcg.sealed.edit')} title={t('tcg.sealed.edit')}>
          <Pencil aria-hidden="true" />
        </Button>
        {!transaction.voided ? (
          <Button variant="ghost" size="icon-sm" className="min-h-11 min-w-11" type="button" onClick={onVoid} disabled={voiding} aria-busy={voiding} aria-label={t('tcg.sealed.void')} title={t('tcg.sealed.void')}>
            {voiding ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Ban aria-hidden="true" />}
          </Button>
        ) : null}
      </div>
      {voidError ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-destructive/30 bg-destructive/10 p-3 sm:col-span-full" role="alert">
          <p className="text-sm text-destructive">{voidError}</p>
          <Button type="button" size="sm" variant="outline" onClick={onRetryVoid} disabled={!onRetryVoid}>
            {t('tcg.sealed.retry')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
