// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attemptStaleAssetRecovery,
  clearStaleAssetRecoveryMark,
  isStaleChunkError,
  PWA_RECOVERY_STORAGE_KEY,
  PWA_RECOVERY_WINDOW_MS,
} from './pwa-recovery';

describe('pwa-recovery', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('isStaleChunkError', () => {
    it('detects ChunkLoadError by error name and known chunk/module/CSS messages', () => {
      const byName = new Error('Something went wrong');
      byName.name = 'ChunkLoadError';

      expect(isStaleChunkError(byName)).toBe(true);
      expect(isStaleChunkError(new Error('Loading chunk 42 failed.'))).toBe(true);
      expect(isStaleChunkError(new Error('Failed to fetch dynamically imported module: https://lunidex.app/_next/static/chunks/abc.js'))).toBe(true);
      expect(isStaleChunkError(new Error('Importing a module script failed.'))).toBe(true);
      expect(isStaleChunkError(new Error('ChunkLoadError: Loading CSS chunk 12 failed.'))).toBe(true);
      expect(isStaleChunkError(new Error('Unable to preload CSS for /_next/static/css/app.css'))).toBe(true);
      expect(isStaleChunkError('Loading chunk app/page failed')).toBe(true);
    });

    it('ignores non-chunk errors and non-error values', () => {
      expect(isStaleChunkError(new Error('Network timeout'))).toBe(false);
      expect(isStaleChunkError(new Error('AccountSyncBridge chunk unavailable'))).toBe(false);
      expect(isStaleChunkError(null)).toBe(false);
      expect(isStaleChunkError(undefined)).toBe(false);
      expect(isStaleChunkError(404)).toBe(false);
      expect(isStaleChunkError({})).toBe(false);
    });
  });

  describe('attemptStaleAssetRecovery', () => {
    it('updates the SW registration, posts SKIP_WAITING, reloads, and rate-limits within 60s', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));

      const postMessage = vi.fn();
      const update = vi.fn().mockResolvedValue(undefined);
      const getRegistration = vi.fn().mockResolvedValue({
        update,
        waiting: { postMessage },
      });
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: { getRegistration },
      });

      const localStorageClearSpy = vi.spyOn(Storage.prototype, 'clear');
      const localStorageRemoveSpy = vi.spyOn(window.localStorage, 'removeItem');
      const deleteDatabaseSpy = vi.fn();
      Object.defineProperty(window, 'indexedDB', {
        configurable: true,
        value: { deleteDatabase: deleteDatabaseSpy },
      });

      const reload = vi.fn();
      const firstResult = await attemptStaleAssetRecovery('window-chunk-error', { reload });

      expect(firstResult).toBe(true);
      expect(getRegistration).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledTimes(1);
      expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
      expect(reload).toHaveBeenCalledTimes(1);

      const storedRaw = window.sessionStorage.getItem(PWA_RECOVERY_STORAGE_KEY);
      expect(storedRaw).toBeTruthy();
      expect(JSON.parse(storedRaw!)).toEqual({
        timestamp: Date.now(),
        reason: 'window-chunk-error',
      });

      // Second attempt within 60s is blocked
      vi.advanceTimersByTime(PWA_RECOVERY_WINDOW_MS - 1_000);
      const secondResult = await attemptStaleAssetRecovery('window-chunk-error', { reload });
      expect(secondResult).toBe(false);
      expect(reload).toHaveBeenCalledTimes(1);

      // Force bypasses the 60s guard
      const forcedResult = await attemptStaleAssetRecovery('sync-bridge-manual-retry', {
        force: true,
        reload,
      });
      expect(forcedResult).toBe(true);
      expect(reload).toHaveBeenCalledTimes(2);

      // Never clears user data in localStorage or IndexedDB
      expect(localStorageClearSpy).not.toHaveBeenCalled();
      expect(localStorageRemoveSpy).not.toHaveBeenCalled();
      expect(deleteDatabaseSpy).not.toHaveBeenCalled();
    });

    it('allows recovery again after clearing the recovery mark', async () => {
      const reload = vi.fn();
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: undefined,
      });

      expect(await attemptStaleAssetRecovery('first', { reload })).toBe(true);
      expect(await attemptStaleAssetRecovery('second', { reload })).toBe(false);

      clearStaleAssetRecoveryMark();
      expect(window.sessionStorage.getItem(PWA_RECOVERY_STORAGE_KEY)).toBeNull();

      expect(await attemptStaleAssetRecovery('third', { reload })).toBe(true);
      expect(reload).toHaveBeenCalledTimes(2);
    });
  });
});
