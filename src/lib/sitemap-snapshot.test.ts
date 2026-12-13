import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { renderSitemapIndex } from './sitemap';
import { createSitemapSnapshotStore, createSitemapXmlResolver } from './sitemap-snapshot';

const validIndex = (child: string) => renderSitemapIndex([`https://lunidex.app/sitemaps/${child}.xml`]);
const source = (xml: string | null, sourceFetchedAt = new Date().toISOString()) => ({ xml, sourceFetchedAt });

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

  it('serves a fresh disk hit without invoking the source generator', async () => {
    const body = validIndex('static');
    await createSitemapSnapshotStore(directory).write('index', body);
    const resolver = createSitemapXmlResolver(createSitemapSnapshotStore(directory));

    await expect(resolver.resolve('index', 'static', async () => {
      throw new Error('source should not run on a fresh snapshot hit');
    })).resolves.toMatchObject({ kind: 'hit', xml: body });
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
    await store.write('tcg-cards', validIndex('tcg-cards'), new Date(now - 7 * 60 * 60 * 1000).toISOString());
    const resolver = createSitemapXmlResolver(store, {
      now: () => now,
      failureCooldownMs: 60_000,
      maxSnapshotAgeMs: 30 * 24 * 60 * 60 * 1000,
    });
    const unavailable = async () => {
      attempts += 1;
      throw new Error('TCGdex unavailable');
    };

    await expect(resolver.resolve('tcg-cards', 'tcg-card-list', async () => {
      await unavailable();
      return source(validIndex('tcg-cards'));
    })).resolves.toMatchObject({
      kind: 'stale',
      xml: validIndex('tcg-cards'),
    });
    await expect(resolver.resolve('tcg-cards-2', 'tcg-card-list', async () => {
      await unavailable();
      return source(validIndex('tcg-cards-2'));
    })).rejects.toThrow(/temporarily unavailable/i);
    expect(attempts).toBe(1);

    now += 60_001;
    await expect(resolver.resolve('tcg-cards', 'tcg-card-list', async () => {
      await unavailable();
      return source(validIndex('tcg-cards'));
    })).resolves.toMatchObject({ kind: 'stale' });
    expect(attempts).toBe(2);
  });

  it('returns an unavailable error when no valid snapshot exists', async () => {
    const resolver = createSitemapXmlResolver(createSitemapSnapshotStore(directory));

    await expect(resolver.resolve('index', 'postgres-sealed-products', async () => {
      throw new Error('PostgreSQL unavailable');
    })).rejects.toThrow(/temporarily unavailable/i);
  });

  it('does not serve a snapshot after its stale retention window', async () => {
    let now = Date.now();
    const store = createSitemapSnapshotStore(directory, () => now);
    await store.write('index', validIndex('static'), new Date(now - 2_000).toISOString());
    const resolver = createSitemapXmlResolver(store, {
      now: () => now,
      freshnessMs: 1_000,
      maxSnapshotAgeMs: 2_000,
    });
    now += 1_001;

    await expect(resolver.resolve('index', 'postgres-sealed-products', async () => {
      throw new Error('PostgreSQL unavailable');
    })).rejects.toThrow(/temporarily unavailable/i);
  });

  it('does not resurrect an old fragment after PostgreSQL confirms the catalogue is empty', async () => {
    const store = createSitemapSnapshotStore(directory);
    await store.write('sealed-products', validIndex('sealed-products'), new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString());
    const resolver = createSitemapXmlResolver(store);

    await expect(resolver.resolve('sealed-products', 'postgres-sealed-products', async () => source(null))).resolves.toEqual({ kind: 'empty', persisted: true });
    await expect(store.read('sealed-products')).resolves.toBeNull();
    await expect(store.hasEmptyMarker('sealed-products')).resolves.toBe(true);
  });

  it('keeps confirmed-empty semantics when snapshot cleanup fails', async () => {
    const resolver = createSitemapXmlResolver({
      async delete() { throw new Error('cache volume is read-only'); },
      async hasEmptyMarker() { return false; },
      async markEmpty() { throw new Error('cache volume is read-only'); },
      async read() { return { generatedAt: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString(), xml: validIndex('sealed-products') }; },
      async write(_id, xml) { return { generatedAt: new Date().toISOString(), xml }; },
    });

    await expect(resolver.resolve('sealed-products', 'postgres-sealed-products', async () => source(null)))
      .resolves.toEqual({ kind: 'empty', persisted: false });
    await expect(resolver.resolve('sealed-products', 'postgres-sealed-products', async () => {
      throw new Error('PostgreSQL unavailable after confirmed empty');
    })).rejects.toThrow(/temporarily unavailable/i);
  });

  it('does not resurrect a fragment after failed deletion across resolver instances', async () => {
    const now = Date.now();
    const store = createSitemapSnapshotStore(directory, () => now);
    const oldXml = validIndex('sealed-products');
    await store.write('sealed-products', oldXml, new Date(now - 7 * 60 * 60 * 1000).toISOString());
    const failingStore = { ...store, async delete() { throw new Error('cache volume is read-only'); } };
    const firstResolver = createSitemapXmlResolver(failingStore, { now: () => now });

    await expect(firstResolver.resolve('sealed-products', 'postgres-sealed-products', async () => source(null, new Date(now).toISOString())))
      .resolves.toMatchObject({ kind: 'empty', persisted: false });

    const restartedResolver = createSitemapXmlResolver(store, { now: () => now });
    await expect(restartedResolver.resolve('sealed-products', 'postgres-sealed-products', async () => {
      throw new Error('PostgreSQL unavailable after restart');
    })).rejects.toThrow(/temporarily unavailable/i);
    await expect(store.hasEmptyMarker('sealed-products')).resolves.toBe(true);
    await expect(store.read('sealed-products')).resolves.toMatchObject({ xml: oldXml });
  });

  it('writes complete concurrent updates atomically', async () => {
    const store = createSitemapSnapshotStore(directory);
    const bodies = [validIndex('static'), validIndex('pokemon')];

    await Promise.all(bodies.map((body) => store.write('index', body)));

    const snapshot = await store.read('index');
    expect(bodies).toContain(snapshot?.xml);
  });

  it('coalesces concurrent generation for the same fragment', async () => {
    let attempts = 0;
    const resolver = createSitemapXmlResolver(createSitemapSnapshotStore(directory));
    const generate = async () => {
      attempts += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return source(validIndex('tcg-cards'));
    };

    const results = await Promise.all([
      resolver.resolve('tcg-cards', 'tcg-card-list', generate),
      resolver.resolve('tcg-cards', 'tcg-card-list', generate),
    ]);
    expect(results.map((result) => result.kind)).toEqual(['generated', 'generated']);
    expect(attempts).toBe(1);
  });

  it('does not stamp old Next data cache results as fresh snapshots', async () => {
    const now = Date.now();
    const resolver = createSitemapXmlResolver(createSitemapSnapshotStore(directory), { now: () => now });

    await expect(resolver.resolve('tcg-cards', 'tcg-card-list', async () => source(
      validIndex('tcg-cards'),
      new Date(now - 7 * 60 * 60 * 1000).toISOString(),
    ))).rejects.toThrow(/temporarily unavailable/i);
    await expect(createSitemapSnapshotStore(directory).read('tcg-cards')).resolves.toBeNull();
  });

  it('refuses a source cache older than 30 days even when a generator returns XML', async () => {
    const now = Date.now();
    const resolver = createSitemapXmlResolver(createSitemapSnapshotStore(directory), { now: () => now });

    await expect(resolver.resolve('tcg-cards', 'tcg-card-list', async () => source(
      validIndex('tcg-cards'),
      new Date(now - 31 * 24 * 60 * 60 * 1000).toISOString(),
    ))).rejects.toThrow(/temporarily unavailable/i);
    await expect(createSitemapSnapshotStore(directory).read('tcg-cards')).resolves.toBeNull();
  });

  it('serves a complete source response without caching when the volume is full', async () => {
    const body = validIndex('static');
    const resolver = createSitemapXmlResolver({
      async delete() {},
      async hasEmptyMarker() { return false; },
      async markEmpty() {},
      async read() { return null; },
      async write() { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); },
    });

    await expect(resolver.resolve('static', 'static', async () => source(body)))
      .resolves.toMatchObject({ kind: 'generated-uncached', xml: body });
  });
});
