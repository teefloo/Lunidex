'use client';

import { useCallback, useContext, useEffect, useRef, useState, type ComponentType } from 'react';

import { scheduleIdleTask } from '@/lib/idle-scheduler';
import { AuthContext } from '@/lib/auth/AuthProvider';
import { attemptStaleAssetRecovery, isStaleChunkError } from '@/lib/pwa-recovery';
import { reportFallback, reportSentryException } from '@/lib/sentry-observability';
import { onSyncAccessRetry, setSyncAccessStatus } from '@/store/sync-access';

type DeferredComponents = {
  RegisterPWA: ComponentType | null;
  SentryConsentBridge: ComponentType | null;
  PostHogConsentBridge: ComponentType | null;
  PostHogIdentityBridge: ComponentType | null;
};

function fulfilled<T>(result: PromiseSettledResult<T>): T | null {
  return result.status === 'fulfilled' ? result.value : null;
}

const OPTIONAL_SERVICES_MIN_DELAY_MS = 6_000;

/**
 * Loads service-worker, sync and measurement bridges only after the first
 * render has had a chance to settle. The bridges remain mounted for the rest
 * of the session once their chunks are available, while authenticated sessions
 * load the sync bridge immediately without waiting on the idle window.
 */
export function IdleClientServices() {
  const auth = useContext(AuthContext);
  const authRef = useRef(auth);

  const [components, setComponents] = useState<DeferredComponents | null>(null);
  const [AccountSyncBridgeComponent, setAccountSyncBridgeComponent] = useState<ComponentType | null>(null);
  const syncLoadStatusRef = useRef<'idle' | 'loading' | 'loaded' | 'failed'>('idle');
  const chunkLoadFailedRef = useRef(false);
  const activeRef = useRef(true);

  useEffect(() => {
    authRef.current = auth;
  }, [auth]);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const markSyncLoadFailed = useCallback(() => {
    syncLoadStatusRef.current = 'failed';
    const currentAuth = authRef.current;
    const definitivelySignedOut = Boolean(
      currentAuth?.enabled && !currentAuth.loading && !currentAuth.user && currentAuth.sessionStatus === 'resolved',
    );
    if (!definitivelySignedOut) {
      setSyncAccessStatus('unavailable');
    }
  }, []);

  const loadAccountSyncBridge = useCallback((allowRetry = false) => {
    if (process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED !== 'true') {
      setSyncAccessStatus('unauthenticated');
      return;
    }
    const status = syncLoadStatusRef.current;
    if (status === 'loading' || status === 'loaded') return;
    if (status === 'failed' && !allowRetry) return;

    syncLoadStatusRef.current = 'loading';
    void import('@/components/AccountSyncBridge')
      .then((mod) => {
        if (!activeRef.current) return;
        const Bridge = mod?.AccountSyncBridge ?? null;
        if (!Bridge) {
          markSyncLoadFailed();
          return;
        }
        chunkLoadFailedRef.current = false;
        syncLoadStatusRef.current = 'loaded';
        setAccountSyncBridgeComponent(() => Bridge);
      })
      .catch((error: unknown) => {
        if (!activeRef.current) return;
        const staleChunk = isStaleChunkError(error);
        chunkLoadFailedRef.current = staleChunk;
        const errorType = staleChunk
          ? 'ChunkLoadError'
          : error instanceof Error
            ? error.name
            : 'UnknownError';

        reportSentryException(error, {
          feature: 'sync',
          operation: 'load-sync-bridge',
          error_type: errorType,
        });
        reportFallback('sync-unavailable', {
          feature: 'sync',
          operation: 'load-sync-bridge',
          error_type: errorType,
        });

        if (staleChunk && (typeof navigator === 'undefined' || navigator.onLine)) {
          void attemptStaleAssetRecovery('sync-bridge-chunk').then((recovered) => {
            if (!activeRef.current || recovered) return;
            markSyncLoadFailed();
          });
          return;
        }

        markSyncLoadFailed();
      });
  }, [markSyncLoadFailed]);

  useEffect(() => onSyncAccessRetry(() => {
    if (process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED !== 'true') {
      setSyncAccessStatus('unauthenticated');
      return;
    }
    if (syncLoadStatusRef.current === 'loaded') return;
    if (chunkLoadFailedRef.current) {
      void attemptStaleAssetRecovery('sync-bridge-manual-retry', { force: true });
      return;
    }
    setSyncAccessStatus('checking');
    loadAccountSyncBridge(true);
  }), [loadAccountSyncBridge]);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED !== 'true') {
      setSyncAccessStatus('unauthenticated');
      return;
    }
    if (!auth) return;
    if (!auth.enabled) {
      setSyncAccessStatus('unauthenticated');
      return;
    }
    if (auth.user) {
      loadAccountSyncBridge();
      return;
    }
    if (!auth.loading) {
      if (auth.sessionStatus === 'unavailable') {
        setSyncAccessStatus('unavailable');
      } else if (auth.sessionStatus === 'resolved') {
        setSyncAccessStatus('unauthenticated');
      }
    }
  }, [auth, loadAccountSyncBridge]);

  useEffect(() => {
    let active = true;
    const cancel = scheduleIdleTask(() => {
      const currentAuth = authRef.current;
      if (process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED !== 'true') {
        setSyncAccessStatus('unauthenticated');
      } else if (!currentAuth || currentAuth.user) {
        loadAccountSyncBridge();
      }
      const hasPostHog = process.env.NEXT_PUBLIC_POSTHOG_ENABLED === 'true'
        && Boolean(process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN);
      void Promise.allSettled([
        import('@/components/pwa/RegisterPWA'),
        process.env.NEXT_PUBLIC_SENTRY_DSN ? import('@/components/analytics/SentryConsentBridge') : Promise.resolve(null),
        hasPostHog ? import('@/components/analytics/PostHogConsentBridge') : Promise.resolve(null),
        hasPostHog ? import('@/components/analytics/PostHogIdentityBridge') : Promise.resolve(null),
      ]).then(([pwa, sentry, posthogConsent, posthogIdentity]) => {
        if (!active) return;
        setComponents({
          RegisterPWA: fulfilled(pwa)?.RegisterPWA ?? null,
          SentryConsentBridge: fulfilled(sentry)?.SentryConsentBridge ?? null,
          PostHogConsentBridge: fulfilled(posthogConsent)?.PostHogConsentBridge ?? null,
          PostHogIdentityBridge: fulfilled(posthogIdentity)?.PostHogIdentityBridge ?? null,
        });
      }).catch(() => {
        // Optional bridges must never block or destabilize the application.
      });
    }, undefined, { minDelayMs: OPTIONAL_SERVICES_MIN_DELAY_MS });

    return () => {
      active = false;
      cancel();
    };
  }, [loadAccountSyncBridge]);

  if (!components && !AccountSyncBridgeComponent) return null;

  const {
    RegisterPWA,
    SentryConsentBridge,
    PostHogConsentBridge,
    PostHogIdentityBridge,
  } = components ?? {};

  return (
    <>
      {AccountSyncBridgeComponent && <AccountSyncBridgeComponent />}
      {RegisterPWA && <RegisterPWA />}
      {SentryConsentBridge && <SentryConsentBridge />}
      {PostHogConsentBridge && <PostHogConsentBridge />}
      {PostHogIdentityBridge && <PostHogIdentityBridge />}
    </>
  );
}
