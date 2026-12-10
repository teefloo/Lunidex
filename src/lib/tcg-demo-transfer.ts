import {
  decodeTCGCollectionCardKey,
  decodeTCGCollectionKey,
  encodeTCGCollectionCardKey,
} from '@/lib/tcg-collections';

const STORAGE_KEY = 'primedex-tcg-demo-transfer-v1';
const STORAGE_VERSION = 1;

export interface TCGDemoTransferSnapshot {
  collectionKey: string;
  cardIds: string[];
  revision: number;
}

interface StoredTCGDemoTransferEnvelope {
  version: typeof STORAGE_VERSION;
  snapshots: TCGDemoTransferSnapshot[];
}

function normalizeCardIds(collectionKey: string, value: unknown): string[] | null {
  const collection = decodeTCGCollectionKey(collectionKey);
  if (!collection || !Array.isArray(value)) return null;

  const cardIds: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== 'string') return null;
    const token = encodeTCGCollectionCardKey(collection.key, entry, 'unspecified', 1);
    const ownership = token ? decodeTCGCollectionCardKey(token) : null;
    if (!ownership || !ownership.cardId.startsWith(`${collection.setId}-`)) return null;
    if (!seen.has(ownership.cardId)) {
      seen.add(ownership.cardId);
      cardIds.push(ownership.cardId);
    }
  }
  return cardIds;
}

function getSessionStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function normalizeSnapshot(value: unknown): TCGDemoTransferSnapshot | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const candidate = value as { collectionKey?: unknown; cardIds?: unknown; revision?: unknown };
  if (typeof candidate.collectionKey !== 'string'
    || !Number.isSafeInteger(candidate.revision)
    || (candidate.revision as number) < 1) return null;
  const cardIds = normalizeCardIds(candidate.collectionKey, candidate.cardIds);
  if (!cardIds || cardIds.length === 0) return null;
  return {
    collectionKey: candidate.collectionKey,
    cardIds,
    revision: candidate.revision as number,
  };
}

/** Returns null when storage cannot be read or contains an unsupported envelope. */
function readSnapshots(storage: Storage): TCGDemoTransferSnapshot[] | null {
  let serialized: string | null;
  try {
    serialized = storage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (serialized === null) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const envelope = parsed as { version?: unknown; snapshots?: unknown };
  if (envelope.version !== STORAGE_VERSION || !Array.isArray(envelope.snapshots)) return null;

  const snapshots = new Map<string, TCGDemoTransferSnapshot>();
  for (const rawSnapshot of envelope.snapshots) {
    const snapshot = normalizeSnapshot(rawSnapshot);
    if (!snapshot) continue;
    const previous = snapshots.get(snapshot.collectionKey);
    if (!previous || snapshot.revision > previous.revision) snapshots.set(snapshot.collectionKey, snapshot);
  }
  return [...snapshots.values()];
}

function writeSnapshots(storage: Storage, snapshots: TCGDemoTransferSnapshot[]): boolean {
  try {
    if (snapshots.length === 0) storage.removeItem(STORAGE_KEY);
    else {
      const envelope: StoredTCGDemoTransferEnvelope = { version: STORAGE_VERSION, snapshots };
      storage.setItem(STORAGE_KEY, JSON.stringify(envelope));
    }
    return true;
  } catch {
    return false;
  }
}

/** Save temporary demo progress for the active tab so it survives auth redirects. */
export function savePendingTCGDemoTransfer(
  collectionKey: string,
  cardIds: string[],
): 'saved' | 'empty' | 'unavailable' {
  const normalizedCardIds = normalizeCardIds(collectionKey, cardIds);
  if (!normalizedCardIds) return 'unavailable';
  const storage = getSessionStorage();
  if (!storage) return 'unavailable';
  const snapshots = readSnapshots(storage);
  if (!snapshots) return 'unavailable';

  const existing = snapshots.find((snapshot) => snapshot.collectionKey === collectionKey);
  if (normalizedCardIds.length === 0) {
    if (!existing) return 'empty';
    const next = snapshots.filter((snapshot) => snapshot.collectionKey !== collectionKey);
    return writeSnapshots(storage, next) ? 'empty' : 'unavailable';
  }

  const revision = (existing?.revision ?? 0) + 1;
  if (!Number.isSafeInteger(revision)) return 'unavailable';
  const nextSnapshot: TCGDemoTransferSnapshot = { collectionKey, cardIds: normalizedCardIds, revision };
  const next = [
    ...snapshots.filter((snapshot) => snapshot.collectionKey !== collectionKey),
    nextSnapshot,
  ];
  return writeSnapshots(storage, next) ? 'saved' : 'unavailable';
}

export function getPendingTCGDemoTransfers(): TCGDemoTransferSnapshot[] {
  const storage = getSessionStorage();
  return storage ? readSnapshots(storage) ?? [] : [];
}

export function getPendingTCGDemoTransfer(collectionKey: string): TCGDemoTransferSnapshot | null {
  const collection = decodeTCGCollectionKey(collectionKey);
  if (!collection) return null;
  return getPendingTCGDemoTransfers().find((snapshot) => snapshot.collectionKey === collection.key) ?? null;
}

/** Clear a completed transfer only if the stored snapshot has not since changed. */
export function clearPendingTCGDemoTransfer(snapshot: TCGDemoTransferSnapshot): boolean {
  const normalized = normalizeSnapshot(snapshot);
  const storage = getSessionStorage();
  if (!normalized || !storage) return false;
  const snapshots = readSnapshots(storage);
  if (!snapshots) return false;
  const current = snapshots.find((entry) => entry.collectionKey === normalized.collectionKey);
  if (!current || current.revision !== normalized.revision) return false;
  return writeSnapshots(storage, snapshots.filter((entry) => entry.collectionKey !== normalized.collectionKey));
}
