'use client';

import { useContext, useEffect, useRef, useState } from 'react';
import { del as idbDel, get as idbGet, set as idbSet } from 'idb-keyval';
import { toast } from '@/lib/toast';
import { useTranslation } from '@/lib/i18n';
import { persistTCGBrowseLanguageCookie } from '@/lib/tcg-language';
import { SYNCED_KEYS, usePrimeDexStore } from '@/store/primedex';
import { getSyncAccessStatus, onSyncAccessRetry, setSyncAccessStatus } from '@/store/sync-access';
import { fetchAppApi } from '@/lib/app-api';
import { isLikelyNetworkError, reportFallback, reportSentryException } from '@/lib/sentry-observability';
import { getFirstPersistedTcgValue, getPersistedTcgAddition } from '@/lib/tcg-persistence-measurement';
import { setProductTrackingIdentity, trackTcgPersistedValue, trackReturnAfterActivation } from '@/lib/product-measurement';
import { capturePostHogEvent } from '@/lib/posthog-client';
import { retryAsync } from '@/lib/retry';
import { AuthContext } from '@/lib/auth/AuthProvider';
import {
  confirmTCGInvestmentSaves,
  hasPendingTCGInvestmentSaves,
  rejectPendingTCGInvestmentSaves,
  type TCGInvestmentSaveFailure,
} from '@/lib/tcg-investment-save';
import {
  confirmPendingSyncChanges,
  rejectPendingSyncChanges,
  rejectSupersededSyncChanges,
} from '@/lib/sync-confirmation';
import {
  getSyncWriteStatus,
  queueSyncWrite,
  reportSyncWriteError,
  reportSyncWriteSaved,
  reportSyncWriteSaving,
  resetSyncWriteStatus,
} from '@/store/sync-write-status';
import {
  advanceSyncMetadata,
  applySyncState,
  buildSyncPayload,
  extractSyncMetadata,
  getInitialSyncState,
  hasRemovedSyncKeys,
  normalizeSyncMetadata,
  pickSyncState,
  preserveLocalPreferences,
  reconcileCachedTCGCustomCollectionLayouts,
  reconcileRemoteState,
  reconcileSyncState,
  type SyncMetadata,
} from './sync-state';
import {
  pruneTCGCustomCollectionLayoutTombstones,
  readTCGCustomCollectionLayoutCache,
  writeTCGCustomCollectionLayoutCache,
} from './tcg-custom-collection-layout-cache';

// Give a card click a short coalescing window, then send one write. The
// remote version is cached between writes so the normal path is one PUT.
const SYNC_DEBOUNCE_MS = 100;
const REMOTE_STATE_REQUEST_TIMEOUT_MS = 10_000;
const MAX_RETRY_AFTER_MS = 2_000;
const RETRY_DELAYS_MS = [300, 900] as const;
const USER_STATE_CACHE_PREFIX = 'lunidex-user-state-v1:';

type Snapshot = ReturnType<typeof pickSyncState>;

function areSyncSnapshotsEqual(a: Snapshot, b: Snapshot): boolean {
  return SYNCED_KEYS.every((key) => Object.is(a[key], b[key]));
}

function areSyncSnapshotsValueEqual(a: Snapshot, b: Snapshot): boolean {
  return SYNCED_KEYS.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));
}

interface RemoteState {
  data: unknown;
  updatedAt: string | null;
  hasPendingLocalChanges?: boolean;
}

function getUserStateCacheKey(userId: string): string {
  return `${USER_STATE_CACHE_PREFIX}${userId}`;
}

function isValidCachedRemoteState(value: unknown): value is RemoteState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as { data?: unknown; updatedAt?: unknown; hasPendingLocalChanges?: unknown };
  return (
    typeof candidate.data === 'object'
    && candidate.data !== null
    && !Array.isArray(candidate.data)
    && (candidate.updatedAt === null || typeof candidate.updatedAt === 'string')
    && (candidate.hasPendingLocalChanges === undefined || typeof candidate.hasPendingLocalChanges === 'boolean')
  );
}

async function readCachedRemoteState(userId: string): Promise<RemoteState | null> {
  if (!userId || typeof indexedDB === 'undefined') return null;
  try {
    const cached = await idbGet(getUserStateCacheKey(userId));
    return isValidCachedRemoteState(cached) ? cached : null;
  } catch {
    return null;
  }
}

