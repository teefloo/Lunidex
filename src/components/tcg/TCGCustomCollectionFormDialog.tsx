'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useSyncAccessStatus } from '@/hooks/useSyncAccessStatus';
import { useTranslation } from '@/lib/i18n';
import { useAuth } from '@/lib/neon/AuthProvider';
import { usePrimeDexStore } from '@/store/primedex';
import type { TCGCustomCollection } from '@primedex/core/lib/tcg-custom-collections';
import { requestSyncAccess, retrySyncAccess, type SyncAccessStatus } from '@/store/sync-access';
import { pickSyncState } from '@/lib/supabase/sync-state';
import { waitForSyncChange, type SyncChangeFailure } from '@/lib/sync-confirmation';

interface TCGCustomCollectionFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  collection?: TCGCustomCollection;
  onSaved?: (collectionId: string) => void;
}

export function TCGCustomCollectionFormDialog({
  open,
  onOpenChange,
  collection,
  onSaved,
}: TCGCustomCollectionFormDialogProps) {
  const { t } = useTranslation();
  const { enabled: authEnabled, loading: authLoading, sessionStatus, user, retrySession } = useAuth();
  const syncStatus = useSyncAccessStatus();
  const createCollection = usePrimeDexStore((state) => state.createTCGCustomCollection);
  const editCollection = usePrimeDexStore((state) => state.editTCGCustomCollection);
  const [name, setName] = useState(collection?.name ?? '');
  const [description, setDescription] = useState(collection?.description ?? '');
  const [nameError, setNameError] = useState('');
  const [formError, setFormError] = useState('');
  const [formErrorSyncStatus, setFormErrorSyncStatus] = useState<SyncAccessStatus | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const submitGuard = useRef(false);
  const pendingCreateId = useRef<string | null>(null);
  const accessReady = authEnabled
    && !authLoading
    && sessionStatus === 'resolved'
    && Boolean(user)
    && syncStatus === 'ready';

  const accessPrompt = !authEnabled
    ? 'unconfigured'
    : sessionStatus === 'unavailable'
      ? 'session-unavailable'
      : user && syncStatus === 'unavailable'
        ? 'sync-unavailable'
        : !user && !authLoading && sessionStatus === 'resolved' && syncStatus === 'unauthenticated'
          ? 'sign-in-required'
          : accessReady
            ? 'ready'
            : 'checking';

  const visibleFormError = formErrorSyncStatus !== null
    && formErrorSyncStatus !== 'ready'
    && syncStatus === 'ready'
    ? ''
    : formError;

  const syncErrorMessage = (reason: SyncChangeFailure): string => t(reason === 'too-large'
    ? 'common.sync_too_large'
    : reason === 'conflict'
      ? 'common.sync_conflict'
      : reason === 'session'
        ? 'common.sync_session'
        : 'common.sync_failed');

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitGuard.current) return;
    const normalizedName = name.trim();
    if (!normalizedName || normalizedName.length > 120) {
      setNameError(t('tcg.custom_collections.invalid_name'));
      setFormError('');
      setFormErrorSyncStatus(null);
      return;
    }
    setNameError('');
    if (!accessReady) return;

    const normalizedDescription = description.trim();
    let collectionId: string;
    submitGuard.current = true;
    setIsSaving(true);
    setFormError('');
    setFormErrorSyncStatus(null);

    const savedDraftId = pendingCreateId.current;
    const hasSavedDraft = savedDraftId !== null
      && usePrimeDexStore.getState().tcgCustomCollections.some((entry) => entry.id === savedDraftId);
    const existingId = collection?.id ?? (hasSavedDraft ? savedDraftId : null);

    if (existingId) {
      if (!editCollection(existingId, normalizedName, normalizedDescription)) {
        setFormError(t('tcg.custom_collections.save_error'));
        setFormErrorSyncStatus(null);
        submitGuard.current = false;
        setIsSaving(false);
        return;
      }
      collectionId = existingId;
    } else {
      collectionId = createCollection(normalizedName, normalizedDescription);
      if (!collectionId) {
        setFormError(t('tcg.custom_collections.save_error'));
        setFormErrorSyncStatus(null);
        submitGuard.current = false;
        setIsSaving(false);
        return;
      }
      pendingCreateId.current = collectionId;
    }
    try {
      const result = await waitForSyncChange(pickSyncState(), pickSyncState);
      if (!result.ok) {
        setFormError(syncErrorMessage(result.reason));
        setFormErrorSyncStatus(syncStatus);
        return;
      }
      onSaved?.(collectionId);
      onOpenChange(false);
    } finally {
      submitGuard.current = false;
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!isSaving) onOpenChange(nextOpen); }}>
      <DialogContent className="sm:max-w-lg" aria-labelledby="custom-collection-form-title" aria-busy={isSaving}>
        <DialogHeader>
          <DialogTitle id="custom-collection-form-title" className="pr-10 text-lg font-black">
            {collection ? t('tcg.custom_collections.edit_title') : t('tcg.custom_collections.create_title')}
          </DialogTitle>
          <DialogDescription>{t('tcg.custom_collections.description')}</DialogDescription>
        </DialogHeader>
        {accessPrompt !== 'ready' && (
          <div role="status" aria-live="polite" className="space-y-3 rounded-sm border border-primary/30 bg-primary/10 px-4 py-3 text-sm leading-6 text-foreground">
            <p>
              {accessPrompt === 'unconfigured'
                ? t('tcg.custom_collections.account_sync_unconfigured')
                : accessPrompt === 'session-unavailable'
                  ? t('tcg.custom_collections.account_session_unavailable')
                  : accessPrompt === 'sync-unavailable'
                    ? t('tcg.custom_collections.account_sync_unavailable')
                    : accessPrompt === 'sign-in-required'
                      ? t('tcg.custom_collections.account_required')
                      : t('tcg.custom_collections.account_checking')}
            </p>
            {accessPrompt === 'sign-in-required' && (
              <button
                type="button"
                onClick={() => requestSyncAccess()}
                className="inline-flex min-h-11 items-center justify-center rounded-sm border border-primary/40 bg-background/80 px-4 font-bold text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {t('tcg.custom_collections.account_sign_in')}
              </button>
            )}
            {accessPrompt === 'session-unavailable' && (
              <button
                type="button"
                onClick={retrySession}
                className="inline-flex min-h-11 items-center justify-center rounded-sm border border-primary/40 bg-background/80 px-4 font-bold text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {t('tcg.custom_collections.account_retry_session')}
              </button>
            )}
            {accessPrompt === 'sync-unavailable' && (
              <button
                type="button"
                onClick={retrySyncAccess}
                className="inline-flex min-h-11 items-center justify-center rounded-sm border border-primary/40 bg-background/80 px-4 font-bold text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {t('tcg.custom_collections.account_retry_sync')}
              </button>
            )}
          </div>
        )}
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="space-y-2 text-sm font-bold">
            <label className="block" htmlFor="custom-collection-name">{t('tcg.custom_collections.name')}</label>
            <Input
              id="custom-collection-name"
              autoFocus
              value={name}
              onChange={(event) => { setName(event.target.value); setNameError(''); setFormError(''); setFormErrorSyncStatus(null); }}
              disabled={isSaving || !authEnabled}
              maxLength={120}
              required
              placeholder={t('tcg.custom_collections.name_placeholder')}
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? 'custom-collection-name-error' : undefined}
            />
            {nameError && <p id="custom-collection-name-error" role="alert" className="text-sm font-semibold text-destructive">{nameError}</p>}
            <span className="block text-right text-xs font-medium text-muted-foreground">{name.length}/120</span>
          </div>
          <div className="space-y-2 text-sm font-bold">
            <label className="block" htmlFor="custom-collection-description">{t('tcg.custom_collections.description_label')}</label>
            <textarea
              id="custom-collection-description"
              value={description}
              onChange={(event) => { setDescription(event.target.value); setFormError(''); setFormErrorSyncStatus(null); }}
              disabled={isSaving || !authEnabled}
              maxLength={2_000}
              rows={4}
              placeholder={t('tcg.custom_collections.description_placeholder')}
              className="glass-control min-h-24 w-full resize-y rounded-sm border border-input/70 px-4 py-3 text-base outline-none transition focus-visible:ring-2 focus-visible:ring-primary/50 md:text-sm"
            />
            <span className="block text-right text-xs font-medium text-muted-foreground">{description.length}/2000</span>
          </div>
          {visibleFormError && <p role="alert" className="text-sm font-semibold text-destructive">{visibleFormError}</p>}
          <DialogFooter>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              disabled={isSaving}
              className="inline-flex min-h-11 items-center justify-center rounded-sm border border-border px-4 font-bold hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {t('tcg.custom_collections.cancel')}
            </button>
            <button
              type="submit"
              disabled={isSaving || !accessReady}
              aria-busy={isSaving}
              className="inline-flex min-h-11 items-center justify-center rounded-sm bg-primary px-4 font-black text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              {isSaving ? <Loader2 className="mr-2 h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : null}
              {isSaving ? t('common.saving_changes') : t('tcg.custom_collections.save')}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
