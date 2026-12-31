'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueries } from '@tanstack/react-query';
import Image from 'next/image';
import { Plus, Minus, Trash2, LayoutGrid, Search, Loader2, X } from 'lucide-react';
import Header from '@/components/layout/Header';
import PageHeader from '@/components/layout/PageHeader';
import { Breadcrumbs } from '@/components/layout/Breadcrumbs';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { HoldToConfirm } from '@/components/ui/hold-to-confirm';
import { useTranslation } from '@/lib/i18n';
import { useMounted } from '@/hooks/useMounted';
import { usePrimeDexStore } from '@/store/primedex';
import { searchCards, DEFAULT_TCG_CARD_FILTERS, getTCGCard } from '@/lib/api/tcg';
import { tcgKeys } from '@/lib/api/keys';
import { getCardMarketValue } from '@/lib/tcg-collection';
import { cn } from '@/lib/utils';
import { TCGPageTabs } from '@/components/tcg/TCGPageTabs';
import { useLocaleHref } from '@/hooks/useLocaleHref';
import { capturePostHogEvent } from '@/lib/posthog-client';
import { POSTHOG_EVENTS } from '@/lib/posthog-events';

const MAX_DECK_SIZE = 60;

export default function DeckBuilderClient() {
  const { t } = useTranslation();
  const localeHref = useLocaleHref();
  const mounted = useMounted();
  const decks = usePrimeDexStore((s) => s.tcgDecks);
  const createDeck = usePrimeDexStore((s) => s.createTCGDeck);
  const deleteDeck = usePrimeDexStore((s) => s.deleteTCGDeck);
  const renameDeck = usePrimeDexStore((s) => s.renameTCGDeck);
  const addCard = usePrimeDexStore((s) => s.addCardToTCGDeck);
  const removeCard = usePrimeDexStore((s) => s.removeCardFromTCGDeck);
  const browseLanguage = usePrimeDexStore((s) => s.tcgBrowseLanguage);
  const displayCurrency = usePrimeDexStore((s) => s.tcgDisplayCurrency);
  const hasHydrated = usePrimeDexStore((s) => s._hasHydrated);

  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  // The raw input stays responsive; the query only sees committed values.
  const [committedSearchTerm, setCommittedSearchTerm] = useState('');
  const searchTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (searchTimerRef.current !== null) window.clearTimeout(searchTimerRef.current);
  }, []);
  const handleSearchChange = (value: string): void => {
    setSearchTerm(value);
    if (searchTimerRef.current !== null) window.clearTimeout(searchTimerRef.current);
    searchTimerRef.current = window.setTimeout(() => {
      setCommittedSearchTerm(value);
      if (value.trim().length > 1) {
        capturePostHogEvent(POSTHOG_EVENTS.tcgDeckSearchUsed, {
          query_length_bucket: value.trim().length <= 3 ? '1_3' : value.trim().length <= 8 ? '4_8' : '9_plus',
        });
      }
    }, 300);
  };
  const [newDeckName, setNewDeckName] = useState('');

  const selectedDeck = decks.find((d) => d.id === selectedDeckId) ?? null;

  const { data: searchResults, isFetching } = useQuery({
    queryKey: ['tcg', 'deck-builder-search', committedSearchTerm, browseLanguage],
    queryFn: async ({ signal }) => searchCards(
      { ...DEFAULT_TCG_CARD_FILTERS, searchTerm: committedSearchTerm },
      browseLanguage,
      1,
      24,
      signal,
    ),
    enabled: mounted && hasHydrated && committedSearchTerm.trim().length > 1,
    staleTime: 5 * 60 * 1000,
  });

  const deckCardIds = useMemo(() => selectedDeck?.cards.map((c) => c.cardId) ?? [], [selectedDeck]);

  const deckCardQueries = useQueries({
    queries: deckCardIds.map((cardId) => ({
      queryKey: tcgKeys.card(cardId, browseLanguage),
      queryFn: ({ signal }: { signal: AbortSignal }) => getTCGCard(cardId, browseLanguage, signal),
      staleTime: 60 * 60 * 1000,
      enabled: mounted && hasHydrated,
    })),
  });

  const deckCardsWithData = useMemo(() => {
    if (!selectedDeck) return [];
    return selectedDeck.cards.map((entry, index) => ({
      ...entry,
      card: deckCardQueries[index]?.data ?? null,
    }));
  }, [selectedDeck, deckCardQueries]);

  const totalCount = selectedDeck?.cards.reduce((sum, c) => sum + c.quantity, 0) ?? 0;
  const pricedDeckCards = deckCardsWithData.filter((entry) => {
    if (!entry.card) return false;
    return getCardMarketValue(entry.card, displayCurrency) !== null;
  });
  const totalValue = pricedDeckCards.reduce((sum, entry) => {
    if (!entry.card) return sum;
    const value = getCardMarketValue(entry.card, displayCurrency);
    return value ? sum + value.amount * entry.quantity : sum;
  }, 0);
  const totalValueLabel = pricedDeckCards.length > 0
    ? (() => {
        try {
          return new Intl.NumberFormat(undefined, {
            style: 'currency',
            currency: displayCurrency,
            maximumFractionDigits: 2,
          }).format(totalValue);
        } catch {
          return `${totalValue.toFixed(2)} ${displayCurrency}`;
        }
      })()
    : null;

  const handleCreateDeck = () => {
    const name = newDeckName.trim() || t('tcg.deck_builder.default_deck_name', { defaultValue: 'New Deck' });
    const id = createDeck(name);
    if (!id) return;
    capturePostHogEvent(POSTHOG_EVENTS.tcgDeckCreated, { has_custom_name: Boolean(newDeckName.trim()) });
    setSelectedDeckId(id);
    setNewDeckName('');
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-background text-foreground">
      <Header />

      <main className="tcg-deck-builder page-shell page-shell--header-offset pb-20">
        <TCGPageTabs context="catalog" />
        <Breadcrumbs
          items={[
            { label: t('common.home'), href: localeHref('/') },
            { label: t('tcg.page_title'), href: localeHref('/tcg') },
            { label: t('tcg.deck_builder.title', { defaultValue: 'Deck Builder' }) },
          ]}
          homeLabel={t('common.home')}
          className="!px-0 !pt-0 mb-6"
        />
        <PageHeader
          variant="compact"
          eyebrow={null}
          title={t('tcg.deck_builder.title', { defaultValue: 'Deck Builder' })}
          subtitle={t('tcg.deck_builder.subtitle', { defaultValue: 'Build a 60-card Pokémon TCG deck (max 4 copies per card, except basic Energy)' })}
          icon={LayoutGrid}
        />

        <div className="grid gap-6 xl:grid-cols-[280px_minmax(0,1fr)]">
          <aside className="page-surface rounded-xl border border-border p-4 space-y-4 xl:sticky xl:top-24 xl:h-fit">
            <h3 className="text-xs font-semibold text-muted-foreground">
              {t('tcg.deck_builder.my_decks', { defaultValue: 'My Decks' })}
            </h3>
            <div className="flex gap-2">
              <input
                type="text"
                value={newDeckName}
                onChange={(e) => setNewDeckName(e.target.value)}
                placeholder={t('tcg.deck_builder.new_deck_placeholder', { defaultValue: 'Deck name...' })}
                className="min-h-11 flex-1 min-w-0 rounded-md border border-border bg-muted/40 px-3 text-xs text-foreground placeholder:text-foreground/30 focus:border-primary/40 focus:outline-none"
              />
              <Button
                size="sm"
                onClick={handleCreateDeck}
                aria-label={t('tcg.deck_builder.create_deck', { defaultValue: 'Create deck' })}
                className="min-h-11 min-w-11"
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </div>
            <div className="space-y-1.5">
              {decks.length === 0 ? (
                <p className="text-xs text-foreground/40">{t('tcg.deck_builder.no_decks', { defaultValue: 'No decks yet.' })}</p>
              ) : (
                decks.map((deck) => (
                  <div
                    key={deck.id}
                    className={cn(
                      'tcg-deck-entry flex items-center justify-between gap-2 rounded-lg border px-3 py-2 transition-colors',
                      selectedDeckId === deck.id
                        ? 'border-primary/40 bg-primary/10'
                        : 'border-border bg-card/40 hover:border-foreground/25',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedDeckId(deck.id)}
                      aria-pressed={selectedDeckId === deck.id}
                      className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md min-h-11 py-1"
                    >
                      <p className="truncate text-xs font-semibold text-foreground/85">{deck.name}</p>
                      <p className="text-[11px] tabular-nums text-foreground/40">
                        {deck.cards.reduce((sum, c) => sum + c.quantity, 0)}/{MAX_DECK_SIZE}
                      </p>
                    </button>
                    <div className="shrink-0">
                      <HoldToConfirm
                        onConfirm={() => {
                          deleteDeck(deck.id);
                          capturePostHogEvent(POSTHOG_EVENTS.tcgDeckDeleted, { result: 'success' });
                          if (selectedDeckId === deck.id) setSelectedDeckId(null);
                        }}
                        durationMs={1200}
                        variant="ghost"
                        size="icon"
                        label={`${t('tcg.deck_builder.delete_deck', { defaultValue: 'Delete deck' })} (${t('common.hold_to_delete', { defaultValue: 'Hold to delete' })})`}
                        holdingLabel={t('common.hold_to_delete_holding', { defaultValue: 'Keep holding…' })}
                        confirmedLabel={t('common.hold_to_delete_done', { defaultValue: 'Deleted' })}
                        className="min-h-11 min-w-11 text-foreground/45 hover:bg-destructive/10 hover:text-destructive data-[state=holding]:bg-destructive/15 data-[state=holding]:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </HoldToConfirm>
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>

          <section className="space-y-6">
            {!selectedDeck ? (
              <div className="page-surface flex flex-col items-center justify-center gap-3 rounded-xl border border-border p-12 text-center">
                <LayoutGrid className="h-8 w-8 text-foreground/20" />
                <p className="text-sm text-foreground/50">
                  {t('tcg.deck_builder.select_deck_hint', { defaultValue: 'Create or select a deck to start building.' })}
                </p>
              </div>
            ) : (
              <>
                <div className="page-surface flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4">
                  <input
                    value={selectedDeck.name}
                    onChange={(e) => renameDeck(selectedDeck.id, e.target.value)}
                    className="bg-transparent text-lg font-semibold text-foreground/90 focus:outline-none border-b border-transparent focus:border-primary/40"
                  />
                  <div className="flex items-center gap-3 tabular-nums">
                    <Badge variant={totalCount === MAX_DECK_SIZE ? 'default' : 'outline'}>
                      {totalCount}/{MAX_DECK_SIZE}
                    </Badge>
                    {totalValueLabel && (
                      <Badge variant="outline">
                        ~{totalValueLabel}
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="page-surface rounded-xl border border-border p-4">
                  <div className="relative mb-4">
                    <div className="pointer-events-none absolute inset-y-0 left-0 z-10 flex items-center pl-3">
                      <Search className="h-4 w-4 text-foreground/30" />
                    </div>
                    <input
                      aria-label={t('tcg.deck_builder.search_placeholder', { defaultValue: 'Search cards to add...' })}
                      type="text"
                      value={searchTerm}
                      onChange={(e) => handleSearchChange(e.target.value)}
                      placeholder={t('tcg.deck_builder.search_placeholder', { defaultValue: 'Search cards to add...' })}
                      className="min-h-11 w-full rounded-md border border-border/70 bg-muted/40 pl-9 pr-9 text-sm text-foreground placeholder:text-foreground/30 focus:border-primary/40 focus:outline-none"
                    />
                    {searchTerm && (
                      <button
                        type="button"
                        onClick={() => handleSearchChange('')}
                        aria-label={t('tcg.deck_builder.clear_search', { defaultValue: 'Clear card search' })}
                        className="absolute right-1 top-1/2 inline-flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center text-foreground/30 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  {isFetching ? (
                    <div className="flex justify-center py-8">
                      <Loader2 className="h-6 w-6 animate-spin text-primary/50" />
                    </div>
                  ) : searchResults && searchResults.cards.length > 0 ? (
                    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6">
                      {searchResults.cards.map((card) => {
                        const isEnergyBasic = card.category === 'Energy' && card.energyType !== 'Special';
                        return (
                          <button
                            key={card.id}
                            type="button"
                            onClick={() => {
                              addCard(selectedDeck.id, card.id, isEnergyBasic);
                              capturePostHogEvent(POSTHOG_EVENTS.tcgDeckCardAdded, {
                                card_id: card.id,
                                category: card.category,
                                basic_energy: isEnergyBasic,
                              });
                            }}
                            disabled={totalCount >= MAX_DECK_SIZE}
                            aria-label={t('tcg.deck_builder.add_card_aria', {
                              name: card.name,
                              set: card.set?.name ?? card.id,
                              number: card.localId,
                            })}
                            className="group relative rounded-lg border border-border/60 bg-card/40 p-1.5 text-left transition-all hover:border-primary/40 disabled:opacity-40"
                          >
                            {(card.image || card.imageUrl) && (
                              <Image
                                src={`${card.image || card.imageUrl}/low.webp`}
                                alt=""
                                width={120}
                                height={168}
                                className="w-full rounded-md object-contain"
                                unoptimized
                              />
                            )}
                            <p className="mt-1 truncate text-[11px] font-bold text-foreground/70 group-hover:text-primary">
                              {card.name}
                            </p>
                            <p className="truncate text-[10px] text-foreground/45">
                              {card.set?.name ?? card.id} · #{card.localId}
                            </p>
                            <div className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground opacity-0 transition-opacity group-hover:opacity-100">
                              <Plus className="h-3 w-3" />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : searchTerm.trim().length > 1 ? (
                    <p className="py-8 text-center text-sm text-foreground/40">
                      {t('tcg.deck_builder.no_search_results', { defaultValue: 'No cards found.' })}
                    </p>
                  ) : null}
                </div>

                <div className="page-surface rounded-xl border border-border p-4">
                  <h3 className="mb-3 text-xs font-semibold text-muted-foreground">
                    {t('tcg.deck_builder.deck_list', { defaultValue: 'Deck List' })}
                  </h3>
                  {deckCardsWithData.length === 0 ? (
                    <p className="text-sm text-foreground/40">
                      {t('tcg.deck_builder.empty_deck', { defaultValue: 'No cards added yet. Search above to add cards.' })}
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {deckCardsWithData.map((entry) => (
                        <div
                          key={entry.cardId}
                          className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-background/40 px-3 py-2"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-foreground/85">
                              {entry.card?.name ?? entry.cardId}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                removeCard(selectedDeck.id, entry.cardId);
                                capturePostHogEvent(POSTHOG_EVENTS.tcgDeckCardRemoved, { card_id: entry.cardId });
                              }}
                              aria-label={t('tcg.deck_builder.decrease_card', { name: entry.card?.name ?? entry.cardId, defaultValue: `Decrease ${entry.card?.name ?? entry.cardId} quantity` })}
                              className="inline-flex min-h-11 min-w-11 items-center justify-center text-foreground/40 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="w-6 text-center text-xs font-semibold tabular-nums">{entry.quantity}</span>
                            <button
                              type="button"
                              onClick={() => {
                                addCard(selectedDeck.id, entry.cardId, entry.card?.category === 'Energy' && entry.card?.energyType !== 'Special');
                                capturePostHogEvent(POSTHOG_EVENTS.tcgDeckCardAdded, {
                                  card_id: entry.cardId,
                                  category: entry.card?.category,
                                  basic_energy: entry.card?.category === 'Energy' && entry.card?.energyType !== 'Special',
                                });
                              }}
                              disabled={totalCount >= MAX_DECK_SIZE || (entry.card?.category !== 'Energy' && entry.quantity >= 4)}
                              aria-label={t('tcg.deck_builder.increase_card', { name: entry.card?.name ?? entry.cardId, defaultValue: `Increase ${entry.card?.name ?? entry.cardId} quantity` })}
                              className="inline-flex min-h-11 min-w-11 items-center justify-center text-foreground/40 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-30"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
