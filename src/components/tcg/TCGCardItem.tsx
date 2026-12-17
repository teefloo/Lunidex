'use client';

import { memo, useEffect, useState } from 'react';
import type { ReactNode, RefCallback } from 'react';
import { PackageCheck, Plus } from 'lucide-react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import type { TCGCard } from '@/types/tcg';
import { useTranslation } from '@/lib/i18n';
import { useMounted } from '@/hooks/useMounted';
import { cn } from '@/lib/utils';
import { usePrimeDexStore } from '@/store/primedex';
import { useShallow } from 'zustand/react/shallow';
import { useLocaleHref } from '@/hooks/useLocaleHref';
import { TCGHolographicCard } from './TCGHolographicCard';
import { encodeTCGCollectionKey, getTCGDefaultPhysicalVariant } from '@/lib/tcg-collections';
import type { TCGCardLanguage } from '@/lib/tcg-language';
import { getTCGCategoryLabel, getTCGRarityLabel } from '@/lib/tcg-labels';
import { trackProductEvent } from '@/lib/product-measurement';
import { getTCGCardOwnershipTogglePresentation } from '@/lib/tcg-card-ownership-actions';
import { getTCGCardAccessibleName } from '@/lib/tcg-album-card-actions';
import { TCGMarketSummary } from './TCGMarketSummary';
import { TCGRarityBadge } from './TCGRarityBadge';
import { getTCGCardForCatalog, needsTCGCardVisualMetadata } from '@/lib/api/tcg';
import { tcgKeys } from '@/lib/api/keys';

interface TCGCatalogVisualMetadataProps {
  card: TCGCard;
  language: TCGCardLanguage;
  children: (displayCard: TCGCard, articleRef: RefCallback<HTMLElement>) => ReactNode;
}

function TCGCatalogVisualMetadata({ card, language, children }: TCGCatalogVisualMetadataProps) {
  const mounted = useMounted();
  const [articleElement, setArticleElement] = useState<HTMLElement | null>(null);
  const [nearViewport, setNearViewport] = useState(false);
  const needsMetadata = needsTCGCardVisualMetadata(card);

  useEffect(() => {
    if (!needsMetadata || !articleElement || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      setNearViewport(true);
      observer.disconnect();
    }, { rootMargin: '500px 0px' });
    observer.observe(articleElement);
    return () => observer.disconnect();
  }, [articleElement, needsMetadata]);

  const isNearViewport = nearViewport || typeof IntersectionObserver === 'undefined';
  const { data: visualMetadata } = useQuery({
    queryKey: [...tcgKeys.card(card.id, language), 'catalog-visual'],
    queryFn: ({ signal }) => getTCGCardForCatalog(card.id, language, signal),
    enabled: mounted && needsMetadata && isNearViewport,
    staleTime: 60 * 60 * 1000,
  });

  return children(visualMetadata ?? card, setArticleElement);
}

interface TCGCardItemProps {
  card: TCGCard;
  index?: number;
  onClick?: (card: TCGCard) => void;
  getCardHref?: (card: TCGCard) => string;
  variant?: 'default' | 'compact' | 'list';
  catalogView?: boolean;
  tcgLanguage?: TCGCardLanguage;
  collectionKey?: string;
}

