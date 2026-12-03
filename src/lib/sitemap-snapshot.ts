import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import { join } from 'node:path';

const SNAPSHOT_FORMAT_VERSION = 2;
export const DEFAULT_SITEMAP_SNAPSHOT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const DEFAULT_SITEMAP_FRESHNESS_MS = 6 * 60 * 60 * 1000;
const DEFAULT_FAILURE_COOLDOWN_MS = 60_000;
const SNAPSHOT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,80}$/;
const MAX_SITEMAP_BYTES = 50 * 1024 * 1024;
const MAX_SITEMAP_URLS = 50_000;

interface SnapshotRecord {
  formatVersion: number;
  id: string;
  generatedAt: string;
  sha256: string;
  xml: string;
}

export interface SitemapSnapshot {
  generatedAt: string;
  xml: string;
}

export interface SitemapSnapshotStore {
  delete(id: string): Promise<void>;
  hasEmptyMarker(id: string): Promise<boolean>;
  markEmpty(id: string): Promise<void>;
  read(id: string): Promise<SitemapSnapshot | null>;
  write(id: string, xml: string, generatedAt?: string): Promise<SitemapSnapshot>;
}

export type SitemapXmlResolution =
  | { kind: 'hit'; xml: string; generatedAt: string; freshnessRemainingMs: number }
  | { kind: 'generated'; xml: string; generatedAt: string; freshnessRemainingMs: number }
  | { kind: 'generated-uncached'; xml: string; generatedAt: string }
  | { kind: 'stale'; xml: string; generatedAt: string }
  | { kind: 'empty'; persisted: boolean };

export interface SitemapXmlSource {
  xml: string | null;
  /** Timestamp from the successful source-data cache, never from XML rendering. */
  sourceFetchedAt: string;
}

export class SitemapTemporarilyUnavailableError extends Error {
  constructor(id: string, options?: ErrorOptions) {
    super(`Sitemap ${id} is temporarily unavailable and has no recent valid snapshot.`, options);
    this.name = 'SitemapTemporarilyUnavailableError';
  }
}

function assertSafeId(id: string): void {
  if (!SNAPSHOT_ID_PATTERN.test(id)) throw new Error(`Invalid sitemap snapshot id: ${id}`);
}

function decodeXmlEntities(value: string): string {
  return value.replace(/&(?:amp|lt|gt|quot|apos);/g, (entity) => {
    switch (entity) {
      case '&amp;': return '&';
      case '&lt;': return '<';
      case '&gt;': return '>';
      case '&quot;': return '"';
      case '&apos;': return "'";
      default: return entity;
    }
  });
}

export function isValidSitemapXml(xml: string): boolean {
  if (Buffer.byteLength(xml, 'utf8') > MAX_SITEMAP_BYTES) return false;
  const document = xml.trim();
  const declaration = '<?xml version="1.0" encoding="UTF-8"?>';
  if (!document.startsWith(declaration) || document.includes('<!DOCTYPE') || document.includes('<!ENTITY')) return false;

  const rootMatch = new RegExp(`^${declaration.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*<(sitemapindex|urlset)\\b[\\s\\S]*</\\1>$`).exec(document);
  if (!rootMatch) return false;

  const locations = [...document.matchAll(/<loc>([\s\S]*?)<\/loc>/g)].map((match) => decodeXmlEntities(match[1].trim()));
  if (locations.length === 0 || locations.length > MAX_SITEMAP_URLS) return false;
  if (new Set(locations).size !== locations.length) return false;

  return locations.every((location) => {
    try {
      const url = new URL(location);
      return url.protocol === 'https:' && url.hostname === 'lunidex.app' && !url.username && !url.password;
    } catch {
      return false;
    }
  });
}

function snapshotFilename(id: string): string {
  assertSafeId(id);
  return `sitemap-${id}.json.gz`;
}

function emptyMarkerFilename(id: string): string {
  assertSafeId(id);
  return `sitemap-${id}.empty`;
}

function sha256(xml: string): string {
  return createHash('sha256').update(xml, 'utf8').digest('hex');
}

