'use client';

import { useEffect } from 'react';
import type { Workbox } from 'workbox-window';

import {
  attemptStaleAssetRecovery,
  isStaleChunkError,
} from '@/lib/pwa-recovery';
import { reportFallback, reportSentryException } from '@/lib/sentry-observability';

declare global {
  interface Window {
    workbox?: Workbox;
  }
}

const SW_UPDATE_CHECK_THROTTLE_MS = 60_000;

/** Registers the generated service worker and recovers from stale chunk errors. */
export function RegisterPWA() {
  useEffect(() => {
    let lastUpdateCheckAt = 0;

    const checkForUpdate = () => {
      if (!('serviceWorker' in navigator)) return;
      const now = Date.now();
      if (now - lastUpdateCheckAt < SW_UPDATE_CHECK_THROTTLE_MS) return;
      lastUpdateCheckAt = now;

      void navigator.serviceWorker
        .getRegistration()
        .then((registration) => registration?.update().catch(() => undefined))
        .catch(() => undefined);
    };

    const register = () => {
      if (!('serviceWorker' in navigator) || typeof caches === 'undefined') {
        return;
      }

      const workbox = window.workbox;
      if (!workbox) {
        return;
      }

      void workbox.register().catch(() => undefined);
    };

    const handleOnline = () => {
      register();
      checkForUpdate();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkForUpdate();
      }
    };

    const reportAndRecoverChunkError = (error: unknown) => {
      reportSentryException(error, {
        feature: 'pwa',
        operation: 'chunk-load',
        error_type: 'ChunkLoadError',
      });
      reportFallback('stale-cache', {
        feature: 'pwa',
        operation: 'chunk-load',
        error_type: 'ChunkLoadError',
      });
      void attemptStaleAssetRecovery('window-chunk-error');
    };

    const handleWindowError = (event: ErrorEvent) => {
      const candidate: unknown = event.error ?? event.message;
      if (!isStaleChunkError(candidate)) return;
      reportAndRecoverChunkError(
        event.error ?? new Error(event.message || 'ChunkLoadError'),
      );
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      if (!isStaleChunkError(event.reason)) return;
      reportAndRecoverChunkError(event.reason);
    };

    const initialAttempt = window.setTimeout(register, 0);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('error', handleWindowError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);

    return () => {
      window.clearTimeout(initialAttempt);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('error', handleWindowError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, []);

  return null;
}
