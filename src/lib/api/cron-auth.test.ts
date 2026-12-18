import { describe, expect, it } from 'vitest';
import { verifyCronBearerToken } from './cron-auth';

describe('verifyCronBearerToken', () => {
  it('accepts an exact Bearer token match', () => {
    expect(verifyCronBearerToken('Bearer my-cron-secret', 'my-cron-secret')).toBe(true);
  });

  it('rejects missing header or missing secret', () => {
    expect(verifyCronBearerToken(null, 'my-cron-secret')).toBe(false);
    expect(verifyCronBearerToken('', 'my-cron-secret')).toBe(false);
    expect(verifyCronBearerToken('Bearer my-cron-secret', undefined)).toBe(false);
    expect(verifyCronBearerToken('Bearer my-cron-secret', '')).toBe(false);
  });

  it('rejects wrong scheme, prefix, suffix, or different length tokens', () => {
    expect(verifyCronBearerToken('Basic my-cron-secret', 'my-cron-secret')).toBe(false);
    expect(verifyCronBearerToken('bearer my-cron-secret', 'my-cron-secret')).toBe(false);
    expect(verifyCronBearerToken('Bearer my-cron-secre', 'my-cron-secret')).toBe(false);
    expect(verifyCronBearerToken('Bearer my-cron-secret-extra', 'my-cron-secret')).toBe(false);
    expect(verifyCronBearerToken('Bearer wrong-secret', 'my-cron-secret')).toBe(false);
  });
});