export function createSitemapSnapshotStore(
  directory: string,
  now: () => number = Date.now,
): SitemapSnapshotStore {
  return {
    async delete(id) {
      await rm(join(directory, snapshotFilename(id)), { force: true });
    },

    async hasEmptyMarker(id) {
      try {
        await readFile(join(directory, emptyMarkerFilename(id)));
        return true;
      } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return false;
        throw error;
      }
    },

    async markEmpty(id) {
      assertSafeId(id);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const marker = join(directory, emptyMarkerFilename(id));
      const temporaryFile = `${marker}.${process.pid}.${randomUUID()}.tmp`;
      const handle = await open(temporaryFile, 'wx', 0o600);
      try {
        await handle.writeFile('confirmed-empty\n');
        await handle.sync();
      } catch (error) {
        await handle.close();
        await rm(temporaryFile, { force: true });
        throw error;
      }
      await handle.close();
      try {
        await rename(temporaryFile, marker);
      } catch (error) {
        await rm(temporaryFile, { force: true });
        throw error;
      }
    },

    async read(id) {
      const file = join(directory, snapshotFilename(id));
      let compressed: Buffer;
      try {
        compressed = await readFile(file);
      } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return null;
        throw error;
      }

      try {
        const json = gunzipSync(compressed).toString('utf8');
        const value: unknown = JSON.parse(json);
        if (!value || typeof value !== 'object') return null;
        const record = value as Partial<SnapshotRecord>;
        if (
          record.formatVersion !== SNAPSHOT_FORMAT_VERSION
          || record.id !== id
          || typeof record.generatedAt !== 'string'
          || !Number.isFinite(Date.parse(record.generatedAt))
          || typeof record.sha256 !== 'string'
          || typeof record.xml !== 'string'
          || record.sha256 !== sha256(record.xml)
          || !isValidSitemapXml(record.xml)
        ) return null;

        return { generatedAt: record.generatedAt, xml: record.xml };
      } catch {
        return null;
      }
    },

    async write(id, xml, snapshotGeneratedAt) {
      assertSafeId(id);
      if (!isValidSitemapXml(xml)) throw new Error(`Refusing to persist an incomplete sitemap document: ${id}`);

      const generatedAt = snapshotGeneratedAt ?? new Date(now()).toISOString();
      if (!Number.isFinite(Date.parse(generatedAt)) || Date.parse(generatedAt) > now()) {
        throw new Error(`Refusing an invalid sitemap source timestamp: ${id}`);
      }
      const record: SnapshotRecord = {
        formatVersion: SNAPSHOT_FORMAT_VERSION,
        id,
        generatedAt,
        sha256: sha256(xml),
        xml,
      };
      const file = join(directory, snapshotFilename(id));
      const temporaryFile = `${file}.${process.pid}.${randomUUID()}.tmp`;
      await mkdir(directory, { recursive: true, mode: 0o700 });

      const handle = await open(temporaryFile, 'wx', 0o600);
      try {
        await handle.writeFile(gzipSync(Buffer.from(JSON.stringify(record), 'utf8')));
        await handle.sync();
      } catch (error) {
        await handle.close();
        await rm(temporaryFile, { force: true });
        throw error;
      }
      await handle.close();

      try {
        await rename(temporaryFile, file);
      } catch (error) {
        await rm(temporaryFile, { force: true });
        throw error;
      }

      // Replacing an empty tombstone only after the new XML is published is
      // fail-safe: if cleanup fails, the resolver keeps refusing the old map.
      await rm(join(directory, emptyMarkerFilename(id)), { force: true });

      return { generatedAt, xml };
    },
  };
}

let defaultStorePath: string | null = null;
let defaultStore: SitemapSnapshotStore | null = null;

export function getSitemapSnapshotStore(): SitemapSnapshotStore {
  const directory = process.env.LUNIDEX_SITEMAP_CACHE_DIR?.trim()
    || join(process.cwd(), '.next', 'cache', 'lunidex-sitemap-snapshots');
  if (defaultStore === null || defaultStorePath !== directory) {
    defaultStore = createSitemapSnapshotStore(directory);
    defaultStorePath = directory;
  }
  return defaultStore;
}

export interface SitemapResolverOptions {
  failureCooldownMs?: number;
  freshnessMs?: number;
  maxSnapshotAgeMs?: number;
  now?: () => number;
}

export interface SitemapXmlResolver {
  resolve(
    id: string,
    sourceKey: string,
    generate: () => Promise<SitemapXmlSource>,
  ): Promise<SitemapXmlResolution>;
  confirmEmpty(id: string): Promise<void>;
}

