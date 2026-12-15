export const PWA_RECOVERY_STORAGE_KEY = 'lunidex-pwa-recovery-v1';
export const PWA_RECOVERY_WINDOW_MS = 60_000;

interface PwaRecoveryRecord {
  timestamp: number;
  reason: string;
}

const STALE_CHUNK_ERROR_PATTERNS: readonly RegExp[] = [
  /Loading chunk .* failed/i,
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /ChunkLoadError/i,
  /Unable to preload CSS/i,
];

function extractErrorName(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const candidate = error as { name?: unknown };
  return typeof candidate.name === 'string' ? candidate.name : undefined;
}

function extractErrorMessage(error: unknown): string | undefined {
  if (typeof error === 'string') return error;
  if (!error || typeof error !== 'object') return undefined;
  const candidate = error as { message?: unknown };
  return typeof candidate.message === 'string' ? candidate.message : undefined;
}

/** Detects webpack/browser dynamic chunk and CSS preload failures caused by stale deployments. */
export function isStaleChunkError(error: unknown): boolean {
  const name = extractErrorName(error);
  if (name === 'ChunkLoadError') return true;

  const message = extractErrorMessage(error);
  if (!message) return false;

  return STALE_CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(message));
}

function readRecoveryTimestamp(): number | null {
  try {
    const raw = window.sessionStorage.getItem(PWA_RECOVERY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PwaRecoveryRecord>;
    return typeof parsed.timestamp === 'number' && Number.isFinite(parsed.timestamp)
      ? parsed.timestamp
      : null;
  } catch {
    return null;
  }
}

function writeRecoveryRecord(reason: string): void {
  try {
    const record: PwaRecoveryRecord = {
      timestamp: Date.now(),
      reason,
    };
    window.sessionStorage.setItem(PWA_RECOVERY_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota/privacy mode restrictions.
  }
}

/**
 * Attempts to recover from a stale chunk/asset error by updating any active
 * service worker registration and reloading the page, guarded by a 60s
 * sessionStorage rate limit. Never touches IndexedDB or localStorage user data.
 */
export async function attemptStaleAssetRecovery(
  reason: string,
  options?: { force?: boolean; reload?: () => void },
): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  if (options?.force !== true) {
    const previousTimestamp = readRecoveryTimestamp();
    if (previousTimestamp !== null && Date.now() - previousTimestamp < PWA_RECOVERY_WINDOW_MS) {
      return false;
    }
  }

  writeRecoveryRecord(reason);

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker) {
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) {
        await registration.update().catch(() => undefined);
        if (registration.waiting) {
          registration.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      }
    } catch {
      // Proceed with reload even if service worker inspection fails.
    }
  }

  const reload = options?.reload ?? (() => window.location.reload());
  reload();

  return true;
}

/** Clears the stale asset recovery marker once the application has settled cleanly. */
export function clearStaleAssetRecoveryMark(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(PWA_RECOVERY_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions.
  }
}
