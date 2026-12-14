import { describe, expect, it, vi } from 'vitest';
import { createPublicReadCache, createSingleFlight } from './public-read-cache';

describe('public in-memory read cache', () => {
  it('records a real miss then hit without invoking the loader twice', async () => {
    const onEvent = vi.fn();
    const load = vi.fn(async () => ({ products: ['public-product'] }));
    const cache = createPublicReadCache({ ttlMs: 1_000, maxEntries: 4, onEvent });

    const first = await cache.getOrLoad('catalogue-key', load);
    const second = await cache.getOrLoad('catalogue-key', load);

    expect(first).toEqual({ products: ['public-product'] });
    expect(second).toBe(first);
    expect(load).toHaveBeenCalledOnce();
    expect(onEvent.mock.calls).toEqual([['miss'], ['hit']]);
  });

  it('coalesces overlapping misses and shares only the in-flight loader', async () => {
    const onEvent = vi.fn();
    let resolveLoad: ((value: string) => void) | undefined;
    const load = vi.fn(() => new Promise<string>((resolve) => { resolveLoad = resolve; }));
    const cache = createPublicReadCache({ ttlMs: 1_000, maxEntries: 4, onEvent });

    const first = cache.getOrLoad('shared-key', load);
    const second = cache.getOrLoad('shared-key', load);
    await Promise.resolve();
    resolveLoad?.('safe public result');

    await expect(Promise.all([first, second])).resolves.toEqual(['safe public result', 'safe public result']);
    expect(load).toHaveBeenCalledOnce();
    expect(onEvent.mock.calls).toEqual([['miss'], ['coalesced']]);
    expect(cache.inFlightSize()).toBe(0);
  });

  it('expires values and keeps the configured entry bound with least-recently-used eviction', async () => {
    let currentTime = 100;
    const load = vi.fn(async (value: string) => value);
    const cache = createPublicReadCache({ ttlMs: 50, maxEntries: 2, now: () => currentTime });

    await cache.getOrLoad('a', () => load('a'));
    await cache.getOrLoad('b', () => load('b'));
    await cache.getOrLoad('a', () => load('a'));
    await cache.getOrLoad('c', () => load('c'));
    expect(cache.size()).toBe(2);

    await cache.getOrLoad('b', () => load('b-again'));
    expect(load).toHaveBeenLastCalledWith('b-again');

    currentTime = 200;
    await cache.getOrLoad('a', () => load('a-expired'));
    expect(load).toHaveBeenLastCalledWith('a-expired');
    expect(cache.size()).toBe(2);
  });

  it('does not cache failed reads', async () => {
    const cache = createPublicReadCache({ ttlMs: 1_000, maxEntries: 2 });
    const load = vi.fn()
      .mockRejectedValueOnce(new Error('temporary database failure'))
      .mockResolvedValueOnce('recovered');

    await expect(cache.getOrLoad('key', load)).rejects.toThrow('temporary database failure');
    await expect(cache.getOrLoad('key', load)).resolves.toBe('recovered');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not repopulate an invalidated key from an older in-flight read', async () => {
    let resolveOld: ((value: string) => void) | undefined;
    const cache = createPublicReadCache({ ttlMs: 1_000, maxEntries: 4 });
    const oldRead = cache.getOrLoad('price-key', () => new Promise<string>((resolve) => { resolveOld = resolve; }));
    await Promise.resolve();
    expect(cache.delete('price-key')).toBe(true);

    const newRead = cache.getOrLoad('price-key', async () => 'fresh after capture');
    resolveOld?.('stale before capture');

    await expect(oldRead).resolves.toBe('stale before capture');
    await expect(newRead).resolves.toBe('fresh after capture');
    await expect(cache.getOrLoad('price-key', async () => 'should stay cached')).resolves.toBe('fresh after capture');
  });

  it('keeps in-flight tracking bounded while starting distinct overflow loads without coalescing them', async () => {
    let resolveFirst: ((value: string) => void) | undefined;
    const cache = createPublicReadCache<string>({ ttlMs: 1_000, maxEntries: 4, maxInFlight: 1 });
    const first = cache.getOrLoad('one', () => new Promise<string>((resolve) => { resolveFirst = resolve; }));
    await Promise.resolve();
    const overflowLoader = vi.fn(async () => 'must-not-start');

    await expect(cache.getOrLoad('two', overflowLoader)).resolves.toBe('must-not-start');
    expect(overflowLoader).toHaveBeenCalledOnce();
    expect(cache.inFlightSize()).toBe(1);
    resolveFirst?.('completed');
    await expect(first).resolves.toBe('completed');
  });
});

describe('single-flight write deduplication', () => {
  it('shares overlapping work but never caches a completed POST result', async () => {
    const onEvent = vi.fn();
    const flight = createSingleFlight<string>({ onEvent });
    const load = vi.fn(async () => `write-${load.mock.calls.length}`);

    const concurrentFirst = flight.run('capture:public-card:fr', load);
    const concurrentSecond = flight.run('capture:public-card:fr', load);
    await expect(Promise.all([concurrentFirst, concurrentSecond])).resolves.toEqual(['write-1', 'write-1']);

    await expect(flight.run('capture:public-card:fr', load)).resolves.toBe('write-2');
    expect(load).toHaveBeenCalledTimes(2);
    expect(onEvent.mock.calls).toEqual([['miss'], ['coalesced'], ['miss']]);
    expect(flight.inFlightSize()).toBe(0);
  });

  it('keeps single-flight tracking bounded while starting distinct overflow writes', async () => {
    let resolveFirst: ((value: string) => void) | undefined;
    const flight = createSingleFlight<string>({ maxInFlight: 1 });
    const first = flight.run('one', () => new Promise<string>((resolve) => { resolveFirst = resolve; }));
    await Promise.resolve();
    const overflowOperation = vi.fn(async () => 'must-not-start');

    await expect(flight.run('two', overflowOperation)).resolves.toBe('must-not-start');
    expect(overflowOperation).toHaveBeenCalledOnce();
    expect(flight.inFlightSize()).toBe(1);
    resolveFirst?.('completed');
    await expect(first).resolves.toBe('completed');
  });
});
