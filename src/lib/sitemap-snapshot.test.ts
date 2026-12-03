import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { renderSitemapIndex } from './sitemap';
import { createSitemapSnapshotStore, createSitemapXmlResolver } from './sitemap-snapshot';

const validIndex = (child: string) => renderSitemapIndex([`https://lunidex.app/sitemaps/${child}.xml`]);

describe('sitemap snapshots', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'lunidex-sitemap-snapshot-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('keeps a complete compressed snapshot available to a new store instance', async () => {
    const body = validIndex('static');
    const writer = createSitemapSnapshotStore(directory);
    await writer.write('index', body);

    const reopened = createSitemapSnapshotStore(directory);
    const snapshot = await reopened.read('index');

    expect(snapshot?.xml).toBe(body);
    expect(snapshot?.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('refuses incomplete XML without replacing the previous valid snapshot', async () => {
    const store = createSitemapSnapshotStore(directory);
    const previous = validIndex('static');
    await store.write('index', previous);

    await expect(store.write('index', '<?xml version="1.0"?><sitemapindex>')).rejects.toThrow();

    await expect(store.read('index')).resolves.toMatchObject({ xml: previous });
  });

  it('treats a corrupted compressed snapshot as missing', async () => {
    const store = createSitemapSnapshotStore(directory);
    await store.write('index', validIndex('static'));
    const [file] = await readdir(directory);
    await writeFile(join(directory, file), 'not a gzip snapshot');

    await expect(store.read('index')).resolves.toBeNull();
  });

  it('serves the last valid snapshot during an outage and cools down sibling routes', async () => {
    let now = Date.now();
    let attempts = 0;
    const store = createSitemapSnapshotStore(directory, () => now);
    await store.write('tcg-cards', validIndex('tcg-cards'));
    const resolver = createSitemapXmlResolver(store, {
      now: () => now,
      failureCooldownMs: 60_000,
      maxSnapshotAgeMs: 30 * 24 * 60 * 60 * 1000,
    });
    const unavailable = async () => {
      attempts += 1;
      throw new Error('TCGdex unavailable');
    };

    await expect(resolver.resolve('tcg-cards', 'tcg-card-list', unavailable)).resolves.toMatchObject({
      kind: 'stale',
      xml: validIndex('tcg-cards'),
    });
    await expect(resolver.resolve('tcg-cards-2', 'tcg-card-list', unavailable)).rejects.toThrow(/temporarily unavailable/i);
    expect(attempts).toBe(1);

    now += 60_001;
    await expect(resolver.resolve('tcg-cards', 'tcg-card-list', unavailable)).resolves.toMatchObject({ kind: 'stale' });
    expect(attempts).toBe(2);
  });

  it('returns an unavailable error when no valid snapshot exists', async () => {
    const resolver = createSitemapXmlResolver(createSitemapSnapshotStore(directory));

    await expect(resolver.resolve('index', 'neon-sealed-products', async () => {
      throw new Error('Neon unavailable');
    })).rejects.toThrow(/temporarily unavailable/i);
  });

  it('does not serve a snapshot after its stale retention window', async () => {
    let now = Date.now();
    const store = createSitemapSnapshotStore(directory, () => now);
    await store.write('index', validIndex('static'));
    const resolver = createSitemapXmlResolver(store, {
      now: () => now,
      maxSnapshotAgeMs: 1_000,
    });
    now += 1_001;

    await expect(resolver.resolve('index', 'neon-sealed-products', async () => {
      throw new Error('Neon unavailable');
    })).rejects.toThrow(/temporarily unavailable/i);
  });

  it('does not resurrect an old fragment after Neon confirms the catalogue is empty', async () => {
    const store = createSitemapSnapshotStore(directory);
    await store.write('sealed-products', validIndex('sealed-products'));
    const resolver = createSitemapXmlResolver(store);

    await expect(resolver.resolve('sealed-products', 'neon-sealed-products', async () => null)).resolves.toEqual({ kind: 'empty' });
    await expect(store.read('sealed-products')).resolves.toBeNull();
  });

  it('keeps confirmed-empty semantics when snapshot cleanup fails', async () => {
    const resolver = createSitemapXmlResolver({
      async delete() { throw new Error('cache volume is read-only'); },
      async read() { return { generatedAt: new Date().toISOString(), xml: validIndex('sealed-products') }; },
      async write(_id, xml) { return { generatedAt: new Date().toISOString(), xml }; },
    });

    await expect(resolver.resolve('sealed-products', 'neon-sealed-products', async () => null))
      .resolves.toEqual({ kind: 'empty' });
  });

  it('writes complete concurrent updates atomically', async () => {
    const store = createSitemapSnapshotStore(directory);
    const bodies = [validIndex('static'), validIndex('pokemon')];

    await Promise.all(bodies.map((body) => store.write('index', body)));

    const snapshot = await store.read('index');
    expect(bodies).toContain(snapshot?.xml);
  });
});
