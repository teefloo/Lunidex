import { isIP } from 'node:net';
import type { NextRequest } from 'next/server';

const WINDOW_MS = 60_000;
const MAX_ENTRIES = 10_000;
const MAX_KEY_LENGTH = 256;
const PRUNE_INTERVAL_MS = 30_000;

interface Entry { count: number; resetAt: number; }
const store = new Map<string, Entry>();
let lastPruneAt = 0;

/**
 * Keep attacker-controlled fingerprints from retaining arbitrarily large
 * strings in the process-local map. The short FNV-1a digest is only used for
 * oversized keys; normal application keys (for example UUIDs) stay readable.
 */
function compactKey(key: string): string {
  if (key.length <= MAX_KEY_LENGTH) return key;

  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `hash:${(hash >>> 0).toString(16)}:${key.length}`;
}

function evict(now: number): void {
  if (store.size < MAX_ENTRIES && now - lastPruneAt < PRUNE_INTERVAL_MS) return;
  lastPruneAt = now;
  for (const [key, entry] of store) {
    if (now >= entry.resetAt) store.delete(key);
  }
}

/**
 * Returns true if the request is within the allowed rate.
 * Note: per-process only — not shared across instances.
 * For multi-instance limiting once migration 0016 is applied, use
 * `consumePostgresRateLimit` from `@/lib/rate-limit-store`.
 */
export function rateLimit(key: string, maxRequests: number): boolean {
  if (!Number.isFinite(maxRequests) || maxRequests < 1) return false;

  const limit = Math.floor(maxRequests);
  const now = Date.now();
  evict(now);
  const boundedKey = compactKey(key);
  const entry = store.get(boundedKey);
  if (!entry || now >= entry.resetAt) {
    // A process-local limiter cannot provide distributed guarantees, but it
    // should still have a hard memory bound when a caller rotates fingerprints.
    if (!entry && store.size >= MAX_ENTRIES) {
      // Map iteration order gives us an O(1) oldest-insertion eviction. The
      // regular `evict` pass above already removes expired entries first.
      const oldestKey = store.keys().next().value as string | undefined;
      if (oldestKey) store.delete(oldestKey);
    }
    store.set(boundedKey, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count++;
  return true;
}

export function getRateLimitEntryCount(): number {
  return store.size;
}

function isInternalIpv4(ip: string): boolean {
  const octets = ip.split('.').map(Number);
  if (octets.length !== 4) return false;
  const [first, second] = octets;
  return (
    first === 127 ||
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

function isInternalProxyIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isInternalIpv4(ip);
  if (family !== 6) return false;

  const lower = ip.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const mappedIpv4 = lower.slice(7);
    if (isIP(mappedIpv4) === 4) return isInternalIpv4(mappedIpv4);
  }

  return lower === '::1' || /^(0{1,4}:){7}0{0,3}1$/.test(lower);
}

/**
 * The trusted edge proxy must overwrite or append its observed client address
 * at the right side of `x-forwarded-for`. The left side and `x-real-ip` can be
 * supplied by callers, so they must not be used as an identity for rate limits.
 * Walks from the right, skipping internal/loopback proxy hops when a public
 * client IP precedes them, and rejects forged non-IP values.
 */
export function trustedClientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const addresses = forwarded?.split(',').map((address) => address.trim()).filter(Boolean) ?? [];
  if (addresses.length === 0) return 'unknown';

  for (let index = addresses.length - 1; index >= 0; index -= 1) {
    const candidate = addresses[index];
    if (isIP(candidate) === 0) return 'unknown';
    if (!isInternalProxyIp(candidate)) return candidate;
  }

  return addresses.at(-1) ?? 'unknown';
}

export function ipKey(request: NextRequest): string {
  return compactKey(trustedClientIp(request));
}
