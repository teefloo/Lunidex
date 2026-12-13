import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getSyncAccessStatus,
  hasSyncAccess,
  onSyncAccessRequired,
  onSyncAccessRetry,
  onSyncAccessStatusChange,
  requestSyncAccess,
  retrySyncAccess,
  setSyncAccessStatus,
  type SyncAccessRequest,
  type SyncAccessStatus,
} from './sync-access';

describe('sync access requests', () => {
  afterEach(() => {
    setSyncAccessStatus('checking');
  });

  it('distinguishes explicit prompts from quiet background requests', () => {
    const requests: SyncAccessRequest[] = [];
    const unsubscribe = onSyncAccessRequired((request) => requests.push(request));

    requestSyncAccess();
    requestSyncAccess({ prompt: false });

    unsubscribe();

    expect(requests).toEqual([{}, { prompt: false }]);
  });

  it('notifies subscribers across all lifecycle status transitions', () => {
    const observed: SyncAccessStatus[] = [];
    const unsubscribe = onSyncAccessStatusChange((next) => observed.push(next));

    setSyncAccessStatus('checking');
    setSyncAccessStatus('loading');
    expect(hasSyncAccess()).toBe(false);
    setSyncAccessStatus('ready');
    expect(hasSyncAccess()).toBe(true);
    setSyncAccessStatus('unavailable');
    expect(hasSyncAccess()).toBe(false);
    setSyncAccessStatus('unauthenticated');
    expect(getSyncAccessStatus()).toBe('unauthenticated');

    unsubscribe();

    expect(observed).toEqual(['loading', 'ready', 'unavailable', 'unauthenticated']);
  });

  it('invokes registered retry handlers and stops after unsubscribe', () => {
    const retry = vi.fn();
    const unsubscribe = onSyncAccessRetry(retry);

    retrySyncAccess();
    expect(retry).toHaveBeenCalledTimes(1);

    unsubscribe();
    retrySyncAccess();
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