async function writeCachedRemoteState(userId: string, state: RemoteState): Promise<void> {
  if (!userId || typeof indexedDB === 'undefined') return;
  try {
    await idbSet(getUserStateCacheKey(userId), {
      data: state.data,
      updatedAt: state.updatedAt,
      ...(state.hasPendingLocalChanges ? { hasPendingLocalChanges: true } : {}),
    });
  } catch {
    // IndexedDB cache writes are best effort.
  }
}

async function deleteCachedRemoteState(userId: string): Promise<void> {
  if (!userId || typeof indexedDB === 'undefined') return;
  try {
    await idbDel(getUserStateCacheKey(userId));
  } catch {
    // IndexedDB cache cleanup is best effort.
  }
}

class RemoteStateError extends Error {
  constructor(
    public readonly status: number,
    public readonly retryAfterMs?: number,
  ) {
    super(`User state unavailable (${status})`);
    this.name = 'RemoteStateError';
  }
}

class InvalidRemoteStateError extends Error {
  constructor() {
    super('The saved account state response was invalid.');
    this.name = 'InvalidRemoteStateError';
  }
}

interface SaveResult {
  saved: boolean;
  conflict: boolean;
  unauthenticated: boolean;
  tooLarge: boolean;
  status: number;
  remote: RemoteState | null;
}

function parseRetryAfterMs(response: Response): number | undefined {
  const raw = response.headers?.get('Retry-After')?.trim();
  if (!raw) return undefined;
  if (/^\d+$/.test(raw)) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, Number(raw) * 1_000));
  }
  const timestamp = Date.parse(raw);
  if (!Number.isFinite(timestamp)) return undefined;
  return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, timestamp - Date.now()));
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

function shouldRetryRemoteStateError(error: unknown): boolean {
  if (error instanceof InvalidRemoteStateError) return false;
  if (error instanceof RemoteStateError) return error.status === 429 || error.status >= 500;
  if (isLikelyNetworkError(error)) {
    return typeof navigator === 'undefined' || navigator.onLine;
  }
  return isTimeoutError(error);
}

function getRemoteStateRetryDelayMs(attempt: number, error?: unknown): number {
  if (error instanceof RemoteStateError && error.retryAfterMs !== undefined) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, error.retryAfterMs));
  }
  return RETRY_DELAYS_MS[attempt] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1];
}

function classifySyncError(
  error: unknown,
): { errorType: string; status?: number; isUnexpected: boolean } {
  if (error instanceof InvalidRemoteStateError) {
    return { errorType: 'InvalidPayload', isUnexpected: true };
  }
  if (error instanceof RemoteStateError) {
    if (error.status === 401 || error.status === 403) {
      return { errorType: 'AuthExpired', status: error.status, isUnexpected: false };
    }
    if (error.status === 429) {
      return { errorType: 'Http429', status: error.status, isUnexpected: false };
    }
    if (error.status >= 500) {
      return { errorType: 'Http5xx', status: error.status, isUnexpected: true };
    }
    return { errorType: `Http${error.status}`, status: error.status, isUnexpected: false };
  }
  if (isTimeoutError(error)) {
    return { errorType: 'TimeoutError', isUnexpected: true };
  }
  if (isLikelyNetworkError(error)) {
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    return { errorType: isOffline ? 'OfflineError' : 'NetworkError', isUnexpected: false };
  }
  return {
    errorType: error instanceof Error && error.name ? error.name : 'UnknownError',
    isUnexpected: true,
  };
}

function reportSyncFailure(
  operation: 'load-user-state' | 'save-user-state',
  error: unknown,
): void {
  const { errorType, status, isUnexpected } = classifySyncError(error);
  const context = {
    feature: 'sync',
    operation,
    ...(status !== undefined ? { status } : {}),
    error_type: errorType,
  };
  reportFallback('sync-unavailable', context);
  if (isUnexpected) {
    reportSentryException(error, context);
  }
}

let sessionDeviceId: string | null = null;

function createDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `device-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function getDeviceId(): string {
  if (!sessionDeviceId) sessionDeviceId = createDeviceId();
  return sessionDeviceId;
}

async function loadRemoteState(): Promise<RemoteState> {
  return retryAsync(async () => {
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const request = async (): Promise<RemoteState> => {
      const response = await fetchAppApi('/api/user-state', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) throw new RemoteStateError(response.status, parseRetryAfterMs(response));
      const payload = (await response.json()) as unknown;
      if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
        throw new InvalidRemoteStateError();
      }
      const candidate = payload as { data?: unknown; updatedAt?: unknown };
      if (
        typeof candidate.data !== 'object'
        || candidate.data === null
        || Array.isArray(candidate.data)
        || !(candidate.updatedAt === null || typeof candidate.updatedAt === 'string')
      ) {
        throw new InvalidRemoteStateError();
      }
      return { data: candidate.data, updatedAt: candidate.updatedAt };
    };

    try {
      return await Promise.race([
        request(),
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            controller.abort();
            const error = new Error('Saved account state request timed out.');
            error.name = 'TimeoutError';
            reject(error);
          }, REMOTE_STATE_REQUEST_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    }
  }, {
    attempts: 3,
    delayMs: getRemoteStateRetryDelayMs,
    shouldRetry: shouldRetryRemoteStateError,
  });
}

async function saveRemoteState(
  data: object,
  expectedUpdatedAt: string | null,
): Promise<SaveResult> {
  return retryAsync(async () => {
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const request = async (): Promise<SaveResult> => {
      const response = await fetchAppApi('/api/user-state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data, expectedUpdatedAt }),
        signal: controller.signal,
      });
      if (response.status === 429 || response.status >= 500) {
        throw new RemoteStateError(response.status, parseRetryAfterMs(response));
      }
      const payload = await response.json().catch(() => null) as unknown;
      const candidate = typeof payload === 'object' && payload !== null && !Array.isArray(payload)
        ? payload as { data?: unknown; updatedAt?: unknown }
        : null;
      if (response.ok && (
        !candidate
        || typeof candidate.data !== 'object'
        || candidate.data === null
        || Array.isArray(candidate.data)
        || !(candidate.updatedAt === null || typeof candidate.updatedAt === 'string')
      )) {
        throw new InvalidRemoteStateError();
      }
      return {
        saved: response.ok,
        conflict: response.status === 409,
        unauthenticated: response.status === 401 || response.status === 403,
        tooLarge: response.status === 413,
        status: response.status,
        remote: (response.ok || response.status === 409) && candidate
          ? {
            data: candidate.data ?? data,
            updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : expectedUpdatedAt,
          }
          : null,
      };
    };
    try {
      return await Promise.race([
        request(),
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            controller.abort();
            const error = new Error('Saved account state write timed out.');
            error.name = 'TimeoutError';
            reject(error);
          }, REMOTE_STATE_REQUEST_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    }
  }, {
    attempts: 3,
    delayMs: getRemoteStateRetryDelayMs,
    shouldRetry: shouldRetryRemoteStateError,
  });
}

/**
 * Online-only sync for the web app. The remote user_state row is the source of
 * truth; browser storage is deliberately not used as an anonymous or account
 * snapshot. Failed writes keep the local edit pending so the user can retry it;
 * the remote state remains authoritative after a confirmed save.
 */
export function useSupabaseSync(): void {
  const { i18n } = useTranslation();
  const ctx = useContext(AuthContext);
  const user = ctx?.user ?? null;
  const enabled = ctx?.enabled ?? false;
  const loading = ctx?.loading ?? false;
  const sessionStatus = ctx?.sessionStatus;
  const retrySession = ctx?.retrySession;
  const hasHydrated = usePrimeDexStore((state) => state._hasHydrated);
  const userId = user?.id ?? null;
  const [onlineVersion, setOnlineVersion] = useState(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previousSnapshotRef = useRef<Snapshot | null>(null);
  const previousLayoutsRef = useRef<Snapshot['tcgCustomCollectionLayouts'] | null>(null);
  const acceptedSnapshotRef = useRef<Snapshot | null>(null);
  const acceptedMetadataRef = useRef<SyncMetadata | null>(null);
  const metadataRef = useRef<SyncMetadata | null>(null);
  const remoteSnapshotRef = useRef<unknown>({});
  const remoteUpdatedAtRef = useRef<string | null>(null);
  const pushInFlightRef = useRef<Promise<void> | null>(null);
  const pushRequestedRef = useRef(false);
  const hasPendingLocalChangesRef = useRef(false);
  const applyingRemoteRef = useRef(false);
  const syncWriteVersionRef = useRef(0);
  const layoutCacheWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastAuthenticatedUserIdRef = useRef<string | null>(null);
  const pendingIdbPersistedForUserRef = useRef<string | null>(null);
  const hasInitializedRef = useRef(false);

  useEffect(() => {
    if (!hasHydrated) return;

    if (!loading) setProductTrackingIdentity(userId);
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    const initialState = getInitialSyncState();

    const applyAcceptedState = (state: Snapshot, metadata: SyncMetadata): void => {
      applyingRemoteRef.current = true;
      applySyncState(state);
      applyingRemoteRef.current = false;
      persistTCGBrowseLanguageCookie(state.tcgBrowseLanguage);
      metadataRef.current = metadata;
      acceptedSnapshotRef.current = state;
      acceptedMetadataRef.current = metadata;
      previousSnapshotRef.current = pickSyncState();
      previousLayoutsRef.current = state.tcgCustomCollectionLayouts;
    };

    const persistLocalSnapshotToIdb = (snapshot: Snapshot, hasPendingLocalChanges = true): void => {
      if (!userId) return;
      const metadata = metadataRef.current ?? normalizeSyncMetadata(undefined, snapshot);
      const payload = buildSyncPayload(remoteSnapshotRef.current ?? {}, snapshot, metadata);
      void writeCachedRemoteState(userId, {
        data: payload,
        updatedAt: remoteUpdatedAtRef.current,
        hasPendingLocalChanges,
      });
    };

    const persistLayoutCache = (state: Snapshot, metadata: SyncMetadata): void => {
      const cache = {
        version: 1 as const,
        layouts: state.tcgCustomCollectionLayouts.map((layout) => ({
          ...layout,
          cardOrder: layout.cardOrder.map((card) => ({ ...card })),
        })),
        clock: metadata.clock,
        entries: { ...(metadata.collections.tcgCustomCollectionLayouts ?? {}) },
      };
      layoutCacheWriteQueueRef.current = layoutCacheWriteQueueRef.current
        .then(async () => {
          if (!userId) return;
          await writeTCGCustomCollectionLayoutCache(userId, cache);
        })
        .catch(() => undefined);
    };

    const resetSession = (status: 'checking' | 'unauthenticated' | 'unavailable'): void => {
      if (status === 'unauthenticated' && lastAuthenticatedUserIdRef.current) {
        const previousUserId = lastAuthenticatedUserIdRef.current;
        lastAuthenticatedUserIdRef.current = null;
        if (pendingIdbPersistedForUserRef.current === previousUserId) {
          pendingIdbPersistedForUserRef.current = null;
        } else if (hasPendingLocalChangesRef.current) {
          const current = pickSyncState();
          const metadata = metadataRef.current ?? normalizeSyncMetadata(undefined, current);
          const payload = buildSyncPayload(remoteSnapshotRef.current ?? {}, current, metadata);
          void writeCachedRemoteState(previousUserId, {
            data: payload,
            updatedAt: remoteUpdatedAtRef.current,
            hasPendingLocalChanges: true,
          });
        } else {
          void deleteCachedRemoteState(previousUserId);
        }
      }
      resetSyncWriteStatus();
      rejectPendingSyncChanges(status === 'unauthenticated' ? 'session' : 'unavailable');
      rejectPendingTCGInvestmentSaves(status === 'unavailable' ? 'unavailable' : 'session-changed');
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = null;
      const resetState = preserveLocalPreferences(initialState, pickSyncState());
      applyingRemoteRef.current = true;
      applySyncState(resetState);
      applyingRemoteRef.current = false;
      previousSnapshotRef.current = pickSyncState();
      previousLayoutsRef.current = resetState.tcgCustomCollectionLayouts;
      acceptedSnapshotRef.current = resetState;
      acceptedMetadataRef.current = normalizeSyncMetadata(undefined, resetState);
      metadataRef.current = acceptedMetadataRef.current;
      remoteSnapshotRef.current = resetState;
      remoteUpdatedAtRef.current = null;
      pushRequestedRef.current = false;
      hasPendingLocalChangesRef.current = false;
      setSyncAccessStatus(status);
      if (status === 'unavailable') {
        reportFallback('sync-unavailable', { feature: 'sync', operation: 'session-reset' });
      }
    };

    const rollbackPendingChange = (
      status: 'unauthenticated' | 'unavailable',
      preserveCollectionPage = false,
      failureMessage?: string,
      reason: TCGInvestmentSaveFailure = status === 'unauthenticated' ? 'session-changed' : 'unavailable',
    ): void => {
      rejectPendingSyncChanges(reason === 'too-large'
        ? 'too-large'
        : reason === 'conflict'
          ? 'conflict'
          : status === 'unauthenticated'
            ? 'session'
            : 'unavailable');
      rejectPendingTCGInvestmentSaves(reason);
      const writeStatus = getSyncWriteStatus().state;
      if (writeStatus === 'queued' || writeStatus === 'saving') {
        reportSyncWriteError(reason === 'too-large'
          ? 'too-large'
          : reason === 'conflict'
            ? 'conflict'
            : status === 'unauthenticated'
              ? 'session'
              : 'unavailable');
      }
      if (status === 'unavailable' && preserveCollectionPage) {
        const current = pickSyncState();
        previousSnapshotRef.current = current;
        hasPendingLocalChangesRef.current = true;
        persistLocalSnapshotToIdb(current);
        reportFallback('sync-unavailable', { feature: 'sync', operation: 'write-deferred' });
        if (reason === 'too-large' || reason === 'conflict' || reason === 'invalid' || window.navigator.onLine) {
          toast.error(failureMessage ?? i18n.t('auth.sync_unavailable', {
            defaultValue: 'Your saved data is temporarily unavailable. Please try again in a moment.',
          }));
          setSyncAccessStatus('ready');
        } else {
          setSyncAccessStatus('unavailable');
        }
        return;
      }
      const acceptedState = acceptedSnapshotRef.current ?? initialState;
      const acceptedMetadata = acceptedMetadataRef.current
        ?? normalizeSyncMetadata(undefined, acceptedState);
      applyAcceptedState(acceptedState, acceptedMetadata);
      setSyncAccessStatus(status);
    };

    if (loading) {
      if (!hasInitializedRef.current) {
        resetSession('checking');
      }
      return () => {
        cancelled = true;
      };
    }

    if (!enabled) {
      hasInitializedRef.current = false;
      resetSession('unauthenticated');
      return () => {
        cancelled = true;
      };
    }

    if (!userId) {
      if (sessionStatus === 'unavailable' && hasInitializedRef.current && lastAuthenticatedUserIdRef.current) {
        setSyncAccessStatus('unavailable');
        return () => {
          cancelled = true;
        };
      }
      hasInitializedRef.current = false;
      resetSession(sessionStatus === 'unavailable' ? 'unavailable' : 'unauthenticated');
      return () => {
        cancelled = true;
      };
    }

    const isSameAuthenticatedUser = lastAuthenticatedUserIdRef.current === userId && hasInitializedRef.current;
    if (!isSameAuthenticatedUser) {
      hasInitializedRef.current = false;
      lastAuthenticatedUserIdRef.current = userId;
      resetSession('checking');
    }
    const deviceId = getDeviceId();
    const push = async (): Promise<void> => {
      if (cancelled) return;

      const writeVersion = syncWriteVersionRef.current;
      reportSyncWriteSaving(writeVersion);

      for (let attempt = 0; attempt < 3 && !cancelled; attempt += 1) {
        const local = pickSyncState();
        const localMetadata = metadataRef.current ?? normalizeSyncMetadata(undefined, local);
        const remoteSnapshot = remoteSnapshotRef.current ?? {};
        const reconciled = reconcileSyncState(
          local,
          remoteSnapshot as Partial<Snapshot>,
          localMetadata,
          extractSyncMetadata(remoteSnapshot),
          { deviceId },
        );
        const payload = buildSyncPayload(remoteSnapshot, reconciled.state, reconciled.metadata);
        let result: SaveResult;
        try {
          result = await saveRemoteState(payload, remoteUpdatedAtRef.current);
        } catch (error) {
          reportSyncFailure('save-user-state', error);
          if (!cancelled) rollbackPendingChange('unavailable', true, undefined, error instanceof InvalidRemoteStateError ? 'invalid' : 'unavailable');
          return;
        }
        if (cancelled) return;

        if (result.saved) {
          const savedRemote = result.remote ?? {
            data: payload,
            updatedAt: remoteUpdatedAtRef.current,
          };
          const accepted = reconcileRemoteState(savedRemote.data as Partial<Snapshot>, extractSyncMetadata(savedRemote.data), deviceId);
          const confirmed = accepted.state;
          try {
            const previousAccepted = acceptedSnapshotRef.current;
            const removed = getPersistedTcgAddition(confirmed.tcgCollectionCards, previousAccepted?.tcgCollectionCards ?? []);
            if (removed && getPersistedTcgAddition(local.tcgCollectionCards, previousAccepted?.tcgCollectionCards ?? [])) {
              capturePostHogEvent('tcg_card_ownership_toggled', { ...removed, state: 'removed', persistence: 'postgres', authenticated: true });
              void trackReturnAfterActivation('owned_remove');
            }
            for (const state of ['added', 'removed'] as const) {
              const before = new Set(previousAccepted?.tcgWishlistCards ?? []);
              const after = new Set(confirmed.tcgWishlistCards);
              const requested = new Set(local.tcgWishlistCards);
              const changed = state === 'added'
                ? [...after].some((id) => !before.has(id) && requested.has(id))
                : [...before].some((id) => !after.has(id) && !requested.has(id));
              if (changed) capturePostHogEvent('tcg_wishlist_toggled', { state, persistence: 'postgres', authenticated: true });
            }
            const addition = getPersistedTcgAddition(acceptedSnapshotRef.current?.tcgCollectionCards ?? [], confirmed.tcgCollectionCards, local.tcgCollectionCards);
            if (addition) {
              capturePostHogEvent('tcg_card_ownership_toggled', { ...addition, state: 'added', persistence: 'postgres', authenticated: true });
              const firstValue = previousAccepted && getFirstPersistedTcgValue(previousAccepted, confirmed.tcgCollectionCards, local.tcgCollectionCards);
              if (firstValue) void trackTcgPersistedValue(firstValue, userId);
              trackReturnAfterActivation('owned_add');
            }
          } catch {
            // Optional telemetry must never interrupt applying the accepted save.
          }
          remoteSnapshotRef.current = savedRemote.data;
          remoteUpdatedAtRef.current = savedRemote.updatedAt;
          void writeCachedRemoteState(userId, savedRemote);
          // Keep a newer in-memory edit made while the request was in flight;
          // it will be sent by the next scheduled push.
          const current = pickSyncState();
          confirmPendingSyncChanges(confirmed);
          if (areSyncSnapshotsEqual(current, local)) {
            applyAcceptedState(confirmed, accepted.metadata);
            persistLayoutCache(confirmed, accepted.metadata);
            reportSyncWriteSaved(writeVersion);
            hasPendingLocalChangesRef.current = false;
            pendingIdbPersistedForUserRef.current = null;
          } else {
            acceptedSnapshotRef.current = confirmed;
            acceptedMetadataRef.current = accepted.metadata;
            hasPendingLocalChangesRef.current = true;
          }
          confirmTCGInvestmentSaves(local.tcgInvestments, confirmed.tcgInvestments);
          setSyncAccessStatus('ready');
          return;
        }

        if (result.unauthenticated) {
          reportFallback('sync-unavailable', {
            feature: 'sync',
            operation: 'save-user-state',
            status: result.status,
            error_type: 'AuthExpired',
          });
          if (hasPendingLocalChangesRef.current) {
            persistLocalSnapshotToIdb(pickSyncState(), true);
            pendingIdbPersistedForUserRef.current = userId;
          }
          retrySession?.();
          hasInitializedRef.current = false;
          rollbackPendingChange('unauthenticated');
          return;
        }

        if (!result.conflict) {
          rollbackPendingChange(
            'unavailable',
            true,
            result.tooLarge
              ? i18n.t('tcg.custom_collections.document_too_large')
              : undefined,
            result.tooLarge ? 'too-large' : 'unavailable',
          );
          return;
        }

        if (result.remote) {
          remoteSnapshotRef.current = result.remote.data;
          remoteUpdatedAtRef.current = result.remote.updatedAt;
          continue;
        }

        try {
          const remoteRow = await loadRemoteState();
          remoteSnapshotRef.current = remoteRow.data;
          remoteUpdatedAtRef.current = remoteRow.updatedAt;
          void writeCachedRemoteState(userId, remoteRow);
        } catch {
          rollbackPendingChange('unavailable', true);
          return;
        }
      }

      if (!cancelled) rollbackPendingChange('unavailable', true, undefined, 'conflict');
    };

    const startPush = (): void => {
      if (cancelled || pushInFlightRef.current) return;
      pushRequestedRef.current = false;
      const promise = push();
      pushInFlightRef.current = promise;
      const finish = (): void => {
        if (pushInFlightRef.current !== promise) return;
        pushInFlightRef.current = null;
        if (pushRequestedRef.current && !cancelled) startPush();
      };
      void promise.then(finish, finish);
    };

    const schedulePush = (): void => {
      rejectSupersededSyncChanges();
      hasPendingLocalChangesRef.current = true;
      const current = pickSyncState();
      if (current.tcgCustomCollectionLayouts !== previousLayoutsRef.current) {
        previousLayoutsRef.current = current.tcgCustomCollectionLayouts;
        persistLayoutCache(current, metadataRef.current ?? normalizeSyncMetadata(undefined, current));
      }
      persistLocalSnapshotToIdb(current, true);
      syncWriteVersionRef.current = queueSyncWrite();
      pushRequestedRef.current = true;
      if (pushInFlightRef.current) return;
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        debounceRef.current = null;
        startPush();
      }, SYNC_DEBOUNCE_MS);
    };

    const unregisterRetry = onSyncAccessRetry(() => {
      if (hasPendingLocalChangesRef.current && !cancelled) schedulePush();
      else setOnlineVersion((version) => version + 1);
    });

    const subscribeToStore = (): void => {
      if (unsubscribe) return;
      unsubscribe = usePrimeDexStore.subscribe(() => {
        const next = pickSyncState();
        const previous = previousSnapshotRef.current;
        if (applyingRemoteRef.current || !previous || areSyncSnapshotsEqual(previous, next)) {
          previousSnapshotRef.current = next;
          return;
        }

        const metadata = advanceSyncMetadata(
          metadataRef.current ?? normalizeSyncMetadata(undefined, previous),
          previous,
          next,
          deviceId,
        );
        metadataRef.current = metadata;
        previousSnapshotRef.current = next;
        schedulePush();
      });
    };

    const init = async (): Promise<void> => {
      try {
        let remoteCompleted = false;
        const cachedStatePromise = readCachedRemoteState(userId).then((cached) => {
          if (cached?.hasPendingLocalChanges) {
            pendingIdbPersistedForUserRef.current = userId;
          }
          if (cancelled || remoteCompleted || !cached) return cached;
          const cachedAccepted = reconcileRemoteState(
            cached.data as Partial<Snapshot>,
            extractSyncMetadata(cached.data),
            deviceId,
          );
          remoteSnapshotRef.current = cached.data;
          remoteUpdatedAtRef.current = cached.updatedAt;
          applyAcceptedState(cachedAccepted.state, cachedAccepted.metadata);
          setSyncAccessStatus('ready');
          return cached;
        }).catch(() => null);

        const remoteRow = await loadRemoteState();
        remoteCompleted = true;
        if (cancelled) return;
        const existingCache = await cachedStatePromise;
        if (cancelled) return;

        const remoteSnapshot = remoteRow.data;
        remoteSnapshotRef.current = remoteSnapshot;
        remoteUpdatedAtRef.current = remoteRow.updatedAt;
        const remoteAccepted = reconcileRemoteState(
          remoteSnapshot as Partial<Snapshot>,
          extractSyncMetadata(remoteSnapshot),
          deviceId,
        );
        const layoutCache = await readTCGCustomCollectionLayoutCache(userId);
        if (cancelled) return;
        let reconciled = remoteAccepted;
        if (existingCache?.hasPendingLocalChanges) {
          const cachedAccepted = reconcileRemoteState(
            existingCache.data as Partial<Snapshot>,
            extractSyncMetadata(existingCache.data),
            deviceId,
          );
          reconciled = reconcileSyncState(
            cachedAccepted.state,
            remoteAccepted.state,
            cachedAccepted.metadata,
            remoteAccepted.metadata,
            { deviceId, preferLocalLegacyValues: true },
          );
        }
        if (layoutCache) {
          const remoteCollectionIds = reconciled.state.tcgCustomCollections.map((collection) => collection.id);
          await pruneTCGCustomCollectionLayoutTombstones(userId, remoteCollectionIds);
          if (cancelled) return;
          reconciled = reconcileCachedTCGCustomCollectionLayouts(reconciled, layoutCache, deviceId);
        }
        const hasPendingSnapshotDiff = Boolean(
          existingCache?.hasPendingLocalChanges
          && !areSyncSnapshotsValueEqual(reconciled.state, remoteAccepted.state),
        );
        const hasPendingLayoutDiff = JSON.stringify(reconciled.state.tcgCustomCollectionLayouts)
          !== JSON.stringify(remoteAccepted.state.tcgCustomCollectionLayouts);
        const hasPendingChanges = hasPendingSnapshotDiff || hasPendingLayoutDiff;

        if (hasPendingSnapshotDiff) {
          const pendingPayload = buildSyncPayload(remoteSnapshot, reconciled.state, reconciled.metadata);
          void writeCachedRemoteState(userId, {
            data: pendingPayload,
            updatedAt: remoteRow.updatedAt,
            hasPendingLocalChanges: true,
          });
        } else {
          pendingIdbPersistedForUserRef.current = null;
          void writeCachedRemoteState(userId, remoteRow);
        }

        applyAcceptedState(reconciled.state, reconciled.metadata);
        persistLayoutCache(reconciled.state, reconciled.metadata);
        hasPendingLocalChangesRef.current = hasPendingChanges;
        hasInitializedRef.current = true;
        setSyncAccessStatus('ready');

        subscribeToStore();

        if (hasPendingLocalChangesRef.current) schedulePush();

        // Remove preferences from the retired generation-theme feature without
        // touching any collection or account data. A conflict simply defers the
        // cleanup to the next normal sync write.
        if (hasRemovedSyncKeys(remoteSnapshot)) {
          const cleanupPayload = buildSyncPayload(remoteSnapshot, reconciled.state, reconciled.metadata);
          void saveRemoteState(cleanupPayload, remoteRow.updatedAt).then((result) => {
            if (!result.saved || !result.remote || cancelled) return;
            remoteSnapshotRef.current = result.remote.data;
            remoteUpdatedAtRef.current = result.remote.updatedAt;
          }).catch(() => {
            // The authenticated session remains usable; cleanup is best effort.
          });
        }
      } catch (error) {
        if (cancelled) return;
        if (error instanceof RemoteStateError && (error.status === 401 || error.status === 403)) {
          reportFallback('sync-unavailable', {
            feature: 'sync',
            operation: 'load-user-state',
            status: error.status,
            error_type: 'AuthExpired',
          });
          retrySession?.();
          hasInitializedRef.current = false;
          resetSession('unauthenticated');
          return;
        }
        reportSyncFailure('load-user-state', error);
        if (hasInitializedRef.current) {
          setSyncAccessStatus('unavailable');
        } else {
          resetSession('unavailable');
        }
        toast.error(i18n.t('auth.sync_unavailable', {
          defaultValue: 'Your saved data is temporarily unavailable. Please try again in a moment.',
        }));
        return;
      }
    };

    if (isSameAuthenticatedUser) {
      subscribeToStore();
      if (hasPendingLocalChangesRef.current) {
        setSyncAccessStatus('ready');
        schedulePush();
      } else if (getSyncAccessStatus() === 'unavailable') {
        void init();
      }
    } else {
      void init();
    }

    const onOnline = (): void => {
      if (hasPendingLocalChangesRef.current || getSyncAccessStatus() === 'unavailable') {
        setOnlineVersion((version) => version + 1);
      }
    };
    const onOffline = (): void => {
      cancelled = true;
      reportFallback('sync-unavailable', {
        feature: 'sync',
        operation: 'offline',
        error_type: 'OfflineError',
      });
      if (hasPendingTCGInvestmentSaves()) {
        rollbackPendingChange('unavailable');
        return;
      }
      rejectPendingSyncChanges('unavailable');
      const current = pickSyncState();
      if (!areSyncSnapshotsEqual(current, acceptedSnapshotRef.current ?? initialState)) {
        hasPendingLocalChangesRef.current = true;
      }
      if (hasPendingLocalChangesRef.current) {
        persistLocalSnapshotToIdb(current);
      }
      setSyncAccessStatus('unavailable');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      cancelled = true;
      rejectPendingTCGInvestmentSaves('session-changed');
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      pushInFlightRef.current = null;
      pushRequestedRef.current = false;
      unregisterRetry();
      unsubscribe?.();
    };
  }, [enabled, hasHydrated, i18n, loading, onlineVersion, retrySession, sessionStatus, userId]);
}

// Kept as a source-compatible alias for existing deep imports.
