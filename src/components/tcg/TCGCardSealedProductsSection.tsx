'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Package } from 'lucide-react';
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

  return (
    <section
      aria-labelledby="tcg-card-sealed-products-heading"
      className="space-y-3 rounded-xl border border-border/60 bg-card/40 p-4 sm:p-5"
    >
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Package className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3
            id="tcg-card-sealed-products-heading"
            className="text-xs font-black uppercase tracking-[0.18em] text-foreground"
          >
            {t('tcg.sealed.metadata.found_in_sealed')}
          </h3>
        </div>
        <p className="text-xs text-foreground/65">
          {t('tcg.sealed.metadata.found_in_sealed_hint')}
        </p>
      </div>

      <ul className="grid gap-2 sm:grid-cols-2">
        {products.map((product) => {
          const releaseLabel = formatPokepediaReleaseDate(
            product.releaseDateFr,
            product.releaseDatePrecision,
            language,
          );
          return (
            <li
              key={`${product.cardmarketProductId}-${product.isJumbo ? 'j' : 's'}-${product.isStamped ? 't' : 'n'}`}
              className="flex flex-col rounded-sm border border-border/60 bg-background/25 transition-colors hover:border-primary/40"
            >
              <Link
                href={localeHref(`/tcg/sealed/market/${product.cardmarketProductId}`)}
                className="flex min-h-11 flex-1 flex-col justify-between gap-2 p-3 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <div className="min-w-0">
                  <p className="line-clamp-2 text-sm font-bold text-foreground">
                    {product.nameFr ?? product.name}
                  </p>
                  <p className="mt-1 text-xs text-foreground/65">
                    {product.categoryName}
                    {releaseLabel ? ` · ${releaseLabel}` : ''}
                  </p>
                </div>
                {product.isJumbo || product.isStamped ? (
                  <div className="flex flex-wrap gap-1.5">
                    {product.isJumbo ? (
                      <span className="inline-flex items-center rounded-sm border border-border/60 bg-card/60 px-2 py-0.5 text-[11px] font-bold text-foreground/75">
                        {t('tcg.sealed.metadata.jumbo')}
                      </span>
                    ) : null}
                    {product.isStamped ? (
                      <span
                        title={product.stampText || undefined}
                        className="inline-flex items-center rounded-sm border border-primary/35 bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary"
                      >
                        {product.stampText
                          ? `${t('tcg.sealed.metadata.stamped')} · ${product.stampText}`
                          : t('tcg.sealed.metadata.stamped')}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>

      {attributionSourceUrl ? (
        <div className="border-t border-border/50 pt-2">
          <a
            href={attributionSourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-foreground/65 underline-offset-4 transition-colors hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span>{t('tcg.sealed.metadata.source_attribution')}</span>
            <ExternalLink size={13} aria-hidden="true" />
          </a>
        </div>
      ) : null}
    </section>
  );
}
