'use client';

import type { TFunction } from 'i18next';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { toast } from '@/lib/toast';
import '@/styles/pokemon-cards-css.css';
import '@/styles/tcg-card-overrides.css';
import {
  X,
  Zap,
  Box,
  Brush,
  ExternalLink,
  Activity,
  Info,
  Sparkles,
  Shield,
  ScrollText,
  BadgeDollarSign,
  FolderPlus,
  ShoppingBag,
} from 'lucide-react';
import type { TCGCard, TCGCardAbility, TCGCardAttack, TCGCardCategory } from '@/types/tcg';
import { useTranslation } from '@/lib/i18n';
import { useMounted } from '@/hooks/useMounted';
import type { TCGDemoOwnership } from '@/hooks/useTCGDemoOwnership';
import { useClientLanguage, useLocaleHref } from '@/hooks/useLocaleHref';
import { usePrimeDexStore } from '@/store/primedex';
import { hasSyncAccess, requestSyncAccess } from '@/store/sync-access';
import { getTCGCard } from '@/lib/api/tcg';
import { tcgKeys } from '@/lib/api/keys';
import { getCardMarketValue } from '@/lib/tcg-collection';
import { getTCGCardAccessibleName } from '@/lib/tcg-album-card-actions';
import { usePriceHistoryCapture } from '@/hooks/usePriceHistory';
import { DEFAULT_TCG_DISPLAY_CURRENCY } from '@/lib/tcg-currency';
import { getCardmarketProductUrl } from '@/lib/tcg-marketplace';
import { cn } from '@/lib/utils';
import { getTCGCardImageCandidates } from '@/lib/tcg-images';
import { TCGHolographicCard } from './TCGHolographicCard';
import { TCGImageWithFallback } from './TCGImageWithFallback';
import {
  encodeTCGCollectionKey,
  getTCGCollectionCardOwnerships,
  getTCGDefaultPhysicalVariant,
  isTCGCollectionCardOwned,
} from '@/lib/tcg-collections';
import type { TCGCardLanguage } from '@/lib/tcg-language';
import { getTCGRarityLabel } from '@/lib/tcg-labels';
import { TCGCollectionVariantSheet } from './TCGCollectionVariantSheet';
import { TCGCustomCollectionPicker } from './TCGCustomCollectionPicker';
import { trackProductEvent } from '@/lib/product-measurement';
import { markPwaInstallEngagement } from '@/lib/pwa-install-trigger';
import { getFocusTrapTarget } from '@/lib/focus-management';
import { isTCGIllustratorCredit } from '@/lib/tcg-illustrators';
import { TCGIllustratorLink } from './TCGIllustratorLink';
import { showTCGCollectionMilestoneToast, type TCGCollectionMilestone } from './TCGCollectionMilestoneToast';
import {
  getTCGCardDetailCollectionPresentation,
  getTCGCardOwnershipTogglePresentation,
} from '@/lib/tcg-card-ownership-actions';

// Lazy-load the heavy Recharts-based chart only when the card detail is open.
const PriceChart = dynamic(
  () => import('./PriceChart').then((m) => ({ default: m.PriceChart })),
  { ssr: false, loading: () => <div className="h-48 animate-pulse rounded-xl bg-foreground/5" /> },
);

const TCGInvestmentForm = dynamic(
  () => import('./TCGInvestmentForm').then((module) => module.TCGInvestmentForm),
  { ssr: false },
);

const TCGCardSealedProductsSection = dynamic(
  () => import('./TCGCardSealedProductsSection').then((module) => module.TCGCardSealedProductsSection),
  { ssr: false },
);

export interface TCGCardDetailContentProps {
  presentation: 'modal' | 'page';
  card: TCGCard | null;
  isOpen?: boolean;
  onClose?: () => void;
  onWishlistAdded?: () => void;
  priority?: boolean;
  tcgLanguage?: TCGCardLanguage;
  collectionKey?: string;
  onOwnershipChange?: (owned: boolean) => TCGCollectionMilestone | null;
  demoOwnership?: TCGDemoOwnership;
}

const NOOP = () => undefined;
const RETURN_FALSE = () => false;
const EMPTY_STRING_LIST: string[] = [];

