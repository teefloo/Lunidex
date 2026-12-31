'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Copy, Plus, Trash2, Heart, ListOrdered, AlertCircle } from 'lucide-react';
import type { TCGCard, TCGSet } from '@/types/tcg';
import { useTranslation } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { useMounted } from '@/hooks/useMounted';
import { useLocaleHref } from '@/hooks/useLocaleHref';
import { usePrimeDexStore } from '@/store/primedex';
import { cn } from '@/lib/utils';
import {
  getWishlistSuggestions,
  sortByRarityWeight,
  formatWishlistCopyPaste,
} from '@/lib/tcg-collection';
import { TCGCardDetailModal } from './TCGCardDetailModal';
import { TCGRarityBadge } from './TCGRarityBadge';
import { TCGCardImage } from './TCGCardImage';
import type { TCGCardLanguage } from '@/lib/tcg-language';
import { decodeTCGCollectionKey } from '@/lib/tcg-collections';
import { trackProductEvent } from '@/lib/product-measurement';

interface TCGWishlistContentProps {
  setsMap: Map<string, { set: TCGSet; cards: TCGCard[] }>;
  tcgLanguage?: TCGCardLanguage;
}

type WishlistSort = 'rarity' | 'set' | 'name';

export function TCGWishlistContent({ setsMap, tcgLanguage }: TCGWishlistContentProps) {
  const { t } = useTranslation();
  const localeHref = useLocaleHref();
  const mounted = useMounted();
  const tcgWishlistCards = usePrimeDexStore((state) => state.tcgWishlistCards);
  const tcgOwnedCards = usePrimeDexStore((state) => state.tcgOwnedCards);
  const tcgActiveSets = usePrimeDexStore((state) => state.tcgActiveSets);
  const tcgActiveCollections = usePrimeDexStore((state) => state.tcgActiveCollections);
  const toggleTCGWishlist = usePrimeDexStore((state) => state.toggleTCGWishlist);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sortBy, setSortBy] = useState<WishlistSort>('rarity');
  const [selectedCard, setSelectedCard] = useState<TCGCard | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const ownedIds = useMemo(() => new Set(tcgOwnedCards), [tcgOwnedCards]);
  const wishlistIds = useMemo(() => new Set(tcgWishlistCards), [tcgWishlistCards]);

  const activeSetIds = useMemo(() => new Set([
    ...tcgActiveSets,
    ...tcgActiveCollections
      .map((key) => decodeTCGCollectionKey(key)?.setId)
      .filter((setId): setId is string => Boolean(setId)),
  ]), [tcgActiveCollections, tcgActiveSets]);

  const suggestions = useMemo(
    () => getWishlistSuggestions(setsMap, ownedIds, [...activeSetIds]),
    [setsMap, ownedIds, activeSetIds],
  );

  const manualCards = useMemo(() => {
    const cards: TCGCard[] = [];
    for (const [, { cards: setCards }] of setsMap) {
      for (const card of setCards) {
        if (wishlistIds.has(card.id) && !ownedIds.has(card.id)) {
          cards.push(card);
        }
      }
    }
    return cards;
  }, [setsMap, wishlistIds, ownedIds]);

  const sortedSuggestions = useMemo(() => {
    if (sortBy === 'rarity') return sortByRarityWeight(suggestions.filter((c) => !wishlistIds.has(c.id)));
    if (sortBy === 'name') return [...suggestions].filter((c) => !wishlistIds.has(c.id)).sort((a, b) => a.name.localeCompare(b.name));
    return [...suggestions].filter((c) => !wishlistIds.has(c.id));
  }, [suggestions, sortBy, wishlistIds]);

  const sortedManual = useMemo(() => {
    if (sortBy === 'rarity') return sortByRarityWeight(manualCards);
    if (sortBy === 'name') return [...manualCards].sort((a, b) => a.name.localeCompare(b.name));
    return [...manualCards].sort((a, b) => (a.set?.name ?? '').localeCompare(b.set?.name ?? ''));
  }, [manualCards, sortBy]);

  const handleCopy = async () => {
    const text = formatWishlistCopyPaste(sortedManual);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      toast.error(t('common.copy_failed'));
    }
  };

  if (!mounted) return null;

  return (
    <div className="space-y-8">
      {/* Suggestions */}
      {activeSetIds.size > 0 && sortedSuggestions.length > 0 && (
        <div className="tcg-wishlist-suggestions">
          <div className="mb-4 flex items-center gap-2">
            <Heart className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-muted-foreground">
              {t('tcg.wishlist_suggestions_title', { count: sortedSuggestions.length })}
            </h2>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {sortedSuggestions.slice(0, 30).map((card) => (
              <div
                key={card.id}
                className="group relative aspect-[2.15/3] overflow-hidden rounded-lg border border-border/20 bg-card/60 text-left transition-all hover:border-primary/30"
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCard(card);
                    setIsModalOpen(true);
                  }}
                  aria-label={t('tcg.open_card_detail', { name: card.name })}
                  className="relative h-full w-full overflow-hidden text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <TCGCardImage
                    card={card}
                    sizes="(min-width: 1280px) 12vw, (min-width: 768px) 20vw, 40vw"
                    className="object-contain opacity-80 transition-opacity group-hover:opacity-100"
                  />
                  <div className="pointer-events-none absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/70 to-transparent p-2 pt-6">
                    <p className="truncate text-[11px] font-black uppercase text-white drop-shadow-md">
                      {card.name}
                    </p>
                    <p className="text-[11px] text-white/60">{card.set?.name}</p>
                  </div>
                </button>
                <div className="pointer-events-none absolute right-1 top-1">
                  <TCGRarityBadge rarity={card.rarity} />
                </div>
                <div className="absolute left-1 top-1">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleTCGWishlist(card.id);
                      void trackProductEvent('tcg_first_card_interacted', undefined, undefined, { set_id: card.set?.id, interaction: 'wishlist' });
                    }}
                    aria-label={t('tcg.add_to_wishlist_aria', { name: card.name })}
                    title={t('tcg.add_to_wishlist_aria', { name: card.name })}
                    className="flex min-h-11 min-w-11 items-center justify-center rounded-full bg-primary/85 text-primary-foreground transition-colors hover:bg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Manual wishlist */}
      <div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ListOrdered className="h-4 w-4 text-foreground/40" />
            <h2 className="text-sm font-semibold text-muted-foreground">
              {t('tcg.wishlist_manual_title', { count: sortedManual.length })}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as WishlistSort)}
              aria-label={t('tcg.wishlist_sort_rarity')}
              className="min-h-11 rounded-full border border-border/40 bg-card/60 px-3 text-[11px] font-bold uppercase tracking-[0.06em] text-foreground focus:border-primary/40 focus:outline-none"
            >
              <option value="rarity">{t('tcg.wishlist_sort_rarity')}</option>
              <option value="set">{t('tcg.wishlist_sort_set')}</option>
              <option value="name">{t('tcg.wishlist_sort_name')}</option>
            </select>
            <button
              type="button"
              onClick={handleCopy}
              className={cn(
                'flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-[11px] font-black uppercase tracking-[0.08em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                copied
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500'
                  : 'border-border/40 bg-card/60 text-foreground/50 hover:border-primary/30 hover:text-primary',
              )}
            >
              <Copy className="h-3 w-3" />
              {copied ? t('tcg.copied') : t('tcg.copy')}
            </button>
          </div>
        </div>

        {sortedManual.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <AlertCircle className="mb-3 h-8 w-8 text-foreground/20" />
            <p className="text-sm font-black uppercase tracking-[0.1em] text-foreground/30">
              {t('tcg.wishlist_empty')}
            </p>
            <p className="mt-1 text-xs text-foreground/25">
              {t('tcg.wishlist_empty_desc')}
            </p>
            <Link
              href={localeHref('/tcg')}
              className="mt-4 inline-flex min-h-11 items-center justify-center rounded-sm border border-primary/40 px-4 text-xs font-black uppercase tracking-[0.08em] text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t('tcg.nav_catalog')}
            </Link>
          </div>
        ) : (
          <div className="divide-y divide-border/20 rounded-sm border border-border/30 bg-card/40">
            {sortedManual.map((card) => (
              <div
                key={card.id}
                className="flex w-full items-center gap-3 p-3 text-left transition-colors hover:bg-muted/40"
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCard(card);
                    setIsModalOpen(true);
                  }}
                  aria-label={t('tcg.open_card_detail', { name: card.name })}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                >
                  <div className="relative h-14 w-10 shrink-0 overflow-hidden rounded-md">
                    <TCGCardImage
                      card={card}
                      fill
                      sizes="40px"
                      className="object-contain"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold">{card.name}</p>
                    <p className="truncate text-[11px] font-bold uppercase tracking-[0.06em] text-foreground/40">
                      {card.set?.name} — #{card.localId}
                    </p>
                  </div>
                  <TCGRarityBadge rarity={card.rarity} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    toggleTCGWishlist(card.id);
                    void trackProductEvent('tcg_first_card_interacted', undefined, undefined, { set_id: card.set?.id, interaction: 'wishlist' });
                  }}
                  aria-label={t('tcg.remove_from_wishlist_aria', { name: card.name })}
                  title={t('tcg.remove_from_wishlist_aria', { name: card.name })}
                  className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-foreground/30 transition-colors hover:bg-rose-500/15 hover:text-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Empty state */}
      {activeSetIds.size === 0 && sortedManual.length === 0 && (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <p className="text-sm font-black uppercase tracking-[0.1em] text-foreground/30">
            {t('tcg.no_suggestions')}
          </p>
          <p className="mt-1 text-xs text-foreground/25">
            {t('tcg.no_suggestions_desc')}
          </p>
        </div>
      )}

      {selectedCard && (
        <TCGCardDetailModal
          card={selectedCard}
          tcgLanguage={tcgLanguage}
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
        />
      )}
    </div>
  );
}
