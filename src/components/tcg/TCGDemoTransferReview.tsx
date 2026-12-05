'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/lib/neon/AuthProvider';
import { useTranslation } from '@/lib/i18n';
import { usePrimeDexStore } from '@/store/primedex';
import { decodeTCGCollectionKey, getTCGCollectionCardIds } from '@/lib/tcg-collections';
import { clearPendingTCGDemoTransfer, type TCGDemoTransferSnapshot } from '@/lib/tcg-demo-transfer';
import { pickSyncState } from '@/lib/supabase/sync-state';
import { waitForSyncChange } from '@/lib/sync-confirmation';
import { useSyncAccessStatus } from '@/hooks/useSyncAccessStatus';
import { retrySyncAccess } from '@/store/sync-access';
import type { TCGCard } from '@/types/tcg';

interface TCGDemoTransferReviewProps {
  snapshot: TCGDemoTransferSnapshot;
  setName: string;
  cards: readonly TCGCard[];
  currentCollectionKey: string;
}

export function TCGDemoTransferReview({
  snapshot,
  setName,
  cards,
  currentCollectionKey,
}: TCGDemoTransferReviewProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const syncStatus = useSyncAccessStatus();
  const collectionCards = usePrimeDexStore((state) => state.tcgCollectionCards);
  const mergeDemoCards = usePrimeDexStore((state) => state.mergeTCGDemoCollectionCards);
  const [reviewOpen, setReviewOpen] = useState(true);
  const [saving, setSaving] = useState(false);
  const [retryPending, setRetryPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const userIdRef = useRef(user?.id ?? null);
  const collectionKeyRef = useRef(currentCollectionKey);
  useLayoutEffect(() => {
    userIdRef.current = user?.id ?? null;
    collectionKeyRef.current = currentCollectionKey;
  }, [currentCollectionKey, user?.id]);

  const collection = decodeTCGCollectionKey(snapshot.collectionKey);
  const currentOwnedIds = useMemo(
    () => new Set(getTCGCollectionCardIds(snapshot.collectionKey, collectionCards)),
    [collectionCards, snapshot.collectionKey],
  );
  const cardById = useMemo(() => new Map(cards.map((card) => [card.id.toLowerCase(), card])), [cards]);
  const allCardsMatchSet = Boolean(collection)
    && snapshot.collectionKey === currentCollectionKey
    && snapshot.cardIds.every((cardId) => cardById.has(cardId.toLowerCase()));
  const newCardIds = snapshot.cardIds.filter((cardId) => !currentOwnedIds.has(cardId));
  const alreadyOwnedCount = snapshot.cardIds.length - newCardIds.length;
  const previewCardIds = newCardIds.slice(0, 5);

  const confirmAndClear = async (expected: ReturnType<typeof pickSyncState>, accountId: string): Promise<void> => {
    const result = await waitForSyncChange(expected, pickSyncState);
    if (
      !result.ok
      || userIdRef.current !== accountId
      || collectionKeyRef.current !== snapshot.collectionKey
    ) {
      setRetryPending(result.ok === false && result.reason !== 'session');
      setError(t('tcg.demo.transfer_save_error'));
      return;
    }

    if (!clearPendingTCGDemoTransfer(snapshot)) {
      setError(t('tcg.demo.transfer_save_error'));
      return;
    }

    setRetryPending(false);
    setSaved(true);
  };

  const transfer = async () => {
    const accountId = user?.id;
    if (
      !accountId
      || syncStatus !== 'ready'
      || currentCollectionKey !== snapshot.collectionKey
      || !allCardsMatchSet
      || saving
    ) return;

    setSaving(true);
    setError(null);
    try {
      const addedIds = mergeDemoCards(snapshot.collectionKey, snapshot.cardIds);
      if (addedIds === null) {
        setError(t('tcg.demo.transfer_save_error'));
        return;
      }
      if (addedIds.length === 0) {
        // There is no write to confirm. Keep the pending snapshot until a
        // later review can verify an actual synchronized change.
        return;
      }

      const expected = pickSyncState();
      await confirmAndClear(expected, accountId);
    } catch {
      setError(t('tcg.demo.transfer_save_error'));
    } finally {
      setSaving(false);
    }
  };

  const retrySynchronization = async () => {
    const accountId = user?.id;
    if (
      !accountId
      || syncStatus !== 'ready'
      || currentCollectionKey !== snapshot.collectionKey
      || saving
    ) return;

    setSaving(true);
    setError(null);
    try {
      const expected = pickSyncState();
      const confirmation = confirmAndClear(expected, accountId);
      retrySyncAccess();
      await confirmation;
    } catch {
      setError(t('tcg.demo.transfer_save_error'));
    } finally {
      setSaving(false);
    }
  };

  if (!user || syncStatus !== 'ready') return null;

  return (
    <section
      aria-labelledby="tcg-demo-transfer-title"
      aria-busy={saving}
      className="mb-6 rounded-sm border border-primary/25 bg-accent/35 p-4 sm:p-5"
    >
      {saved ? (
        <p role="status" className="text-sm font-bold leading-6 text-foreground">
          {t('tcg.demo.transfer_saved')}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 id="tcg-demo-transfer-title" className="text-base font-black tracking-tight text-foreground">
                {t('tcg.demo.transfer_heading')}
              </h2>
              {!reviewOpen && (
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  {setName} · {collection?.language.toUpperCase()} · {snapshot.cardIds.length}
                </p>
              )}
            </div>
            {!reviewOpen && (
              <button
                type="button"
                onClick={() => setReviewOpen(true)}
                className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-sm border border-primary/35 px-3 text-sm font-bold text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {t('tcg.demo.transfer_review')}
              </button>
            )}
          </div>

          {reviewOpen && (
            <>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-foreground/75">
                {t('tcg.demo.transfer_description', {
                  set: setName,
                  language: collection?.language.toUpperCase() ?? '',
                })}
              </p>

              {!allCardsMatchSet ? (
                <>
                  <p role="alert" className="mt-3 text-sm font-semibold leading-6 text-destructive">
                    {t('tcg.demo.transfer_invalid')}
                  </p>
                  <button
                    type="button"
                    onClick={() => setReviewOpen(false)}
                    className="mt-4 inline-flex min-h-11 items-center justify-center rounded-sm border border-border px-4 text-sm font-bold text-foreground hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    {t('tcg.demo.transfer_later')}
                  </button>
                </>
              ) : (
                <>
                  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm font-semibold text-foreground">
                    <p>{t(`tcg.demo.${newCardIds.length === 1 ? 'transfer_new_card' : 'transfer_new_cards'}`, { count: newCardIds.length })}</p>
                    <p className="text-muted-foreground">
                      {t(`tcg.demo.${alreadyOwnedCount === 1 ? 'transfer_existing_card' : 'transfer_existing_cards'}`, { count: alreadyOwnedCount })}
                    </p>
                  </div>

                  {previewCardIds.length > 0 && (
                    <div className="mt-3">
                      <p className="text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">
                        {t('tcg.demo.transfer_card_list')}
                      </p>
                      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm leading-6 text-foreground">
                        {previewCardIds.map((cardId) => (
                          <li key={cardId}>{cardById.get(cardId.toLowerCase())?.name ?? cardId}</li>
                        ))}
                      </ul>
                      {newCardIds.length > previewCardIds.length && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t('tcg.demo.transfer_more', { count: newCardIds.length - previewCardIds.length })}
                        </p>
                      )}
                    </div>
                  )}

                  {newCardIds.length === 0 && retryPending ? (
                    <p role="status" className="mt-3 text-sm font-semibold leading-6 text-foreground/80">
                      {t('tcg.demo.transfer_retry_pending')}
                    </p>
                  ) : newCardIds.length === 0 ? (
                    <p role="status" className="mt-3 text-sm font-semibold leading-6 text-foreground/80">
                      {t('tcg.demo.transfer_no_additions')}
                    </p>
                  ) : null}

                  {error && <p role="alert" className="mt-3 text-sm font-semibold leading-6 text-destructive">{error}</p>}
                  {saving && <p role="status" className="mt-3 text-sm font-semibold text-foreground/75">{t('tcg.demo.transfer_saving')}</p>}

                  <div className="mt-4 flex flex-wrap gap-2">
                    {newCardIds.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => { void transfer(); }}
                        disabled={saving}
                        className="inline-flex min-h-11 items-center justify-center rounded-sm bg-primary px-4 text-sm font-black text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {newCardIds.length === 1
                          ? t('tcg.demo.transfer_confirm_one', { count: newCardIds.length })
                          : t('tcg.demo.transfer_confirm_other', { count: newCardIds.length })}
                      </button>
                    ) : retryPending ? (
                      <button
                        type="button"
                        onClick={() => { void retrySynchronization(); }}
                        disabled={saving}
                        className="inline-flex min-h-11 items-center justify-center rounded-sm bg-primary px-4 text-sm font-black text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {t('tcg.demo.transfer_retry_sync')}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setReviewOpen(false)}
                      disabled={saving}
                      className="inline-flex min-h-11 items-center justify-center rounded-sm border border-border px-4 text-sm font-bold text-foreground hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {t('tcg.demo.transfer_later')}
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
