'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ListChecks, Search } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMounted } from '@/hooks/useMounted';
import type { TCGDemoOwnership } from '@/hooks/useTCGDemoOwnership';
import { useClientLanguage, useLocaleHref } from '@/hooks/useLocaleHref';
import { usePrimeDexStore } from '@/store/primedex';
import type { TCGCard, TCGSet } from '@/types/tcg';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useTranslation } from '@/lib/i18n';
import { fetchSetCollectionCards } from '@/lib/api/tcg';
import {
  getSetCompletion,
  getDisplayableCompletionByRarity,
  estimateMissingCardsValue,
  getMissingCardsInSet,
  sortCardsByNumber,
  getRarityColor,
} from '@/lib/tcg-collection';
import { TCGAlbumCard } from './TCGAlbumCard';
import type { TCGCollectionMilestone } from './TCGCollectionMilestoneToast';
import { TCGDemoNotice } from './TCGDemoNotice';
import { TCGProgressBar } from './TCGProgressBar';
import { TCGImageWithFallback } from './TCGImageWithFallback';
import { getTCGSetImageCandidates } from '@/lib/tcg-images';

const TCGCardDetailModal = dynamic(
  () => import('./TCGCardDetailModal').then((mod) => mod.TCGCardDetailModal),
  { ssr: false },
);

const TCGCollectionVariantSheet = dynamic(
  () => import('./TCGCollectionVariantSheet').then((mod) => mod.TCGCollectionVariantSheet),
  { ssr: false },
);

const TCGBulkCollectionAddSheet = dynamic(
  () => import('./TCGBulkCollectionAddSheet').then((mod) => mod.TCGBulkCollectionAddSheet),
  { ssr: false },
);
import { getProductConsent, getServerProductConsent, subscribeProductConsent, setProductTrackingIdentity, trackProductEvent, trackReturnAfterActivation } from '@/lib/product-measurement';
import { encodeTCGCollectionKey, getTCGCollectionCardOwnerships, type TCGCollectionCardOwnership } from '@/lib/tcg-collections';
import type { TCGCardLanguage } from '@/lib/tcg-language';
import { getTCGRarityLabel } from '@/lib/tcg-labels';
import { isSameTcgRarity } from '@/lib/tcg-rarity';
import {
  parseTCGCollectionScrollPosition,
  shouldUseTCGCollectionHistoryBack,
  TCG_COLLECTION_HISTORY_TARGET_KEY,
  TCG_COLLECTION_SCROLL_POSITION_KEY,
  TCG_COLLECTION_SCROLL_RESTORE_KEY,
  type TCGCollectionScrollPosition,
} from '@/lib/tcg-collection-navigation';

const EMPTY_OWNERSHIPS: TCGCollectionCardOwnership[] = [];

interface TCGAlbumPageProps {
  set: TCGSet;
  cards: TCGCard[];
  activation?: boolean;
  language?: TCGCardLanguage;
  collectionKey?: string;
  returnQuery?: string;
  headerAction?: ReactNode;
  demoOwnership?: TCGDemoOwnership;
  startQuery?: string;
}