export const TCGCardItem = memo(function TCGCardItem({
  card,
  index = 0,
  onClick,
  getCardHref,
  variant = 'default',
  catalogView = false,
  tcgLanguage,
  collectionKey,
}: TCGCardItemProps) {
  const { t } = useTranslation();
  const mounted = useMounted();
  const localeHref = useLocaleHref();
  const {
    toggleTCGOwned,
    removeTCGCollectionCard,
    setTCGCollectionVariantQuantity,
    browseLanguage,
    resolvedCollectionKey,
    storeOwned,
  } = usePrimeDexStore(useShallow((state) => {
    const selectedLanguage = tcgLanguage ?? state.tcgBrowseLanguage;
    const candidateCollectionKey = card.set?.id
      ? encodeTCGCollectionKey(selectedLanguage, card.set.id)
      : null;
    const resolvedKey = collectionKey
      ?? (candidateCollectionKey && state.tcgCollections.includes(candidateCollectionKey)
        ? candidateCollectionKey
        : null);

    return {
      toggleTCGOwned: state.toggleTCGOwned,
      removeTCGCollectionCard: state.removeTCGCollectionCard,
      setTCGCollectionVariantQuantity: state.setTCGCollectionVariantQuantity,
      browseLanguage: state.tcgBrowseLanguage,
      resolvedCollectionKey: resolvedKey,
      storeOwned: resolvedKey
        ? state.isTCGCollectionCardOwned(resolvedKey, card.id)
        : state.tcgOwnedCards.includes(card.id),
    };
  }));

  const selectedLanguage = tcgLanguage ?? browseLanguage;

  const owned = mounted && storeOwned;
  const ownershipPresentation = getTCGCardOwnershipTogglePresentation(owned);
  const isList = variant === 'list';
  const detailClassName = catalogView
    ? cn('min-w-0 flex flex-1 flex-col gap-1', isList && 'py-1')
    : cn('min-w-0 flex-1 space-y-3', isList && 'py-1');

  const renderCard = (displayCard: TCGCard, articleRef?: RefCallback<HTMLElement>) => {
    const accessibleCardName = getTCGCardAccessibleName(displayCard.name, displayCard.localId);

    return (
      <article
      ref={articleRef}
      className={cn(
        'tcg-product-card flex h-full flex-col gap-3',
        isList && 'sm:flex-row sm:items-start',
      )}
    >
      <TCGHolographicCard
        card={displayCard}
        onClick={onClick}
        priority={index === 0}
        quality="high"
        noFrame={isList}
        className={cn(
          'w-full',
          isList && 'sm:w-[128px] sm:shrink-0',
        )}
        sizes={isList ? '128px' : '(min-width: 1280px) 18vw, (min-width: 768px) 24vw, 92vw'}
      />

      <div className={detailClassName}>
        {catalogView ? (
          <>
            <div className="min-w-0">
              <h3 className="line-clamp-2 min-h-7 overflow-hidden break-normal text-sm font-black leading-snug tracking-tight text-foreground">
                <Link
                  href={getCardHref?.(displayCard) ?? `${localeHref(`/tcg/cards/${displayCard.id}`)}?tcgLang=${encodeURIComponent(selectedLanguage)}`}
                  prefetch={false}
                  onClick={(event) => event.stopPropagation()}
                  title={displayCard.name}
                  aria-label={displayCard.name}
                  className="block max-w-full transition-colors hover:text-primary"
                >
                  {displayCard.name}
                </Link>
              </h3>
              <p
                title={displayCard.set?.name}
                className="line-clamp-2 min-h-5 overflow-hidden break-normal text-[11px] font-bold leading-snug tracking-wide text-foreground/60 sm:text-xs"
              >
                {displayCard.set?.id ? (
                  <Link
                    href={`${localeHref(`/tcg/sets/${encodeURIComponent(displayCard.set.id)}`)}?tcgLang=${encodeURIComponent(selectedLanguage)}`}
                    prefetch={false}
                    onClick={(event) => event.stopPropagation()}
                    title={displayCard.set.name}
                    aria-label={displayCard.set.name}
                    className="block max-w-full transition-colors hover:text-primary"
                  >
                    {displayCard.set.name}
                  </Link>
                ) : (
                  displayCard.set?.name ?? t('tcg.unknown')
                )}
              </p>
            </div>

            <div className="flex min-w-0 items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wide text-foreground/65">
              <span className="inline-flex min-h-7 shrink-0 items-center rounded-sm border border-border/40 bg-muted/40 px-1.5 tabular-nums">
                {displayCard.localId ? `#${displayCard.localId}` : '—'}
              </span>
              <TCGRarityBadge
                rarity={displayCard.rarity}
                compact
                className="shrink-0"
              />
            </div>

            <TCGMarketSummary card={displayCard} catalogView />
          </>
        ) : (
          <>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <h3 className="line-clamp-2 max-w-full overflow-hidden break-words text-xs font-black uppercase tracking-tight text-foreground sm:text-[13px]">
                  <Link
                    href={getCardHref?.(displayCard) ?? `${localeHref(`/tcg/cards/${displayCard.id}`)}?tcgLang=${encodeURIComponent(selectedLanguage)}`}
                    prefetch={false}
                    onClick={(event) => event.stopPropagation()}
                    className="inline-block min-h-11 max-w-full py-2 align-middle transition-colors hover:text-primary"
                  >
                    {displayCard.name}
                  </Link>
                </h3>
                <p className="mt-0.5 line-clamp-2 whitespace-normal break-words text-[11px] font-black uppercase leading-snug tracking-[0.1em] text-foreground/60 sm:text-xs">
                  {displayCard.set?.id ? (
                    <Link
                      href={`${localeHref(`/tcg/sets/${encodeURIComponent(displayCard.set.id)}`)}?tcgLang=${encodeURIComponent(selectedLanguage)}`}
                      prefetch={false}
                      onClick={(event) => event.stopPropagation()}
                      className="block min-h-11 max-w-full py-2 leading-snug transition-colors hover:text-primary [overflow-wrap:anywhere]"
                    >
                      {displayCard.set.name}
                    </Link>
                  ) : (
                    displayCard.set?.name ?? t('tcg.unknown')
                  )}
                </p>
              </div>

              <span className="min-w-0 max-w-[48%] break-words rounded-sm border border-border/50 bg-card/65 px-1 py-0.5 text-right text-[11px] font-black uppercase leading-tight tracking-[0.1em] text-foreground/70 sm:max-w-none sm:shrink-0 sm:text-xs">
                {getTCGRarityLabel(displayCard.rarity, t)}
              </span>
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-1 text-[10px] font-black uppercase tracking-[0.08em] text-foreground/65 sm:text-xs">
              <span className="shrink-0 rounded-sm border border-border/40 bg-muted/40 px-1.5 py-0.5 tabular-nums">#{displayCard.localId}</span>
              {displayCard.category && (
                <span className="shrink-0 rounded-sm border border-border/40 bg-muted/40 px-1.5 py-0.5">
                  {getTCGCategoryLabel(displayCard.category, t)}
                </span>
              )}
              {displayCard.hp ? (
                <span className="shrink-0 rounded-sm border border-border/40 bg-muted/40 px-1.5 py-0.5">
                  HP {displayCard.hp}
                </span>
              ) : null}
            </div>

            <TCGMarketSummary card={displayCard} compact />

            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                void trackProductEvent('tcg_first_card_interacted', undefined, undefined, { set_id: displayCard.set?.id, interaction: 'ownership' });
                if (!resolvedCollectionKey) {
                  toggleTCGOwned(card.id);
                } else if (owned) {
                  removeTCGCollectionCard(resolvedCollectionKey, card.id);
                } else {
                  setTCGCollectionVariantQuantity(
                    resolvedCollectionKey,
                    card.id,
                    getTCGDefaultPhysicalVariant(displayCard.variants) ?? 'unspecified',
                    1,
                  );
                }
              }}
              className={cn(
                'touch-target inline-flex min-h-11 w-full items-center justify-center gap-1 rounded-lg border text-[11px] font-black uppercase tracking-[0.08em] transition-[color,background-color,border-color]',
                owned
                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400'
                  : 'border-border/45 bg-card/60 text-foreground/45 hover:border-emerald-500/30 hover:bg-emerald-500/10 hover:text-emerald-400',
              )}
              aria-pressed={ownershipPresentation.pressed}
              aria-label={t(ownershipPresentation.ariaLabelKey, { name: accessibleCardName })}
            >
              {owned
                ? <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />
                : <Plus className="h-3.5 w-3.5" aria-hidden="true" />}
              {t(ownershipPresentation.labelKey)}
            </button>
          </>
        )}
      </div>
      </article>
    );
  };

  if (catalogView) {
    return (
      <TCGCatalogVisualMetadata card={card} language={selectedLanguage}>
        {(displayCard, articleRef) => renderCard(displayCard, articleRef)}
      </TCGCatalogVisualMetadata>
    );
  }

  return renderCard(card);
});

export const TCGCardItemSkeleton = () => {
  return <div className="aspect-[2.15/3] rounded-[0.95rem] bg-card/50 animate-pulse" />;
};

export type { TCGCardItemProps };
