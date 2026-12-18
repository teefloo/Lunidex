import { createHash, timingSafeEqual } from 'node:crypto';

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/**
 * Verifies a Bearer authorization header against a configured cron secret
 * using fixed-length SHA-256 digests and constant-time comparison.
 */
export function verifyCronBearerToken(
  authorization: string | null,
  secret: string | undefined,
): boolean {
  if (!authorization || !secret) return false;
  const expected = `Bearer ${secret}`;
  return timingSafeEqual(sha256(authorization), sha256(expected));
}
