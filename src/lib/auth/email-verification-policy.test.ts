import { describe, expect, it } from 'vitest';
import {
  getEmailVerificationDecision,
  getEmailVerificationSignInDecision,
} from './email-verification-policy';

const cutoff = '2026-12-13T14:30:00.000Z';

describe('Better Auth email verification policy', () => {
  it('allows an unverified historical account created before the cutover', () => {
    expect(getEmailVerificationDecision({
      emailVerified: false,
      createdAt: '2020-05-01T10:00:00.000Z',
    }, cutoff)).toBe('allow');
  });

  it('requires verification for an unverified account created at or after the cutover', () => {
    expect(getEmailVerificationDecision({
      emailVerified: false,
      createdAt: new Date(cutoff),
    }, cutoff)).toBe('require-verification');
  });

  it('allows a verified account regardless of its creation time', () => {
    expect(getEmailVerificationDecision({
      emailVerified: true,
      createdAt: '2026-12-13T14:31:00.000Z',
    }, cutoff)).toBe('allow');
  });

  it('fails closed for unverified accounts when the cutoff is missing or invalid', () => {
    const user = { emailVerified: false, createdAt: '2020-05-01T10:00:00.000Z' };

    expect(getEmailVerificationDecision(user, undefined)).toBe('unavailable');
    expect(getEmailVerificationDecision(user, '2026-02-30T00:00:00.000Z')).toBe('unavailable');
    expect(getEmailVerificationDecision({ ...user, createdAt: null }, cutoff)).toBe('unavailable');
  });

  it('only reveals the verification requirement after the password is valid', async () => {
    const user = { emailVerified: false, createdAt: '2026-12-13T14:31:00.000Z' };

    await expect(getEmailVerificationSignInDecision(user, cutoff, 'wrong-password', async () => false))
      .resolves.toBe('invalid-credentials');
    await expect(getEmailVerificationSignInDecision(user, cutoff, 'correct-password', async () => true))
      .resolves.toBe('require-verification');
  });

  it('fails closed for an unverified historical account when cutoff is missing, after password validation', async () => {
    const user = { emailVerified: false, createdAt: '2020-05-01T10:00:00.000Z' };

    await expect(getEmailVerificationSignInDecision(user, undefined, 'correct-password', async () => true))
      .resolves.toBe('unavailable');
  });
});
