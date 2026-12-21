'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, ExternalLink, Package } from 'lucide-react';
import { useTranslation } from '@/lib/i18n';
import { useClientLanguage, useLocaleHref } from '@/hooks/useLocaleHref';
import { fetchSealedProductsForCard } from '@/lib/api/tcg-sealed';
import { formatPokepediaReleaseDate } from './sealed/SealedMetadataSection';

export interface TCGCardSealedProductsSectionProps {
  cardId: string;
  setCode?: string;
  cardNumber?: string;
  enabled: boolean;
}

function compactCategoryLabel(categoryName: string): string {
  return categoryName.replace(/^Pok[eé]mon\s+/i, '').trim() || categoryName;
}

export function TCGCardSealedProductsSection({
  cardId,
  setCode,
  cardNumber,
  enabled,
}: TCGCardSealedProductsSectionProps) {
  const { t } = useTranslation();
  const localeHref = useLocaleHref();
  const language = useClientLanguage();

  const { data } = useQuery({
    queryKey: ['tcg-card-sealed-products', cardId, setCode ?? '', cardNumber ?? ''],
    queryFn: ({ signal }) =>
      fetchSealedProductsForCard(cardId, { setCode, cardNumber, signal }),
    staleTime: 10 * 60_000,
    retry: 1,
    enabled: Boolean(enabled && cardId),
  });

  const products = data?.products ?? [];
  if (products.length === 0) return null;

  const attributionSourceUrl = products[0]?.sourceUrl;
  const formatPrice = (cents: number) =>
    new Intl.NumberFormat(language, { style: 'currency', currency: 'EUR' }).format(cents / 100);

  return (
    <section
      aria-labelledby="tcg-card-sealed-products-heading"
      className="space-y-3 rounded-2xl bg-card/55 p-4 ring-1 ring-border/40 sm:p-5"
    >
      <div className="space-y-0.5">
        <h3
          id="tcg-card-sealed-products-heading"
          className="text-sm font-semibold tracking-tight text-foreground"
        >
          {t('tcg.sealed.metadata.found_in_sealed')}
        </h3>
        <p className="text-xs text-foreground/55">
          {t('tcg.sealed.metadata.found_in_sealed_hint')}
        </p>
      </div>

      <ul className="grid gap-2.5">
        {products.map((product) => {
          const releaseLabel = formatPokepediaReleaseDate(
            product.releaseDateFr,
            product.releaseDatePrecision,
            language,
          );
          const hasPrice =
            typeof product.latestTrendCents === 'number' && product.latestTrendCents > 0;
          const displayName = product.nameFr ?? product.name;

          return (
            <li
              key={`${product.cardmarketProductId}-${product.isJumbo ? 'j' : 's'}-${product.isStamped ? 't' : 'n'}`}
              className="min-w-0"
            >
              <Link
                href={localeHref(`/tcg/sealed/market/${product.cardmarketProductId}`)}
                className="group flex min-h-16 items-center gap-3.5 rounded-xl bg-background/60 p-2.5 ring-1 ring-border/40 transition-all hover:bg-background hover:shadow-sm hover:ring-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted/40 p-1.5 sm:h-14 sm:w-14">
                  {product.imageAvailable === true ? (
                    <Image
                      src={`/api/tcg/sealed/products/${product.cardmarketProductId}/image`}
                      alt={t('tcg.sealed.image_alt', { name: displayName })}
                      width={56}
                      height={56}
                      unoptimized
                      loading="lazy"
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <Package className="h-6 w-6 text-foreground/30" strokeWidth={1.5} aria-hidden="true" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm font-semibold leading-snug text-foreground">
                    {displayName}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <p className="min-w-0 text-xs text-foreground/60">
                      {compactCategoryLabel(product.categoryName)}
                      {releaseLabel ? ` · ${releaseLabel}` : ''}
                    </p>
                    {hasPrice ? (
                      <span className="shrink-0 text-xs font-semibold tabular-nums text-foreground sm:text-sm">
                        {formatPrice(product.latestTrendCents as number)}
                      </span>
                    ) : null}
                  </div>
                  {product.isJumbo || product.isStamped ? (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {product.isJumbo ? (
                        <span className="inline-flex items-center rounded-full bg-muted/70 px-2 py-0.5 text-[10px] font-medium text-foreground/75">
                          {t('tcg.sealed.metadata.jumbo')}
                        </span>
                      ) : null}
                      {product.isStamped ? (
                        <span
                          title={product.stampText || undefined}
                          className="inline-flex items-center rounded-full bg-primary/12 px-2 py-0.5 text-[10px] font-medium text-primary"
                        >
                          {product.stampText
                            ? `${t('tcg.sealed.metadata.stamped')} · ${product.stampText}`
                            : t('tcg.sealed.metadata.stamped')}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <ChevronRight
                  className="h-4 w-4 shrink-0 text-foreground/35 transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
                  aria-hidden="true"
                />
              </Link>
            </li>
          );
        })}
      </ul>

      {attributionSourceUrl ? (
        <div className="pt-1">
          <a
            href={attributionSourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-foreground/50 underline-offset-4 transition-colors hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span>{t('tcg.sealed.metadata.source_attribution')}</span>
            <ExternalLink size={11} aria-hidden="true" />
          </a>
        </div>
      ) : null}
    </section>
  );
}
