import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import { join } from 'node:path';

const SNAPSHOT_FORMAT_VERSION = 1;
export const DEFAULT_SITEMAP_SNAPSHOT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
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
  read(id: string): Promise<SitemapSnapshot | null>;
  write(id: string, xml: string): Promise<SitemapSnapshot>;
}

export type SitemapXmlResolution =
  | { kind: 'fresh'; xml: string }
  | { kind: 'stale'; xml: string; generatedAt: string }
  | { kind: 'empty' };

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

    async read(id) {
      const file = join(directory, snapshotFilename(id));
      try {
        const compressed = await readFile(file);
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

    async write(id, xml) {
      assertSafeId(id);
      if (!isValidSitemapXml(xml)) throw new Error(`Refusing to persist an incomplete sitemap document: ${id}`);

      const generatedAt = new Date(now()).toISOString();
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
  maxSnapshotAgeMs?: number;
  now?: () => number;
}

export interface SitemapXmlResolver {
  resolve(
    id: string,
    sourceKey: string,
    generate: () => Promise<string | null>,
  ): Promise<SitemapXmlResolution>;
}

export function createSitemapXmlResolver(
  store: SitemapSnapshotStore,
  options: SitemapResolverOptions = {},
): SitemapXmlResolver {
  const cooldowns = new Map<string, { until: number; error: unknown }>();
  const now = options.now ?? Date.now;
  const failureCooldownMs = options.failureCooldownMs ?? DEFAULT_FAILURE_COOLDOWN_MS;
  const maxSnapshotAgeMs = options.maxSnapshotAgeMs ?? DEFAULT_SITEMAP_SNAPSHOT_MAX_AGE_MS;

  async function readFallback(id: string, error: unknown): Promise<SitemapXmlResolution> {
    const snapshot = await store.read(id);
    const age = snapshot ? now() - Date.parse(snapshot.generatedAt) : Number.POSITIVE_INFINITY;
    if (snapshot && age >= 0 && age <= maxSnapshotAgeMs) {
      return { kind: 'stale', xml: snapshot.xml, generatedAt: snapshot.generatedAt };
    }
    throw new SitemapTemporarilyUnavailableError(id, { cause: error });
  }

  return {
    async resolve(id, sourceKey, generate) {
      const cooldown = cooldowns.get(sourceKey);
      if (cooldown && now() < cooldown.until) return readFallback(id, cooldown.error);
      if (cooldown) cooldowns.delete(sourceKey);

      let generatedXml: string | null;
      try {
        generatedXml = await generate();
        if (generatedXml !== null && !isValidSitemapXml(generatedXml)) {
          throw new Error(`Generated sitemap ${id} failed XML integrity checks.`);
        }
      } catch (error) {
        cooldowns.set(sourceKey, { until: now() + failureCooldownMs, error });
        return readFallback(id, error);
      }

      cooldowns.delete(sourceKey);
      if (generatedXml === null) {
        // A confirmed empty catalogue is authoritative: do not fall back to
        // yesterday's fragment even if best-effort cleanup cannot run.
        try {
          await store.delete(id);
        } catch {
          // The route still returns the established empty/404 semantics.
        }
        return { kind: 'empty' };
      }
      return { kind: 'fresh', xml: generatedXml };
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