export function TCGCardDetailContent({
  presentation,
  card,
  isOpen = true,
  onClose,
  onWishlistAdded,
  priority = true,
  tcgLanguage,
  collectionKey,
  onOwnershipChange,
  demoOwnership,
}: TCGCardDetailContentProps) {
  const isModal = presentation === 'modal';
  const Heading = isModal ? 'h2' : 'h1';
  const { t } = useTranslation();
  const mounted = useMounted();
  const localeHref = useLocaleHref();
  const interfaceLanguage = useClientLanguage();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const imageViewerCloseButtonRef = useRef<HTMLButtonElement>(null);
  const imageViewerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const purchaseButtonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const addTCGCompare = usePrimeDexStore((state) => state.addTCGCompare) ?? NOOP;
  const removeTCGCompare = usePrimeDexStore((state) => state.removeTCGCompare) ?? NOOP;
  const isTCGCompared = usePrimeDexStore((state) => state.isTCGCompared) ?? RETURN_FALSE;
  const toggleTCGOwned = usePrimeDexStore((state) => state.toggleTCGOwned) ?? NOOP;
  const removeTCGCollectionCard = usePrimeDexStore((state) => state.removeTCGCollectionCard) ?? NOOP;
  const setTCGCollectionVariantQuantity = usePrimeDexStore((state) => state.setTCGCollectionVariantQuantity) ?? NOOP;
  const storedTCGCollections = usePrimeDexStore((state) => state.tcgCollections);
  const tcgCollections = mounted ? storedTCGCollections : EMPTY_STRING_LIST;
  const storedTCGCompareList = usePrimeDexStore((state) => state.tcgCompareList);
  const tcgCollectionCards = usePrimeDexStore((state) => state.tcgCollectionCards);
  const toggleTCGWishlist = usePrimeDexStore((state) => state.toggleTCGWishlist) ?? NOOP;
  const isTCGOwned = usePrimeDexStore((state) => state.isTCGOwned) ?? RETURN_FALSE;
  const isTCGWishlist = usePrimeDexStore((state) => state.isTCGWishlist) ?? RETURN_FALSE;
  const browseLanguage = usePrimeDexStore((state) => state.tcgBrowseLanguage);
  const storedDisplayCurrency = usePrimeDexStore((state) => state.tcgDisplayCurrency);
  const displayCurrency = mounted ? storedDisplayCurrency : DEFAULT_TCG_DISPLAY_CURRENCY;
  // Card data follows the independent TCG language, never the interface
  // locale prefix. Collection albums pass their fixed language explicitly.
  const resolvedLang = mounted ? (tcgLanguage ?? browseLanguage) : (tcgLanguage ?? 'en');
  usePriceHistoryCapture(card?.id ?? '', resolvedLang, Boolean(card && isOpen && mounted));
  useEffect(() => {
    if (mounted && isOpen && card) markPwaInstallEngagement();
    if (mounted && isOpen && card && !demoOwnership) void trackProductEvent('tcg_first_card_interacted', undefined, undefined, { set_id: card.set?.id, tcg_language: resolvedLang, interaction: 'view' });
  }, [card, isOpen, mounted, resolvedLang, demoOwnership]);
  const [isVariantSheetOpen, setIsVariantSheetOpen] = useState(false);
  const [isCustomCollectionsOpen, setIsCustomCollectionsOpen] = useState(false);
  const [isPurchaseFormOpen, setIsPurchaseFormOpen] = useState(false);
  const [isCardImageViewerOpen, setIsCardImageViewerOpen] = useState(false);
  const [previousIsOpen, setPreviousIsOpen] = useState(isOpen);
  // Reset before committing a closed modal, including closure by its parent.
  // An effect would first commit the stale nested-dialog state and render again.
  if (previousIsOpen !== isOpen) {
    setPreviousIsOpen(isOpen);
    if (!isOpen) {
      setIsVariantSheetOpen(false);
      setIsCustomCollectionsOpen(false);
      setIsPurchaseFormOpen(false);
      setIsCardImageViewerOpen(false);
    }
  }

  useEffect(() => {
    if (!isModal || !isOpen || !mounted) return;

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [isModal, isOpen, mounted]);

  useEffect(() => {
    if (!isModal || !isOpen || isCardImageViewerOpen || isVariantSheetOpen || isCustomCollectionsOpen || isPurchaseFormOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose?.();
        return;
      }
      if (event.key !== 'Tab') return;

      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ));
      const activeElement = document.activeElement;
      const destination = getFocusTrapTarget({
        backwards: event.shiftKey,
        focusIsInside: activeElement instanceof HTMLElement && focusable.includes(activeElement),
        focusIsFirst: activeElement === focusable[0],
        focusIsLast: activeElement === focusable[focusable.length - 1],
        focusableCount: focusable.length,
      });
      if (destination) {
        event.preventDefault();
        focusable[destination === 'first' ? 0 : focusable.length - 1]?.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isModal, isOpen, isCardImageViewerOpen, isVariantSheetOpen, isCustomCollectionsOpen, isPurchaseFormOpen, onClose]);

  useEffect(() => {
    if (!isCardImageViewerOpen) return;

    const previousBodyOverflow = document.body.style.overflow;
    const previousDocumentOverflow = document.documentElement.style.overflow;
    const returnFocusTarget = imageViewerTriggerRef.current;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    imageViewerCloseButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setIsCardImageViewerOpen(false);
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        imageViewerCloseButtonRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousDocumentOverflow;
      if (returnFocusTarget?.isConnected) returnFocusTarget.focus();
      imageViewerTriggerRef.current = null;
    };
  }, [isCardImageViewerOpen]);

  const { data: hydratedCard, isFetching } = useQuery({
    queryKey: card ? tcgKeys.card(card.id, resolvedLang) : tcgKeys.card('missing', resolvedLang),
    queryFn: async () => (
      card
        ? getTCGCard(card.id, resolvedLang, undefined, { allowEnglishFallback: false })
        : null
    ),
    enabled: mounted && isOpen && !!card,
    staleTime: 30 * 60 * 1000,
    placeholderData: card ?? undefined,
  });

  const cardImageCandidates = useMemo(() => {
    const imageCard = hydratedCard ?? card;
    return imageCard
      ? getTCGCardImageCandidates(imageCard, 'high', { language: resolvedLang })
      : [];
  }, [card, hydratedCard, resolvedLang]);

  if (!card || !isOpen || (isModal && !mounted)) return null;

  const displayCard = hydratedCard ?? card;
  const isHydrating = isFetching && !displayCard.category;
  const titleId = `tcg-card-detail-title-${card.id}`;
  const totalCards = displayCard.set?.cardCount?.total ?? displayCard.set?.totalCards;
  const category = displayCard.category ?? 'Pokemon';
  const categoryLabel = getCategoryLabel(category, t);
  const effectText = displayCard.effect || displayCard.description || displayCard.flavorText || '';
  const attacks = displayCard.attacks ?? [];
  const abilities = normalizeAbilities(displayCard.abilities);
  const pokemonPageHref = category === 'Pokemon' && displayCard.dexId?.[0]
    ? localeHref(`/pokemon/${displayCard.dexId[0]}`)
    : null;
  const tcgCompareList = mounted ? (storedTCGCompareList ?? EMPTY_STRING_LIST) : EMPTY_STRING_LIST;
  const candidateCollectionKey = displayCard.set?.id
    ? encodeTCGCollectionKey(resolvedLang, displayCard.set.id)
    : null;
  // Catalogue/card pages should keep the existing v1 behaviour when the user
  // has not started that language/set collection yet. An explicit album key,
  // or a known collection in the store, opts into language-scoped ownership;
  // otherwise the action remains a historical (language-less) possession.
  const resolvedCollectionKey = demoOwnership ? null : collectionKey
    ?? (candidateCollectionKey && tcgCollections.includes(candidateCollectionKey)
      ? candidateCollectionKey
      : null);
  const compared = mounted && isTCGCompared(displayCard.id);
  const owned = mounted && (demoOwnership ? demoOwnership.ownedIds.has(displayCard.id) : resolvedCollectionKey
    ? isTCGCollectionCardOwned(resolvedCollectionKey, displayCard.id, tcgCollectionCards)
    : isTCGOwned(displayCard.id));
  const collectionOwnerships = mounted && resolvedCollectionKey
    ? getTCGCollectionCardOwnerships(resolvedCollectionKey, tcgCollectionCards)
      .filter((ownership) => ownership.cardId === displayCard.id)
    : [];
  const totalOwnedQuantity = collectionOwnerships.reduce((sum, ownership) => sum + ownership.quantity, 0);
  const wishlisted = mounted && isTCGWishlist(displayCard.id);
  const marketValue = getCardMarketValue(displayCard, displayCurrency);
  const marketValueLabel = marketValue
    ? (() => {
        try {
          return new Intl.NumberFormat(interfaceLanguage, {
            style: 'currency',
            currency: marketValue.currency,
            maximumFractionDigits: 2,
          }).format(marketValue.amount);
        } catch {
          return `${marketValue.amount.toFixed(2)} ${marketValue.currency}`;
        }
      })()
    : null;
  const cardmarketHref = getCardmarketProductUrl(displayCard, interfaceLanguage);
  const collectionPresentation = resolvedCollectionKey
    ? getTCGCardDetailCollectionPresentation(owned)
    : null;
  const ownershipPresentation = getTCGCardOwnershipTogglePresentation(owned);

  const handleShareCard = async () => {
    const url = new URL(
      localeHref(`/tcg/cards/${encodeURIComponent(displayCard.id)}?tcgLang=${encodeURIComponent(resolvedLang)}`),
      window.location.origin,
    ).toString();
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t('detail.copied'));
    } catch {
      window.prompt(t('detail.copied'), url);
    }
  };

  const handleWishlist = () => {
    if (!hasSyncAccess()) {
      requestSyncAccess();
      return;
    }
    toggleTCGWishlist(displayCard.id);
    if (!wishlisted && !owned) onWishlistAdded?.();
  };

  const closePurchaseForm = () => {
    setIsPurchaseFormOpen(false);
    requestAnimationFrame(() => purchaseButtonRef.current?.focus());
  };

  const handleOwnedToggle = () => {
    if (demoOwnership) {
      demoOwnership.toggleOwned(displayCard.id);
      return;
    }
    if (!hasSyncAccess()) {
      requestSyncAccess();
      return;
    }
    const wasOwned = owned;
    if (!resolvedCollectionKey) {
      toggleTCGOwned(displayCard.id);
    } else if (owned) {
      removeTCGCollectionCard(resolvedCollectionKey, displayCard.id);
    } else {
      const firstKnownVariant = getTCGDefaultPhysicalVariant(displayCard.variants);
      setTCGCollectionVariantQuantity(
        resolvedCollectionKey,
        displayCard.id,
        firstKnownVariant ?? 'unspecified',
        1,
      );
    }

    const nextState = usePrimeDexStore.getState();
    const isNextOwned = resolvedCollectionKey
      ? isTCGCollectionCardOwned(resolvedCollectionKey, displayCard.id, nextState.tcgCollectionCards)
      : nextState.isTCGOwned(displayCard.id);
    if (!wasOwned && isNextOwned) {
      const milestone = onOwnershipChange?.(true) ?? null;
      showTCGCollectionMilestoneToast({
        milestone,
        cardAddedMessage: t('tcg.collection_card_added', {
          name: displayCard.name,
          defaultValue: `${displayCard.name} added to your collection`,
        }),
        collectionCompleteMessage: t('tcg.collection_no_missing'),
      });
    }
  };

  const detail = (
    <>
      <motion.section
        ref={dialogRef}
        role={isModal ? 'dialog' : undefined}
        aria-modal={isModal && !isCardImageViewerOpen ? true : undefined}
        aria-labelledby={titleId}
        initial={isModal ? { opacity: 0, y: 18, scale: 0.98 } : false}
        animate={isModal ? { opacity: 1, y: 0, scale: 1 } : undefined}
        transition={{ duration: 0.24, ease: 'easeOut' }}
        className={cn(
          'tcg-detail-panel glass-surface relative flex w-full max-w-6xl flex-col overflow-hidden rounded-[1.25rem] border-border/70 bg-card text-foreground shadow-[var(--shadow-pixel)] sm:rounded-[1.5rem]',
          isModal && 'z-[301] h-[calc(100dvh-1rem)] sm:h-[calc(100dvh-2rem)] lg:h-[min(88dvh,58rem)]',
        )}
      >
        <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-[linear-gradient(180deg,color-mix(in_oklab,var(--primary)_12%,transparent),transparent)]" />
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(255,255,255,0.03),transparent_24%,transparent_76%,rgba(0,0,0,0.16))]" />

        {isModal && <button
          ref={closeButtonRef}
          type="button"
          onClick={onClose}
          className="touch-target absolute right-3 top-3 z-20 inline-flex items-center justify-center rounded-xl border border-border/60 bg-background/70 text-foreground/70 shadow-[var(--shadow-pixel-sm)] backdrop-blur-sm transition-all hover:-translate-y-px hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 sm:right-4"
          aria-label={t('common.close')}
          title={t('common.close')}
        >
          <X aria-hidden="true" className="h-5 w-5" />
        </button>}

        <div className={cn(
          'relative flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(320px,0.95fr)_minmax(0,1.05fr)]',
          isModal && 'overflow-y-auto overscroll-contain lg:overflow-hidden',
        )}>
          <aside className={cn(
            'relative flex min-h-[17rem] shrink-0 items-center justify-center overflow-hidden border-b border-border/60 bg-gradient-to-b from-primary/10 via-card/70 to-background/30 p-5 sm:min-h-[20rem] sm:p-8 lg:min-h-0 lg:border-b-0 lg:border-r lg:p-10',
            isModal ? 'min-h-0 p-4 sm:min-h-0 sm:p-5 lg:p-8' : 'min-h-0 p-4 sm:min-h-[20rem] sm:p-8 lg:min-h-0 lg:items-start',
          )}>
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_18%,color-mix(in_oklab,var(--primary)_18%,transparent),transparent_48%)]" />
            <div className="pointer-events-none absolute inset-x-10 bottom-8 h-16 rounded-full bg-primary/15 blur-3xl" />

            <div className={cn(
              'relative w-full max-w-[120px] sm:max-w-[270px] lg:max-w-[360px]',
              isModal && 'max-w-[145px] sm:max-w-[190px] lg:max-w-[360px]',
            )}>
              <TCGHolographicCard
                card={displayCard}
                priority={priority}
                noFrame
                actionLabel={t('tcg.view_card_image', { name: displayCard.name })}
                onClick={(_selectedCard, trigger) => {
                  imageViewerTriggerRef.current = trigger;
                  setIsCardImageViewerOpen(true);
                }}
                sizes="(min-width: 1024px) 360px, (min-width: 640px) 270px, 205px"
              />

              <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-border/45 bg-background/25 px-3 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                <span className="truncate">{displayCard.set?.name || t('tcg.unknown')}</span>
                <span className="shrink-0">#{displayCard.localId}</span>
              </div>
            </div>
          </aside>

          <div className={cn('relative w-full min-w-0 p-5 sm:p-8 lg:p-10', isModal && 'lg:min-h-0 lg:overflow-y-auto scrollbar-premium')}>
            {isHydrating ? (
              <DetailSkeleton />
            ) : (
              <div className="relative w-full min-w-0 space-y-6">

                {/* ── Identity ─────────────────────────────────────── */}
                <header className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className={cn('rounded-full border px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.14em]', getCategoryTone(category).badge)}>
                      {categoryLabel}
                    </span>
                    {displayCard.rarity && (
                      <span className="rounded-full border border-border/50 bg-background/30 px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">
                        {getTCGRarityLabel(displayCard.rarity, t)}
                      </span>
                    )}
                    {displayCard.stage && (
                      <span className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                        {getStageLabel(displayCard.stage, t)}
                      </span>
                    )}
                    {displayCard.trainerType && (
                      <span className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                        {getTrainerTypeLabel(displayCard.trainerType, t)}
                      </span>
                    )}
                    {displayCard.energyType && (
                      <span className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                        {getEnergyTypeLabel(displayCard.energyType, t)}
                      </span>
                    )}
                  </div>

                  <div className="flex min-w-0 flex-wrap items-end gap-x-5 gap-y-3">
                    <Heading id={titleId} className="min-w-0 w-full max-w-none break-words text-4xl font-display font-black uppercase leading-[0.95] tracking-[-0.03em] sm:w-auto sm:max-w-[15ch] sm:text-5xl xl:text-6xl">
                      {displayCard.name}
                    </Heading>
                    {typeof displayCard.hp === 'number' && (
                      <div className="flex items-baseline gap-2 rounded-xl border border-primary/25 bg-primary/10 px-3 py-2">
                        <span className="font-mono text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">{t('stats.hp')}</span>
                        <span className="text-3xl font-display font-black leading-none text-primary sm:text-4xl">{displayCard.hp}</span>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
                    {!demoOwnership && <ActionPill
                      active={compared}
                      onClick={() => (compared ? removeTCGCompare(displayCard.id) : addTCGCompare(displayCard.id))}
                      label={compared ? t('tcg.remove_from_compare') : t('tcg.add_to_compare')}
                      badge={compared ? tcgCompareList.length : undefined}
                    />}
                    {collectionPresentation ? (
                      <ActionPill
                        active={collectionPresentation.pressed}
                        onClick={() => {
                          if (collectionPresentation.behavior === 'manage-variants') {
                            setIsVariantSheetOpen(true);
                          } else {
                            handleOwnedToggle();
                          }
                        }}
                        label={t(collectionPresentation.labelKey, {
                          defaultValue: collectionPresentation.behavior === 'manage-variants'
                            ? 'Owned variants'
                            : 'Add',
                        })}
                        ariaLabel={t(collectionPresentation.ariaLabelKey, {
                          name: displayCard.name,
                          count: totalOwnedQuantity,
                        })}
                        ariaPressed={collectionPresentation.pressed}
                        badge={totalOwnedQuantity > 0 ? totalOwnedQuantity : undefined}
                        ariaExpanded={collectionPresentation.behavior === 'manage-variants' ? isVariantSheetOpen : undefined}
                        ariaControls={collectionPresentation.behavior === 'manage-variants'
                          ? `tcg-collection-variants-${displayCard.id}`
                          : undefined}
                      />
                    ) : (
                      <ActionPill
                        active={ownershipPresentation.pressed}
                        onClick={handleOwnedToggle}
                        label={t(ownershipPresentation.labelKey)}
                        ariaLabel={t(demoOwnership ? owned ? 'tcg.demo.mark_missing' : 'tcg.demo.mark_owned' : ownershipPresentation.ariaLabelKey, { name: getTCGCardAccessibleName(displayCard.name, displayCard.localId) })}
                        ariaPressed={ownershipPresentation.pressed}
                      />
                    )}
                    {!demoOwnership && (
                      <ActionPill
                        active={wishlisted}
                        onClick={handleWishlist}
                        label={t('tcg.mark_wishlist')}
                        ariaLabel={t(wishlisted ? 'tcg.remove_from_wishlist_aria' : 'tcg.add_to_wishlist_aria', {
                          name: displayCard.name,
                        })}
                        ariaPressed={wishlisted}
                      />
                    )}
                    <ActionPill active={false} onClick={handleShareCard} label={t('detail.share')} />
                    {!demoOwnership && (
                      <button
                        ref={purchaseButtonRef}
                        type="button"
                        onClick={() => {
                          if (!hasSyncAccess()) {
                            requestSyncAccess();
                            return;
                          }
                          setIsPurchaseFormOpen(true);
                        }}
                        aria-haspopup="dialog"
                        aria-expanded={isPurchaseFormOpen}
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-primary/35 bg-primary/5 px-3 text-center text-[10px] font-black uppercase tracking-[0.1em] text-primary transition hover:border-primary/70 hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 xl:col-span-2"
                      >
                        <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                        {t('investments.add')}
                      </button>
                    )}
                    {!demoOwnership && (
                      <button
                        type="button"
                        onClick={() => setIsCustomCollectionsOpen(true)}
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-primary/35 bg-primary/5 px-3 text-center text-[10px] font-black uppercase tracking-[0.1em] text-primary transition hover:border-primary/70 hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 xl:col-span-2"
                      >
                        <FolderPlus className="h-4 w-4" aria-hidden="true" />
                        {t('tcg.custom_collections.organize')}
                      </button>
                    )}
                  </div>
                  {demoOwnership && <p className="text-sm leading-6 text-muted-foreground">{t('tcg.demo.notice')}</p>}
                </header>

                {/* ── Market price ─────────────────────────────────── */}
                <section className="relative overflow-hidden rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/12 via-primary/5 to-background/20">
                  <div className="pointer-events-none absolute -right-10 -top-12 h-32 w-32 rounded-full bg-primary/15 blur-3xl" />
                  <div className="relative flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <BadgeDollarSign className="h-4 w-4 text-primary" aria-hidden="true" />
                        <p className="text-[11px] font-black uppercase tracking-[0.18em]">
                          {t('tcg.market_price')}
                        </p>
                      </div>
                      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <p className="min-w-0 break-words text-2xl font-display font-black leading-tight tracking-[-0.02em] text-primary sm:text-3xl">
                          {marketValueLabel ?? t('investments.price_unavailable')}
                        </p>
                        {marketValue && (
                          <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                            {marketValue.currency === 'EUR' ? 'Cardmarket' : 'TCGplayer'}
                          </p>
                        )}
                      </div>
                    </div>
                    {cardmarketHref && (
                      <a
                        href={cardmarketHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="touch-target inline-flex w-full items-center justify-center gap-2 rounded-xl border border-primary/60 bg-primary px-4 text-center text-[11px] font-black uppercase tracking-[0.12em] text-primary-foreground shadow-[var(--shadow-pixel-sm)] transition-all hover:-translate-y-px hover:bg-primary/90 hover:shadow-[var(--shadow-pixel)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-card sm:w-auto"
                      >
                        {t('tcg.view_on_cardmarket')}
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                  {marketValue && (
                    <p className="relative px-5 pb-4 text-xs leading-5 text-muted-foreground sm:px-6">
                      {t('tcg.market_price_indicative')} {t('tcg.price_history_scope')}
                    </p>
                  )}
                </section>

                {/* Keep qualified history directly beside the estimate and its source evidence. */}
                <section className="space-y-3" aria-label={t('tcg.price_history')}>
                  <DeferredPriceChart cardId={displayCard.id} language={resolvedLang} />
                </section>

                {/* ── Card details ─────────────────────────────────── */}
                <section className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    <InfoItem icon={Box} label={t('tcg.expansion')} value={displayCard.set?.name || t('tcg.unknown')} />
                    <InfoItem icon={Info} label={t('tcg.collector_no')} value={`#${displayCard.localId}${totalCards ? ` / ${totalCards}` : ''}`} />
                    <InfoItem
                      icon={Brush}
                      label={t('tcg.illustrator')}
                      value={isTCGIllustratorCredit(displayCard.illustrator)
                        ? <TCGIllustratorLink artist={displayCard.illustrator} tcgLanguage={resolvedLang} />
                        : t('tcg.unknown')}
                    />
                    <InfoItem icon={Activity} label={t('tcg.regulation')} value={displayCard.regulationMark || t('tcg.none')} />
                    {pokemonPageHref && (
                      <InfoItem
                        icon={ExternalLink}
                        label={t('tcg.pokemon_page')}
                        value={(
                          <Link href={pokemonPageHref} className="inline-flex items-center gap-1 text-xs font-bold text-primary transition-colors hover:text-primary/80 hover:underline">
                            {t('tcg.open_pokemon_page')}
                          </Link>
                        )}
                      />
                    )}
                  </div>
                </section>

                <TCGCardSealedProductsSection
                  cardId={card.id}
                  setCode={card.set?.id}
                  cardNumber={card.localId}
                  enabled={Boolean(card && isOpen && mounted && !demoOwnership)}
                />

                {/* ── Pokémon ──────────────────────────────────────── */}
                {category === 'Pokemon' && (
                  <section className="space-y-5">
                    <SectionLabel>{t('tcg.card_category_pokemon')}</SectionLabel>

                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                      <InfoItem icon={Zap} label={t('tcg.pokemon_types')} value={displayCard.types?.join(', ') || t('tcg.none')} />
                      <InfoItem icon={Shield} label={t('tcg.stage')} value={displayCard.stage ? getStageLabel(displayCard.stage, t) : t('tcg.none')} />
                      <InfoItem icon={Sparkles} label={t('tcg.evolves_from')} value={displayCard.evolveFrom || t('tcg.none')} />
                    </div>

                    {(displayCard.weaknesses?.length || displayCard.resistances?.length || displayCard.retreat || displayCard.retreatCost) ? (
                      <div className="grid gap-3 sm:grid-cols-3">
                        <InfoItem icon={Shield} label={t('detail.weaknesses')} value={formatCardList(displayCard.weaknesses, t('tcg.none'))} />
                        <InfoItem icon={Shield} label={t('detail.resistances')} value={formatCardList(displayCard.resistances, t('tcg.none'))} />
                        <InfoItem icon={Zap} label={t('tcg.retreat_cost')} value={formatRetreatCost(displayCard.retreat ?? displayCard.retreatCost ?? 0, t)} />
                      </div>
                    ) : null}

                    {abilities.length > 0 && (
                      <div className="space-y-3">
                        <SectionLabel>{t('tcg.abilities')}</SectionLabel>
                        <div className="space-y-3">
                          {abilities.map((ability, index) => (
                            <EffectPanel
                              key={`${ability.name || 'ability'}-${index}`}
                              icon={Sparkles}
                              title={ability.name || t('tcg.unknown')}
                              text={ability.effect || ability.text || t('tcg.none')}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {attacks.length > 0 && (
                      <div className="space-y-3">
                        <SectionLabel>{t('detail.moveset')}</SectionLabel>
                        <div className="space-y-3">
                          {attacks.map((attack, index) => (
                            <AttackPanel key={`${attack.name || 'attack'}-${index}`} attack={attack} />
                          ))}
                        </div>
                      </div>
                    )}

                    {effectText && (
                      <EffectPanel icon={ScrollText} title={t('tcg.flavor_text')} text={effectText} />
                    )}
                  </section>
                )}

                {/* ── Trainer / Energy ─────────────────────────────── */}
                {(category === 'Trainer' || category === 'Energy') && (
                  <section className="space-y-4">
                    <SectionLabel>{categoryLabel}</SectionLabel>
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                      {displayCard.trainerType && (
                        <InfoItem icon={Shield} label={t('tcg.trainer_type')} value={getTrainerTypeLabel(displayCard.trainerType, t)} />
                      )}
                      {displayCard.energyType && (
                        <InfoItem icon={Zap} label={t('tcg.energy_type')} value={getEnergyTypeLabel(displayCard.energyType, t)} />
                      )}
                    </div>
                    {effectText && (
                      <EffectPanel icon={Sparkles} title={t('tcg.effect')} text={effectText} />
                    )}
                  </section>
                )}

                {/* ── Footer ───────────────────────────────────────── */}
                <div className="flex justify-end border-t border-border/60 pt-5">
                  <a
                    href={`https://api.tcgdex.net/v2/${resolvedLang}/cards/${displayCard.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="touch-target inline-flex items-center gap-2 rounded-xl border border-border/50 bg-card/60 px-4 text-[11px] font-black uppercase tracking-[0.12em] text-muted-foreground shadow-[var(--shadow-pixel-sm)] transition-all hover:-translate-y-px hover:border-primary/40 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-card"
                  >
                    {t('tcg.open_raw_data')}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      </motion.section>

      {isCardImageViewerOpen && (
        createPortal(
          <div
            data-testid="tcg-card-image-viewer"
            role="dialog"
            aria-modal="true"
            aria-label={t('tcg.view_card_image', { name: displayCard.name })}
            onClick={(event) => {
              if (event.target === event.currentTarget) setIsCardImageViewerOpen(false);
            }}
            className="fixed inset-0 z-[400] flex items-center justify-center overflow-hidden overscroll-contain bg-black/95 p-4 backdrop-blur-sm max-lg:pt-[calc(max(env(safe-area-inset-top,0px),3.75rem)+4rem)] lg:pt-[calc(env(safe-area-inset-top,0px)+4rem)]"
            style={{
              paddingRight: 'calc(env(safe-area-inset-right, 0px) + 1rem)',
              paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 1rem)',
              paddingLeft: 'calc(env(safe-area-inset-left, 0px) + 1rem)',
            }}
          >
            <button
              ref={imageViewerCloseButtonRef}
              type="button"
              onClick={() => setIsCardImageViewerOpen(false)}
              aria-label={t('common.close')}
              title={t('common.close')}
              className="touch-target absolute right-4 max-lg:top-[calc(max(env(safe-area-inset-top,0px),3.75rem)+0.5rem)] z-10 inline-flex h-12 w-12 min-h-12 min-w-12 items-center justify-center rounded-xl border border-border/60 bg-background/70 text-foreground/70 shadow-[var(--shadow-pixel-sm)] backdrop-blur-sm transition-all hover:-translate-y-px hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 lg:top-3"
              style={{
                right: 'calc(env(safe-area-inset-right, 0px) + 1rem)',
              }}
            >
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
            <TCGImageWithFallback
              candidates={cardImageCandidates}
              alt={displayCard.name}
              width={660}
              height={921}
              sizes="100vw"
              priority
              className="h-auto w-auto max-h-[calc(100vh-5rem)] max-w-[calc(100vw-2rem)] object-contain max-lg:max-h-[calc(100dvh-max(env(safe-area-inset-top,0px),3.75rem)-env(safe-area-inset-bottom,0px)-5rem)] lg:max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-5rem)]"
              style={{
                maxWidth: 'calc(100vw - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px) - 2rem)',
              }}
            />
          </div>,
          document.body,
        )
      )}

      {resolvedCollectionKey && (
        <TCGCollectionVariantSheet
          card={displayCard}
          collectionKey={resolvedCollectionKey}
          language={resolvedLang}
          open={isVariantSheetOpen}
          onOpenChange={setIsVariantSheetOpen}
          onOwnershipChange={onOwnershipChange}
        />
      )}
      {!demoOwnership && (
        <TCGCustomCollectionPicker
          open={isCustomCollectionsOpen}
          onOpenChange={setIsCustomCollectionsOpen}
          card={displayCard}
          language={resolvedLang}
        />
      )}
      {!demoOwnership && isPurchaseFormOpen && (
        <TCGInvestmentForm
          initialCard={displayCard}
          language={resolvedLang}
          onClose={closePurchaseForm}
          onSaved={() => { closePurchaseForm(); toast.success(t('investments.saved')); }}
        />
      )}
    </>
  );

  if (!isModal) return <div lang={interfaceLanguage}>{detail}</div>;

  return createPortal(
    <div lang={interfaceLanguage} className="fixed inset-0 z-[300] flex items-center justify-center p-2 sm:p-4 lg:p-8">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2, ease: 'easeOut' }}
        onClick={onClose}
        aria-hidden="true"
        className="fixed inset-0 bg-muted/45"
      />
      {detail}
    </div>,
    document.body,
  );
}

function DeferredPriceChart({ cardId, language }: { cardId: string; language: TCGCardLanguage }) {
  const [shouldLoad, setShouldLoad] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setShouldLoad(true);
        observer.disconnect();
      },
      { rootMargin: '160px 0px' },
    );

    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={containerRef} className="min-h-48">
      {shouldLoad ? (
        <PriceChart cardId={cardId} language={language} />
      ) : (
        <div className="h-48 animate-pulse rounded-2xl border border-border/55 bg-background/20" aria-hidden="true" />
      )}
    </div>
  );
}

interface InfoItemProps {
  icon: ComponentType<{ className?: string }>;
  label: string;
  value: ReactNode;
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="shrink-0 text-[11px] font-black uppercase tracking-[0.2em] text-muted-foreground">{children}</span>
      <div className="h-px flex-1 bg-border/70" />
    </div>
  );
}

function InfoItem({ icon: Icon, label, value }: InfoItemProps) {
  return (
    <div className="rounded-xl border border-border/55 bg-background/20 p-4 transition-colors hover:border-primary/30 hover:bg-primary/5">
      <div className="mb-1 flex items-center gap-2">
        <Icon className="h-3 w-3 text-primary" />
        <span className="text-[11px] font-black uppercase tracking-widest text-muted-foreground">{label}</span>
      </div>
      <span className="block break-words text-xs font-bold leading-snug text-foreground">
        {value}
      </span>
    </div>
  );
}

function EffectPanel({
  icon: Icon,
  title,
  text,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  text: string;
}) {
  return (
    <div className="glass-card space-y-3 rounded-xl border-border/55 bg-background/20 p-5 sm:p-6">
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 text-primary" />
        <h3 className="text-xs font-black uppercase tracking-widest text-primary">
          {title}
        </h3>
      </div>
      <p className="font-body text-sm leading-relaxed text-muted-foreground">{text}</p>
    </div>
  );
}

function AttackPanel({ attack }: { attack: TCGCardAttack }) {
  return (
    <div className="glass-card group rounded-xl border-border/55 bg-background/20 p-5 transition-all hover:bg-primary/5 sm:p-6">
      <div className="mb-2 flex items-start justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5">
            {attack.cost?.map((cost, costIndex) => (
              <span
                key={`${cost}-${costIndex}`}
                className="rounded-full border border-border/60 bg-card/55 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.14em] text-muted-foreground"
              >
                {cost}
              </span>
            ))}
          </div>
          <h4 className="text-base font-display font-black uppercase text-foreground transition-colors group-hover:text-primary">
            {attack.name}
          </h4>
        </div>

        {attack.damage && (
          <span className="text-xl font-display font-black text-muted-foreground">
            {attack.damage}
          </span>
        )}
      </div>

      <p className="font-body text-sm leading-relaxed text-muted-foreground">
        {attack.effect || attack.text || ''}
      </p>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="h-5 w-28 rounded-sm bg-card/65 animate-pulse" />
        <div className="h-12 w-3/4 rounded-sm bg-card/60 animate-pulse" />
        <div className="h-4 w-full rounded-sm bg-card/55 animate-pulse" />
        <div className="h-4 w-5/6 rounded-sm bg-card/55 animate-pulse" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} className="h-24 rounded-sm bg-card/50 animate-pulse" />
        ))}
      </div>

      <div className="space-y-3">
        <div className="h-4 w-32 rounded-sm bg-card/60 animate-pulse" />
        <div className="h-28 rounded-sm bg-card/50 animate-pulse" />
        <div className="h-28 rounded-sm bg-card/50 animate-pulse" />
      </div>
    </div>
  );
}

function ActionPill({
  active,
  onClick,
  label,
  ariaLabel,
  ariaPressed,
  badge,
  ariaExpanded,
  ariaControls,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  ariaLabel?: string;
  ariaPressed?: boolean;
  badge?: number;
  ariaExpanded?: boolean;
  ariaControls?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      className={cn(
        'touch-target relative w-full rounded-xl border px-3 text-center text-[11px] font-black uppercase tracking-[0.12em] transition-all duration-100 shadow-[var(--shadow-pixel-sm)] hover:-translate-x-px hover:-translate-y-px active:translate-x-0.5 active:translate-y-0.5 active:shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-card',
        active
          ? 'border-primary/60 bg-primary/15 text-primary shadow-[var(--shadow-pixel-sm)]'
          : 'border-border/50 bg-card/50 text-muted-foreground hover:border-primary/40 hover:bg-card/65 hover:text-foreground',
      )}
    >
      {label}
      {typeof badge === 'number' && badge > 0 && (
        <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-black leading-none text-primary-foreground">
          {badge}
        </span>
      )}
    </button>
  );
}

function getCategoryLabel(category: TCGCardCategory, t: TFunction) {
  switch (category) {
    case 'Trainer':
      return t('tcg.card_category_trainer');
    case 'Energy':
      return t('tcg.card_category_energy');
    default:
      return t('tcg.card_category_pokemon');
  }
}

function getCategoryTone(category: TCGCardCategory) {
  switch (category) {
    case 'Trainer':
      return {
        badge: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:border-amber-400/25 dark:text-amber-200',
      };
    case 'Energy':
      return {
        badge: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:border-cyan-400/25 dark:text-cyan-200',
      };
    default:
      return {
        badge: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-200',
      };
  }
}

function getStageLabel(stage: string, t: TFunction) {
  const mapping: Record<string, string> = {
    Basic: 'tcg.phase_basic',
    Stage1: 'tcg.phase_stage_1',
    Stage2: 'tcg.phase_stage_2',
    LevelX: 'tcg.phase_level_x',
    V: 'tcg.phase_v',
    VSTAR: 'tcg.phase_vstar',
    VMAX: 'tcg.phase_vmax',
    EX: 'tcg.phase_ex',
    GX: 'tcg.phase_gx',
    MEGA: 'tcg.phase_mega',
  };

  return mapping[stage] ? t(mapping[stage]) : stage;
}

function getTrainerTypeLabel(type: string, t: TFunction) {
  const mapping: Record<string, string> = {
    Supporter: 'tcg.trainer_type_supporter',
    Item: 'tcg.trainer_type_item',
    Stadium: 'tcg.trainer_type_stadium',
    Tool: 'tcg.trainer_type_tool',
    'Ace Spec': 'tcg.trainer_type_ace_spec',
    'Technical Machine': 'tcg.trainer_type_technical_machine',
    'Goldenrod Game Corner': 'tcg.trainer_type_goldenrod_game_corner',
    'Rocket\'s Secret Machine': 'tcg.trainer_type_rockets_secret_machine',
  };

  return mapping[type] ? t(mapping[type]) : type;
}

function getEnergyTypeLabel(type: string, t: TFunction) {
  switch (type) {
    case 'Basic':
      return t('tcg.energy_type_basic');
    case 'Special':
      return t('tcg.energy_type_special');
    default:
      return type;
  }
}

function formatCardList(items: { type: string; value: string }[] | undefined, fallback: string) {
  if (!items || items.length === 0) return fallback;
  return items.map((item) => `${item.type} ${item.value}`).join(' · ');
}

function formatRetreatCost(retreat: number, t: TFunction) {
  if (!retreat) return t('tcg.none');
  return Array.from({ length: retreat }).map(() => '●').join(' ');
}

function normalizeAbilities(abilities?: TCGCardAbility | TCGCardAbility[]) {
  if (!abilities) return [];
  return Array.isArray(abilities) ? abilities : [abilities];
}