export function createSitemapXmlResolver(
  store: SitemapSnapshotStore,
  options: SitemapResolverOptions = {},
): SitemapXmlResolver {
  const cooldowns = new Map<string, { until: number; error: unknown }>();
  const now = options.now ?? Date.now;
  const failureCooldownMs = options.failureCooldownMs ?? DEFAULT_FAILURE_COOLDOWN_MS;
  const freshnessMs = options.freshnessMs ?? DEFAULT_SITEMAP_FRESHNESS_MS;
  const maxSnapshotAgeMs = options.maxSnapshotAgeMs ?? DEFAULT_SITEMAP_SNAPSHOT_MAX_AGE_MS;
  const inFlight = new Map<string, Promise<SitemapXmlResolution>>();
  const confirmedEmpty = new Set<string>();

  async function readFallback(id: string, error: unknown): Promise<SitemapXmlResolution> {
    if (confirmedEmpty.has(id)) throw new SitemapTemporarilyUnavailableError(id, { cause: error });
    let snapshot: SitemapSnapshot | null = null;
    let readError: unknown;
    try {
      // Re-read to pick up a sibling process's atomic publication, if any.
      snapshot = await store.read(id);
    } catch (cause) {
      readError = cause;
    }
    const age = snapshot ? now() - Date.parse(snapshot.generatedAt) : Number.POSITIVE_INFINITY;
    if (snapshot && age >= 0 && age <= maxSnapshotAgeMs) {
      return { kind: 'stale', xml: snapshot.xml, generatedAt: snapshot.generatedAt };
    }
    const cause = readError ? new AggregateError([error, readError], 'Sitemap source and snapshot store are unavailable.') : error;
    throw new SitemapTemporarilyUnavailableError(id, { cause });
  }

  async function resolveOnce(
    id: string,
    sourceKey: string,
    generate: () => Promise<SitemapXmlSource>,
  ): Promise<SitemapXmlResolution> {
    try {
      if (await store.hasEmptyMarker(id)) confirmedEmpty.add(id);
    } catch {
      // Without knowing whether a confirmed-empty marker exists, never serve
      // potentially resurrected XML during an outage.
      confirmedEmpty.add(id);
    }

    let snapshot: SitemapSnapshot | null = null;
    let snapshotReadError: unknown;
    if (!confirmedEmpty.has(id)) {
      try {
        snapshot = await store.read(id);
      } catch (error) {
        snapshotReadError = error;
      }
    }

    const snapshotAge = snapshot ? now() - Date.parse(snapshot.generatedAt) : Number.POSITIVE_INFINITY;
    const snapshotFresh = snapshot && snapshotAge >= 0 && snapshotAge <= freshnessMs;
    if (snapshot && snapshotFresh) {
      return {
        kind: 'hit',
        xml: snapshot.xml,
        generatedAt: snapshot.generatedAt,
        freshnessRemainingMs: Math.max(0, freshnessMs - snapshotAge),
      };
    }

    const cooldown = cooldowns.get(sourceKey);
    if (cooldown && now() < cooldown.until) return readFallback(id, cooldown.error);
    if (cooldown) cooldowns.delete(sourceKey);

    try {
      const source = await generate();
      const sourceTimestamp = Date.parse(source.sourceFetchedAt);
      const sourceAge = now() - sourceTimestamp;
      if (!Number.isFinite(sourceTimestamp) || sourceAge < 0 || sourceAge > freshnessMs) {
        throw new Error(`Sitemap ${id} source cache is outside its ${Math.floor(freshnessMs / 1000)} second freshness window.`);
      }

      if (source.xml === null) {
        cooldowns.delete(sourceKey);
        confirmedEmpty.add(id);
        let persisted = true;
        // A confirmed empty catalogue is authoritative: do not fall back to
        // yesterday's fragment even if best-effort cleanup cannot run.
        try {
          await store.markEmpty(id);
        } catch {
          persisted = false;
        }
        try {
          await store.delete(id);
        } catch {
          persisted = false;
        }
        return { kind: 'empty', persisted };
      }

      if (!isValidSitemapXml(source.xml)) throw new Error(`Generated sitemap ${id} failed XML integrity checks.`);

      cooldowns.delete(sourceKey);
      let persisted: SitemapSnapshot | null = null;
      try {
        persisted = await store.write(id, source.xml, source.sourceFetchedAt);
        confirmedEmpty.delete(id);
      } catch {
        // Keep serving a complete document from the live source even when the
        // cache volume is read-only/full, but do not let an edge cache extend
        // a response whose persistence failed.
      }

      if (!persisted) return { kind: 'generated-uncached', xml: source.xml, generatedAt: source.sourceFetchedAt };
      return {
        kind: 'generated',
        xml: persisted.xml,
        generatedAt: persisted.generatedAt,
        freshnessRemainingMs: Math.max(0, freshnessMs - sourceAge),
      };
    } catch (error) {
      cooldowns.set(sourceKey, { until: now() + failureCooldownMs, error });
      if (snapshotReadError) {
        return readFallback(id, new AggregateError([error, snapshotReadError], 'Sitemap generation and snapshot read failed.'));
      }
      return readFallback(id, error);
    }
  }

  return {
    async resolve(id, sourceKey, generate) {
      const existing = inFlight.get(id);
      if (existing) return existing;
      const pending = resolveOnce(id, sourceKey, generate);
      inFlight.set(id, pending);
      try {
        return await pending;
      } finally {
        if (inFlight.get(id) === pending) inFlight.delete(id);
      }
    },
    async confirmEmpty(id) {
      confirmedEmpty.add(id);
      try {
        await store.markEmpty(id);
      } catch {
        // The process-local tombstone still keeps later requests fail-closed.
      }
      try {
        await store.delete(id);
      } catch {
        // Do not let a failed purge revive a previously confirmed empty map.
      }
    },
  };
}

let defaultResolverStore: SitemapSnapshotStore | null = null;
let defaultResolver: SitemapXmlResolver | null = null;

export function getSitemapXmlResolver(): SitemapXmlResolver {
  const store = getSitemapSnapshotStore();
  if (defaultResolver === null || defaultResolverStore !== store) {
    defaultResolver = createSitemapXmlResolver(store);
    defaultResolverStore = store;
  }
  return defaultResolver;
}
