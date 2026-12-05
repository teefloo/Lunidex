import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeTCGCollectionKey } from '@/lib/tcg-collections';
import {
  clearPendingTCGDemoTransfer,
  getPendingTCGDemoTransfer,
  getPendingTCGDemoTransfers,
  savePendingTCGDemoTransfer,
} from './tcg-demo-transfer';

function createStorage(values: Map<string, string>): Storage {
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, value); },
  };
}

function installSessionStorage(values: Map<string, string>): void {
  vi.stubGlobal('window', { sessionStorage: createStorage(values) });
}

describe('TCG demo transfer snapshots', () => {
  let values: Map<string, string>;

  beforeEach(() => {
    values = new Map();
    installSessionStorage(values);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('keeps independent set/language snapshots through a same-tab redirect and reload', () => {
    const english = encodeTCGCollectionKey('en', 'base1')!;
    const french = encodeTCGCollectionKey('fr', 'base1')!;

    expect(savePendingTCGDemoTransfer(english, ['base1-001'])).toBe('saved');
    expect(savePendingTCGDemoTransfer(french, ['base1-002'])).toBe('saved');

    // A redirect/reload creates a new JS wrapper while preserving the browser session storage.
    installSessionStorage(values);
    expect(getPendingTCGDemoTransfer(english)?.cardIds).toEqual(['base1-001']);
    expect(getPendingTCGDemoTransfer(french)?.cardIds).toEqual(['base1-002']);
    expect(getPendingTCGDemoTransfers()).toHaveLength(2);
  });

  it('does not overwrite a newer revision when an older transfer is cleared', () => {
    const collection = encodeTCGCollectionKey('en', 'base1')!;
    savePendingTCGDemoTransfer(collection, ['base1-001']);
    const older = getPendingTCGDemoTransfer(collection)!;
    savePendingTCGDemoTransfer(collection, ['base1-002']);
    const newer = getPendingTCGDemoTransfer(collection)!;

    expect(clearPendingTCGDemoTransfer(older)).toBe(false);

    expect(getPendingTCGDemoTransfer(collection)).toEqual(newer);
    expect(clearPendingTCGDemoTransfer(newer)).toBe(true);
    expect(getPendingTCGDemoTransfer(collection)).toBeNull();
  });

  it('retains the snapshot when authentication is cancelled and no clear is requested', () => {
    const collection = encodeTCGCollectionKey('en', 'base1')!;
    savePendingTCGDemoTransfer(collection, ['base1-001']);

    // Dismissing an auth dialog is intentionally a no-op on the pending transfer.
    expect(getPendingTCGDemoTransfer(collection)?.cardIds).toEqual(['base1-001']);
  });

  it('rejects invalid collection and out-of-scope card IDs without storing them', () => {
    const collection = encodeTCGCollectionKey('en', 'base1')!;

    expect(savePendingTCGDemoTransfer('not-a-collection', ['base1-001'])).toBe('unavailable');
    expect(savePendingTCGDemoTransfer(collection, ['sv1-001'])).toBe('unavailable');
    expect(savePendingTCGDemoTransfer(collection, ['invalid'])).toBe('unavailable');
    expect(getPendingTCGDemoTransfers()).toEqual([]);
  });

  it('ignores malformed stored snapshots without throwing', () => {
    const collection = encodeTCGCollectionKey('en', 'base1')!;
    values.set('primedex-tcg-demo-transfer-v1', JSON.stringify({
      version: 1,
      snapshots: [{ collectionKey: collection, cardIds: [{}], revision: 1 }],
    }));

    expect(getPendingTCGDemoTransfers()).toEqual([]);
  });

  it('reports an empty snapshot and removes only that collection scope', () => {
    const english = encodeTCGCollectionKey('en', 'base1')!;
    const french = encodeTCGCollectionKey('fr', 'base1')!;
    savePendingTCGDemoTransfer(english, ['base1-001']);
    savePendingTCGDemoTransfer(french, ['base1-002']);

    expect(savePendingTCGDemoTransfer(english, [])).toBe('empty');
    expect(getPendingTCGDemoTransfer(english)).toBeNull();
    expect(getPendingTCGDemoTransfer(french)?.cardIds).toEqual(['base1-002']);
  });

  it('returns unavailable when session storage cannot be accessed', () => {
    vi.stubGlobal('window', undefined);

    expect(savePendingTCGDemoTransfer(encodeTCGCollectionKey('en', 'base1')!, ['base1-001'])).toBe('unavailable');
    expect(getPendingTCGDemoTransfers()).toEqual([]);
  });

  it('reports false and retains the snapshot when session storage refuses removal', () => {
    const collection = encodeTCGCollectionKey('en', 'base1')!;
    savePendingTCGDemoTransfer(collection, ['base1-001']);
    const snapshot = getPendingTCGDemoTransfer(collection)!;
    const storage = createStorage(values);
    vi.stubGlobal('window', {
      sessionStorage: {
        ...storage,
        removeItem: () => { throw new Error('Storage is read-only'); },
      } as Storage,
    });

    expect(clearPendingTCGDemoTransfer(snapshot)).toBe(false);
    expect(getPendingTCGDemoTransfer(collection)?.revision).toBe(snapshot.revision);
  });
});