export function TCGAlbumPage({
  set,
  cards,
  activation = false,
  language,
  collectionKey,
  returnQuery,
  headerAction,
  demoOwnership,
  startQuery,
}: TCGAlbumPageProps) {
  const { t } = useTranslation();
  const { user, loading: authLoading } = useAuth();
  const consent = useSyncExternalStore(subscribeProductConsent, getProductConsent, getServerProductConsent);
  const interfaceLanguage = useClientLanguage();
  const router = useRouter();
  const localeHref = useLocaleHref();
  const mounted = useMounted();
  const ownedList = usePrimeDexStore((s) => s.tcgOwnedCards);
  const collectionCards = usePrimeDexStore((s) => s.tcgCollectionCards);
  const browseLanguage = usePrimeDexStore((s) => s.tcgBrowseLanguage);
  const displayCurrency = usePrimeDexStore((s) => s.tcgDisplayCurrency);
  const selectedLanguage = language ?? browseLanguage;
  const resolvedCollectionKey = collectionKey ?? encodeTCGCollectionKey(selectedLanguage, set.id) ?? undefined;
  const ownershipByCard = useMemo(() => {
    if (demoOwnership || !resolvedCollectionKey) return new Map<string, TCGCollectionCardOwnership[]>();
    const byCard = new Map<string, TCGCollectionCardOwnership[]>();
    for (const ownership of getTCGCollectionCardOwnerships(resolvedCollectionKey, collectionCards)) {
      const current = byCard.get(ownership.cardId) ?? [];
      current.push(ownership);
      byCard.set(ownership.cardId, current);
    }
    return byCard;
  }, [collectionCards, resolvedCollectionKey, demoOwnership]);
  const persistentOwnedIds = useMemo(() => (
    resolvedCollectionKey
      ? new Set(ownershipByCard.keys())
      : new Set(ownedList)
  ), [ownershipByCard, ownedList, resolvedCollectionKey]);
  const demoOwnedIds = demoOwnership?.ownedIds;
  const ownedIds = useMemo(() => demoOwnedIds ? new Set(demoOwnedIds) : persistentOwnedIds, [demoOwnedIds, persistentOwnedIds]);

  const [search, setSearch] = useState('');
  const [rarityFilter, setRarityFilter] = useState<string | null>(null);
  const [showMissingOnly, setShowMissingOnly] = useState(false);
  const [isEstimateOpen, setIsEstimateOpen] = useState(false);
  const [selectedCard, setSelectedCard] = useState<TCGCard | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [managedCard, setManagedCard] = useState<TCGCard | null>(null);
  const [isVariantSheetOpen, setIsVariantSheetOpen] = useState(false);
  const [firstValueReached, setFirstValueReached] = useState(false);
  const [bulkSelectionMode, setBulkSelectionMode] = useState(false);
  const [bulkSelectedIds, setBulkSelectedIds] = useState<string[]>([]);
  const [bulkSheetOpen, setBulkSheetOpen] = useState(false);
  const historyReturnTargetRef = useRef<string | null>(null);
  const historyReturnScrollPositionRef = useRef<TCGCollectionScrollPosition | null>(null);
  const firstValueReachedRef = useRef(false);
  const cardSearchId = useId();

  const rememberCollectionScrollRestore = useCallback(() => {
    const scrollPosition = historyReturnScrollPositionRef.current;
    if (!scrollPosition) return;

    try {
      window.sessionStorage.setItem(TCG_COLLECTION_SCROLL_RESTORE_KEY, JSON.stringify(scrollPosition));
    } catch {
      // Keep browser back available when session storage is disabled.
    }
  }, []);

  useEffect(() => {
    if (!mounted || authLoading || consent.productMeasurement !== 'granted') return;
    setProductTrackingIdentity(user?.id ?? null);
    const context = { set_id: set.id, tcg_language: selectedLanguage };
    if (demoOwnership) {
      void trackProductEvent('tcg_demo_opened', undefined, undefined, context);
      return;
    }
    void trackProductEvent('tcg_set_selected', 'album_entry', undefined, context);
    void trackProductEvent('tcg_album_opened', activation ? 'activation' : 'collection', undefined, context);
    trackReturnAfterActivation('album_open');
  }, [activation, mounted, selectedLanguage, set.id, authLoading, user?.id, consent.productMeasurement, demoOwnership]);
  useEffect(() => {
    let storedTarget: string | null = null;
    let storedScrollPosition: TCGCollectionScrollPosition | null = null;
    try {
      storedTarget = window.sessionStorage.getItem(TCG_COLLECTION_HISTORY_TARGET_KEY);
      window.sessionStorage.removeItem(TCG_COLLECTION_HISTORY_TARGET_KEY);
      storedScrollPosition = parseTCGCollectionScrollPosition(
        window.sessionStorage.getItem(TCG_COLLECTION_SCROLL_POSITION_KEY),
      );
      window.sessionStorage.removeItem(TCG_COLLECTION_SCROLL_POSITION_KEY);
    } catch {
      // Direct album links keep using the explicit collection URL below.
    }
    const currentPath = `${window.location.pathname}${window.location.search}`;
    if (storedTarget !== null) {
      const hasCollectionHistory = shouldUseTCGCollectionHistoryBack(
        storedTarget,
        currentPath,
        Boolean(returnQuery) && !activation,
      );
      historyReturnTargetRef.current = hasCollectionHistory ? currentPath : null;
      historyReturnScrollPositionRef.current = hasCollectionHistory ? storedScrollPosition : null;
      if (hasCollectionHistory) rememberCollectionScrollRestore();
    } else if (historyReturnTargetRef.current !== currentPath) {
      historyReturnTargetRef.current = null;
      historyReturnScrollPositionRef.current = null;
    }
  }, [activation, language, rememberCollectionScrollRestore, returnQuery, set.id]);

  const sortedCards = useMemo(() => sortCardsByNumber(cards), [cards]);
  const bulkSelectedIdSet = useMemo(() => new Set(bulkSelectedIds), [bulkSelectedIds]);
  const bulkSelectedCards = useMemo(
    () => sortedCards.filter((card) => bulkSelectedIdSet.has(card.id)),
    [bulkSelectedIdSet, sortedCards],
  );
  const canUseBulkSelection = Boolean(user && resolvedCollectionKey && !demoOwnership);
  const completion = useMemo(() => getSetCompletion(cards, ownedIds), [cards, ownedIds]);
  const completionSnapshotRef = useRef({ owned: completion.owned, total: completion.total });
  useEffect(() => {
    completionSnapshotRef.current = { owned: completion.owned, total: completion.total };
  }, [completion.owned, completion.total]);
  const ownershipChangeContextRef = useRef({ demoOwnership, selectedLanguage, setId: set.id });
  useEffect(() => {
    ownershipChangeContextRef.current = { demoOwnership, selectedLanguage, setId: set.id };
  }, [demoOwnership, selectedLanguage, set.id]);
  const rarityCompletion = useMemo(() => getDisplayableCompletionByRarity(cards, ownedIds), [cards, ownedIds]);
  const missingCards = useMemo(() => getMissingCardsInSet(cards, ownedIds), [cards, ownedIds]);
  const estimateCardsQuery = useQuery({
    queryKey: ['tcg', 'collection-set-cards-v2', set.id, selectedLanguage, displayCurrency],
    queryFn: ({ signal }) => fetchSetCollectionCards(set.id, selectedLanguage, signal, displayCurrency),
    staleTime: 60 * 60 * 1000,
    retry: false,
    enabled: isEstimateOpen && missingCards.length > 0,
  });
  const pricedMissingCards = useMemo(() => {
    if (!estimateCardsQuery.data) return missingCards;
    const missingIds = new Set(missingCards.map((card) => card.id));
    return estimateCardsQuery.data.filter((card) => missingIds.has(card.id));
  }, [estimateCardsQuery.data, missingCards]);
  const completionEstimate = useMemo(
    () => estimateMissingCardsValue(pricedMissingCards),
    [pricedMissingCards],
  );
  const startHref = `/tcg/start?${startQuery ?? `tcgLang=${encodeURIComponent(selectedLanguage)}`}`;
  const backHref = activation || demoOwnership
    ? startHref
    : returnQuery
      ? `/tcg/collection?${returnQuery}`
      : `/tcg/collection?tcgLang=${encodeURIComponent(selectedLanguage)}`;

  const filteredCards = useMemo(() => {
    let result = sortedCards;
    if (search) {
      const q = search.toLowerCase();
      result = result.filter((c) => c.name.toLowerCase().includes(q));
    }
    if (rarityFilter) {
      result = result.filter((card) => isSameTcgRarity(card.rarity, rarityFilter));
    }
    if (showMissingOnly) {
      result = result.filter((c) => !ownedIds.has(c.id));
    }
    return result;
  }, [sortedCards, search, rarityFilter, showMissingOnly, ownedIds]);

  const openCard = useCallback((card: TCGCard) => {
    setSelectedCard(card);
    setIsDetailOpen(true);
  }, []);

  const openVariantSheet = useCallback((card: TCGCard) => {
    if (!resolvedCollectionKey) {
      openCard(card);
      return;
    }
    setManagedCard(card);
    setIsVariantSheetOpen(true);
  }, [openCard, resolvedCollectionKey]);

  const handleOwnershipChange = useCallback((nowOwned: boolean): TCGCollectionMilestone | null => {
    const { demoOwnership: currentDemoOwnership, selectedLanguage: currentLanguage, setId } = ownershipChangeContextRef.current;
    if (currentDemoOwnership) {
      if (!firstValueReachedRef.current) {
        firstValueReachedRef.current = true;
        void trackProductEvent('tcg_demo_first_interaction', undefined, undefined, { set_id: setId, tcg_language: currentLanguage });
      }
      return null;
    }

    if (!nowOwned) return null;

    const progressBeforeChange = completionSnapshotRef.current;
    const milestone: TCGCollectionMilestone | null = progressBeforeChange.total > 0 && progressBeforeChange.owned === progressBeforeChange.total - 1
      ? 'completed'
      : progressBeforeChange.owned === 0 && progressBeforeChange.total > 1
        ? 'started'
        : null;

    if (!firstValueReachedRef.current) {
      firstValueReachedRef.current = true;
      setFirstValueReached(true);
      return milestone;
    }
    trackReturnAfterActivation('owned_add');

    return milestone;
  }, []);

  const toggleDemoOwned = useCallback((cardId: string) => {
    if (!demoOwnership) return;
    demoOwnership.toggleOwned(cardId);
    handleOwnershipChange(!demoOwnership.ownedIds.has(cardId));
  }, [demoOwnership, handleOwnershipChange]);

  const toggleBulkCard = useCallback((card: TCGCard) => {
    setBulkSelectedIds((current) => current.includes(card.id)
      ? current.filter((cardId) => cardId !== card.id)
      : [...current, card.id]);
  }, []);

  if (!mounted) return null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-4">
        <Link
          href={localeHref(backHref)}
          onNavigate={(event) => {
            const currentPath = `${window.location.pathname}${window.location.search}`;
            if (historyReturnTargetRef.current !== currentPath) return;
            event.preventDefault();
            rememberCollectionScrollRestore();
            router.back();
          }}
          aria-label={demoOwnership
            ? t('tcg.demo.exit_demo')
            : `${t('common.back')} — ${t('tcg.collection_title')}`}
          className="flex min-h-11 min-w-11 items-center justify-center rounded-sm border border-border/30 text-foreground/40 transition-colors hover:border-primary/30 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {demoOwnership ? <span>{t('tcg.demo.exit_demo')}</span> : null}
        </Link>
        <div className="flex min-w-0 items-center gap-3">
          {set.logo && (
            <div className="relative flex items-center justify-center h-10 w-10 shrink-0">
              <TCGImageWithFallback
                candidates={getTCGSetImageCandidates(set)}
                alt={set.name}
                fill
                sizes="40px"
                className="object-contain"
              />
            </div>
          )}
          <div className="min-w-0">
            <h1 className="text-lg font-black tracking-tight sm:text-xl">
              {activation && !demoOwnership && !firstValueReached ? t('tcg.activation.album_title') : set.name}
            </h1>
            <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-foreground/40">
              {activation && !demoOwnership && !firstValueReached ? t('tcg.activation.album_description') : <><span>{t('tcg.collection_owned')} — </span><span className="tabular-nums">{completion.owned}/{completion.total}</span></>}
            </p>
          </div>
        </div>
        {headerAction && <div className="ml-auto shrink-0">{headerAction}</div>}
      </div>

      {(activation || demoOwnership) && (
        <div className="flex justify-end">
          <Link href={localeHref(startHref)} className="inline-flex min-h-11 items-center rounded-sm border border-border/40 bg-card/45 px-4 text-sm font-bold text-foreground/70 hover:border-primary/35 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
            {t('tcg.demo.choose_another_set')}
          </Link>
        </div>
      )}

      {/* Progress */}
      <section aria-label={t('tcg.collection_overall_progress')} className="rounded-sm border border-primary/20 bg-primary/5 p-4">
        {demoOwnership && <p className="mb-3 text-sm font-bold text-primary">{t('tcg.demo.title')}</p>}
        <TCGProgressBar owned={completion.owned} total={completion.total} size="lg" className="max-w-md" />
        {demoOwnership && <>
          <p role="status" aria-live="polite" aria-atomic="true" className="mt-2 text-sm font-semibold tabular-nums">{t('tcg.demo.progress', { owned: completion.owned, total: completion.total, percent: completion.total > 0 && completion.owned > 0 && completion.percentage === 0 ? '<1' : completion.percentage })}</p>
          <TCGDemoNotice setId={set.id} language={selectedLanguage} ownedCardIds={ownedIds} />
        </>}
        {activation && !demoOwnership && firstValueReached && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-sm border border-emerald-500/35 bg-emerald-500/10 p-3" role="status" aria-live="polite">
            <p className="text-sm font-bold text-emerald-300">{t('tcg.activation.first_card_added', { owned: completion.owned, total: completion.total })}</p>
            <button type="button" onClick={() => document.getElementById('album-card-grid')?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })} className="min-h-11 rounded-sm border border-emerald-500/40 px-4 text-sm font-bold text-emerald-200 hover:bg-emerald-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
              {t('tcg.activation.continue_adding')}
            </button>
          </div>
        )}
      </section>

      {/* Search + filter */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search aria-hidden="true" className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-foreground/30" />
          <label htmlFor={cardSearchId} className="sr-only">{t('tcg.collection_search_cards_placeholder', { defaultValue: 'Search cards' })}</label>
          <input
            id={cardSearchId}
            type="text"
            name="album-card-search"
            autoComplete="off"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('tcg.collection_search_cards_placeholder', { defaultValue: 'Search cards…' })}
            className="min-h-11 w-full rounded-sm border border-border/30 bg-card/40 pl-9 pr-4 text-sm font-semibold text-foreground placeholder:text-foreground/35 focus-visible:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
          />
        </div>
        {missingCards.length > 0 && (
          <button
            type="button"
            onClick={() => setShowMissingOnly((prev) => !prev)}
            aria-pressed={showMissingOnly}
            className={`min-h-11 shrink-0 rounded-sm border px-3 text-[11px] font-black uppercase tracking-[0.06em] transition-[border-color,background-color,color] duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${
              showMissingOnly
                ? 'border-rose-500/50 bg-rose-500/20 text-rose-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20'
            }`}
          >
            {t('tcg.collection_missing')} (<span className="tabular-nums">{missingCards.length}</span>)
          </button>
        )}
        {canUseBulkSelection && (
          <button
            type="button"
            onClick={() => {
              if (bulkSelectionMode) {
                setBulkSelectionMode(false);
                setBulkSelectedIds([]);
                setBulkSheetOpen(false);
              } else {
                setBulkSelectionMode(true);
              }
            }}
            aria-pressed={bulkSelectionMode}
            className={`inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-sm border px-3 text-[11px] font-black uppercase tracking-[0.06em] transition-[border-color,background-color,color] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${bulkSelectionMode ? 'border-primary/45 bg-primary/15 text-primary' : 'border-border/40 bg-card/45 text-foreground/70 hover:border-primary/35 hover:text-primary'}`}
          >
            <ListChecks className="h-4 w-4" aria-hidden="true" />
            {t(bulkSelectionMode ? 'tcg.custom_collections.bulk_cancel_selection' : 'tcg.custom_collections.bulk_select_mode')}
          </button>
        )}
      </div>

      {bulkSelectionMode && canUseBulkSelection && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-primary/25 bg-primary/5 p-3" role="group" aria-label={t('tcg.custom_collections.bulk_selection_controls')}>
          <p className="text-sm font-bold text-foreground/75" role="status" aria-live="polite">
            {t('tcg.custom_collections.bulk_selected_count', { count: bulkSelectedIds.length })}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setBulkSheetOpen(true)}
              disabled={bulkSelectedIds.length === 0}
              className="inline-flex min-h-11 items-center justify-center rounded-sm bg-primary px-4 text-xs font-black text-primary-foreground disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {t('tcg.custom_collections.bulk_configure_selected')}
            </button>
            <button type="button" onClick={() => setBulkSelectedIds([])} disabled={bulkSelectedIds.length === 0} className="inline-flex min-h-11 items-center justify-center rounded-sm border border-border px-3 text-xs font-bold disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              {t('tcg.custom_collections.bulk_clear_selection')}
            </button>
          </div>
        </div>
      )}

      {/* Grid */}
      {filteredCards.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-sm border border-dashed border-border/30 bg-card/20 px-5 py-12 text-center" role="status">
          <p className="text-sm font-bold text-foreground/75">{t('tcg.collection_no_cards_match', { defaultValue: 'No cards match these filters.' })}</p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setRarityFilter(null);
              setShowMissingOnly(false);
            }}
            className="min-h-11 rounded-sm border border-primary/40 bg-primary/10 px-4 text-[11px] font-black uppercase tracking-[0.08em] text-primary transition-[background-color,color] duration-100 hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
          >
            {t('tcg.collection_reset_filters', { defaultValue: 'Reset filters' })}
          </button>
        </div>
      ) : (
        <div id="album-card-grid" className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {filteredCards.map((card, index) => (
            <TCGAlbumCard
              key={card.id}
              card={card}
              priority={index === 0}
              owned={ownedIds.has(card.id)}
              onView={openCard}
              onManage={openVariantSheet}
              collectionKey={resolvedCollectionKey}
              language={selectedLanguage}
              ownerships={ownershipByCard.get(card.id) ?? EMPTY_OWNERSHIPS}
              onOwnershipChange={handleOwnershipChange}
              onToggleOwned={demoOwnership ? toggleDemoOwned : undefined}
              selectionMode={bulkSelectionMode && canUseBulkSelection}
              selected={bulkSelectedIdSet.has(card.id)}
              onSelect={toggleBulkCard}
            />
          ))}
        </div>
      )}

      {rarityCompletion.length > 0 ? (
        <details className="rounded-sm border border-border/35 bg-card/20 px-3">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-xs font-bold text-foreground/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
            <span>
              {t('tcg.filter_rarity')}
              {rarityFilter ? ` · ${getTCGRarityLabel(rarityFilter, t)}` : ''}
            </span>
            <span className="text-[10px] font-semibold text-foreground/40">{rarityCompletion.length}</span>
          </summary>
          <div className="flex flex-wrap gap-2 border-t border-border/30 py-3">
            {rarityCompletion.map((rarity) => (
              <button
                key={rarity.rarity}
                type="button"
                onClick={() => setRarityFilter(rarityFilter === rarity.rarity ? null : rarity.rarity)}
                aria-pressed={rarityFilter === rarity.rarity}
                className="min-h-11 rounded-sm border border-border/30 bg-card/35 px-3 py-2 text-left transition-colors hover:border-primary/30 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
              >
                <span className="block text-[10px] font-black uppercase tracking-[0.08em] text-foreground/50">
                  {getTCGRarityLabel(rarity.rarity, t)}
                </span>
                <span className={getRarityColor(rarity.rarity)}>{rarity.owned}/{rarity.total}</span>
              </button>
            ))}
          </div>
        </details>
      ) : null}

      {missingCards.length > 0 ? (
        <details
          className="rounded-sm border border-border/35 bg-card/20 px-3"
          onToggle={(event) => setIsEstimateOpen(event.currentTarget.open)}
        >
          <summary className="min-h-11 cursor-pointer py-3 text-xs font-bold text-foreground/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
            {t('tcg.completion_estimate_title')}
          </summary>
          <div className="border-t border-border/30 pb-3 pt-2" aria-labelledby="tcg-completion-estimate-title">
            <h2 id="tcg-completion-estimate-title" className="sr-only">{t('tcg.completion_estimate_title')}</h2>
            {estimateCardsQuery.isPending ? (
              <p className="text-sm font-semibold text-foreground/65" role="status" aria-live="polite">{t('tcg.collection_loading')}</p>
            ) : estimateCardsQuery.isError ? (
              <div className="flex flex-wrap items-center justify-between gap-3" role="alert">
                <p className="text-sm font-semibold text-foreground/65">{t('tcg.collection_insights_error')}</p>
                <button
                  type="button"
                  onClick={() => { void estimateCardsQuery.refetch(); }}
                  className="inline-flex min-h-11 items-center rounded-sm border border-primary/40 px-3 text-xs font-bold text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                >
                  {t('common.retry', { defaultValue: 'Retry' })}
                </button>
              </div>
            ) : (
              <>
                <p className="text-xs font-semibold text-foreground/65">
                  {t('tcg.completion_estimate_coverage', { priced: completionEstimate.pricedCount, missing: missingCards.length })}
                </p>
                {completionEstimate.groups.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {completionEstimate.groups.map((group) => {
                      let formattedTotal: string;
                      try {
                        formattedTotal = new Intl.NumberFormat(interfaceLanguage, { style: 'currency', currency: group.currency, maximumFractionDigits: 2 }).format(group.total);
                      } catch {
                        formattedTotal = `${group.total.toFixed(2)} ${group.currency}`;
                      }
                      return (
                        <p key={group.provider + ':' + group.currency} className="rounded-sm border border-primary/20 bg-primary/5 px-3 py-2 text-sm font-bold tabular-nums text-primary">
                          {t('tcg.completion_estimate_partial_total', { total: formattedTotal, count: group.count, source: group.provider === 'cardmarket' ? 'Cardmarket' : 'TCGplayer' })}
                        </p>
                      );
                    })}
                  </div>
                ) : <p className="mt-2 text-sm font-semibold text-foreground/55">{t('tcg.completion_estimate_no_prices')}</p>}
                {completionEstimate.unpricedCount > 0 ? <p className="mt-2 text-[11px] font-medium text-amber-200/75">{t('tcg.completion_estimate_unpriced', { count: completionEstimate.unpricedCount })}</p> : null}
                <p className="mt-2 text-[11px] text-muted-foreground">{t('tcg.completion_estimate_method')}</p>
              </>
            )}
          </div>
        </details>
      ) : null}

      {selectedCard && <TCGCardDetailModal card={selectedCard} tcgLanguage={selectedLanguage} collectionKey={resolvedCollectionKey} isOpen={isDetailOpen} onClose={() => setIsDetailOpen(false)} onOwnershipChange={handleOwnershipChange} demoOwnership={demoOwnership ? { ownedIds, toggleOwned: toggleDemoOwned } : undefined} />}
      {!demoOwnership && managedCard && resolvedCollectionKey && (
        <TCGCollectionVariantSheet
          card={managedCard}
          collectionKey={resolvedCollectionKey}
          language={selectedLanguage}
          open={isVariantSheetOpen}
          onOpenChange={(open) => {
            setIsVariantSheetOpen(open);
            if (!open) setManagedCard(null);
          }}
          onOwnershipChange={handleOwnershipChange}
        />
      )}
      {canUseBulkSelection && resolvedCollectionKey && (
        <TCGBulkCollectionAddSheet
          open={bulkSheetOpen}
          onOpenChange={setBulkSheetOpen}
          collectionKey={resolvedCollectionKey}
          language={selectedLanguage}
          cards={bulkSelectedCards}
          onRemoveCard={(cardId) => setBulkSelectedIds((current) => current.filter((id) => id !== cardId))}
          onApplied={(newlyOwnedCount) => {
            handleOwnershipChange(newlyOwnedCount > 0);
            setBulkSelectedIds([]);
            setBulkSelectionMode(false);
          }}
        />
      )}
    </div>
  );
}
