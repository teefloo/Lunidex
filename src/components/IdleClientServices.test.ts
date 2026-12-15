// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const loads = vi.hoisted(() => ({
  accountSync: vi.fn(),
  posthog: vi.fn(),
  sentry: vi.fn(),
  failBridge: false,
  bridgeError: null as Error | null,
  scheduleSpy: vi.fn(),
  deferIdle: false,
  reportSentryException: vi.fn(),
  reportFallback: vi.fn(),
  attemptStaleAssetRecovery: vi.fn<(...args: unknown[]) => Promise<boolean>>().mockResolvedValue(true),
}));
vi.mock('@/lib/idle-scheduler', () => ({
  scheduleIdleTask: (task: () => void, _scheduler?: unknown, options?: { minDelayMs?: number }) => {
    loads.scheduleSpy(options);
    if (!loads.deferIdle) task();
    return () => {};
  },
}));
vi.mock('@/lib/sentry-observability', () => ({
  reportSentryException: loads.reportSentryException,
  reportFallback: loads.reportFallback,
}));
vi.mock('@/lib/pwa-recovery', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/pwa-recovery')>();
  return {
    ...actual,
    attemptStaleAssetRecovery: loads.attemptStaleAssetRecovery,
  };
});
vi.mock('@/components/pwa/RegisterPWA', () => ({ RegisterPWA: () => createElement('span', null, 'pwa') }));
vi.mock('@/components/analytics/PostHogConsentBridge', () => { loads.posthog(); return { PostHogConsentBridge: () => null }; });
vi.mock('@/components/analytics/PostHogIdentityBridge', () => ({ PostHogIdentityBridge: () => null }));
vi.mock('@/components/analytics/SentryConsentBridge', () => { loads.sentry(); throw new Error('Optional chunk unavailable'); });

import type { ContextType } from 'react';
import type { AuthContext } from '@/lib/auth/AuthProvider';

type AuthContextValue = NonNullable<ContextType<typeof AuthContext>>;

function makeAuth(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    enabled: true,
    loading: false,
    sessionStatus: 'resolved',
    retrySession: vi.fn(),
    session: null,
    user: null,
    signUp: vi.fn(),
    signIn: vi.fn(),
    signInWithOAuth: vi.fn(),
    linkSocialAccount: vi.fn(),
    signOut: vi.fn(),
    resetPassword: vi.fn(),
    updatePassword: vi.fn(),
    ...overrides,
  };
}

describe('optional client services', () => {
  beforeEach(() => {
    vi.resetModules();
    loads.failBridge = false;
    loads.bridgeError = null;
    loads.deferIdle = false;
    loads.attemptStaleAssetRecovery.mockReset().mockResolvedValue(true);
    loads.reportSentryException.mockReset();
    loads.reportFallback.mockReset();
    vi.doMock('@/components/AccountSyncBridge', () => {
      loads.accountSync();
      if (loads.bridgeError) {
        const err = loads.bridgeError;
        return {
          get AccountSyncBridge() {
            throw err;
          },
        };
      }
      if (loads.failBridge) throw new Error('AccountSyncBridge chunk unavailable');
      return { AccountSyncBridge: () => createElement('span', null, 'sync') };
    });
  });

  afterEach(() => {
    window.sessionStorage.clear();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  async function renderServices(
    assert: (
      container: HTMLElement,
      syncAccess: typeof import('@/store/sync-access'),
    ) => void | Promise<void>,
    auth?: AuthContextValue,
  ) {
    const [{ IdleClientServices }, { AuthContext }, syncAccess] = await Promise.all([
      import('./IdleClientServices'),
      import('@/lib/auth/AuthProvider'),
      import('@/store/sync-access'),
    ]);
    syncAccess.setSyncAccessStatus('checking');
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    const root = createRoot(container);
    const tree = auth
      ? createElement(AuthContext.Provider, { value: auth }, createElement(IdleClientServices))
      : createElement(IdleClientServices);
    try {
      await act(async () => {
        root.render(tree);
      });
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 20));
      });
      await assert(container, syncAccess);
    } finally {
      await act(async () => root.unmount());
    }
  }

  it('does not import unconfigured cloud or measurement services and resolves syncStatus to unauthenticated', async () => {
    vi.stubEnv('NEXT_PUBLIC_BETTER_AUTH_ENABLED', 'false');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', '');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_ENABLED', 'false');
    await renderServices((container, syncAccess) => {
      expect(container.textContent).toBe('pwa');
      expect(loads.accountSync).not.toHaveBeenCalled();
      expect(loads.sentry).not.toHaveBeenCalled();
      expect(loads.posthog).not.toHaveBeenCalled();
      expect(syncAccess.getSyncAccessStatus()).toBe('unauthenticated');
    });
  });

  it('keeps PWA and sync available when an optional measurement chunk fails', async () => {
    vi.stubEnv('NEXT_PUBLIC_BETTER_AUTH_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'configured-test-value');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_ENABLED', 'false');
    await renderServices(container => {
      expect(container.textContent).toBe('syncpwa');
      expect(loads.sentry).toHaveBeenCalledTimes(1);
    });
  });

  it('transitions syncAccessStatus to unavailable when AccountSyncBridge chunk fails and retries on retrySyncAccess', async () => {
    vi.stubEnv('NEXT_PUBLIC_BETTER_AUTH_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', '');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_ENABLED', 'false');
    loads.failBridge = true;

    await renderServices(async (container, syncAccess) => {
      expect(loads.accountSync).toHaveBeenCalledTimes(1);
      expect(syncAccess.getSyncAccessStatus()).toBe('unavailable');
      expect(container.textContent).toBe('pwa');

      loads.failBridge = false;
      await act(async () => {
        syncAccess.retrySyncAccess();
        await new Promise(resolve => setTimeout(resolve, 20));
      });

      expect(loads.accountSync).toHaveBeenCalledTimes(2);
      expect(container.textContent).toBe('syncpwa');
    });
  });

  it('loads AccountSyncBridge immediately for signed-in users without waiting for the 6s idle delay', async () => {
    vi.stubEnv('NEXT_PUBLIC_BETTER_AUTH_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', '');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_ENABLED', 'false');
    loads.deferIdle = true;

    await renderServices(container => {
      expect(loads.scheduleSpy).toHaveBeenCalledWith({ minDelayMs: 6_000 });
      expect(loads.accountSync).toHaveBeenCalledTimes(1);
      expect(container.textContent).toBe('sync');
    }, makeAuth({
      enabled: true,
      loading: false,
      sessionStatus: 'resolved',
      user: { id: 'user-1', email: 'u@example.test', user_metadata: {} },
    }));
  });

  it('resolves syncStatus immediately for signed-out and unavailable auth sessions without waiting on idle', async () => {
    vi.stubEnv('NEXT_PUBLIC_BETTER_AUTH_ENABLED', 'true');
    loads.deferIdle = true;

    await renderServices((_container, syncAccess) => {
      expect(syncAccess.getSyncAccessStatus()).toBe('unauthenticated');
      expect(loads.accountSync).not.toHaveBeenCalled();
    }, makeAuth({ enabled: true, loading: false, sessionStatus: 'resolved', user: null }));

    await renderServices((_container, syncAccess) => {
      expect(syncAccess.getSyncAccessStatus()).toBe('unavailable');
      expect(loads.accountSync).not.toHaveBeenCalled();
    }, makeAuth({ enabled: true, loading: false, sessionStatus: 'unavailable', user: null }));
  });

  it('triggers stale asset recovery and reports to Sentry when AccountSyncBridge fails with ChunkLoadError', async () => {
    vi.stubEnv('NEXT_PUBLIC_BETTER_AUTH_ENABLED', 'true');
    const chunkError = new Error('Loading chunk 123 failed.');
    chunkError.name = 'ChunkLoadError';
    loads.bridgeError = chunkError;
    loads.attemptStaleAssetRecovery.mockResolvedValue(true);

    await renderServices((_container, syncAccess) => {
      expect(loads.reportSentryException).toHaveBeenCalledWith(chunkError, {
        feature: 'sync',
        operation: 'load-sync-bridge',
        error_type: 'ChunkLoadError',
      });
      expect(loads.reportFallback).toHaveBeenCalledWith('sync-unavailable', {
        feature: 'sync',
        operation: 'load-sync-bridge',
        error_type: 'ChunkLoadError',
      });
      expect(loads.attemptStaleAssetRecovery).toHaveBeenCalledWith('sync-bridge-chunk');
      expect(syncAccess.getSyncAccessStatus()).toBe('checking');
    });
  });

  it('sets syncAccessStatus to unavailable when ChunkLoadError recovery is rate-limited and forces reload on manual retry', async () => {
    vi.stubEnv('NEXT_PUBLIC_BETTER_AUTH_ENABLED', 'true');
    const chunkError = new Error('Failed to fetch dynamically imported module');
    loads.bridgeError = chunkError;
    loads.attemptStaleAssetRecovery.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    await renderServices(async (_container, syncAccess) => {
      expect(loads.attemptStaleAssetRecovery).toHaveBeenCalledWith('sync-bridge-chunk');
      expect(syncAccess.getSyncAccessStatus()).toBe('unavailable');
      expect(loads.accountSync).toHaveBeenCalledTimes(1);

      await act(async () => {
        syncAccess.retrySyncAccess();
        await new Promise(resolve => setTimeout(resolve, 20));
      });

      expect(loads.attemptStaleAssetRecovery).toHaveBeenCalledWith('sync-bridge-manual-retry', { force: true });
      expect(loads.accountSync).toHaveBeenCalledTimes(1);
    });
  });

  it('does not reload again and stabilizes on unavailable when ChunkLoadError recurs within the 60s recovery window', async () => {
    vi.stubEnv('NEXT_PUBLIC_BETTER_AUTH_ENABLED', 'true');
    const actualPwaRecovery = await vi.importActual<typeof import('@/lib/pwa-recovery')>('@/lib/pwa-recovery');
    window.sessionStorage.setItem(
      actualPwaRecovery.PWA_RECOVERY_STORAGE_KEY,
      JSON.stringify({ timestamp: Date.now() - 5_000, reason: 'sync-bridge-chunk' }),
    );

    const reloadSpy = vi.fn();
    loads.attemptStaleAssetRecovery.mockImplementation((reason, options) =>
      actualPwaRecovery.attemptStaleAssetRecovery(
        reason as string,
        { ...(options as { force?: boolean } | undefined), reload: reloadSpy },
      ),
    );

    const chunkError = new Error('Loading chunk 456 failed.');
    chunkError.name = 'ChunkLoadError';
    loads.bridgeError = chunkError;

    await renderServices(async (_container, syncAccess) => {
      expect(loads.attemptStaleAssetRecovery).toHaveBeenCalledWith('sync-bridge-chunk');
      await expect(loads.attemptStaleAssetRecovery.mock.results[0]?.value).resolves.toBe(false);
      expect(reloadSpy).not.toHaveBeenCalled();
      expect(syncAccess.getSyncAccessStatus()).toBe('unavailable');
    });
  });
});
