export interface EmailVerificationUserState {
  emailVerified: boolean;
  createdAt: Date | string | null | undefined;
}

export type EmailVerificationDecision = 'allow' | 'require-verification' | 'unavailable';
export type EmailVerificationSignInDecision = EmailVerificationDecision | 'invalid-credentials';

function parseUtcCutoff(value: string | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) {
    return null;
  }

  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return null;

  const canonicalInput = value.includes('.') ? value : value.replace('Z', '.000Z');
  return parsed.toISOString() === canonicalInput ? parsed : null;
}

/**
 * Keeps imported accounts usable while requiring new password accounts to
 * verify their email. The cutoff is fixed only after the historical import is
 * complete and before the standalone auth endpoint accepts registrations.
 */
export function getEmailVerificationDecision(
  user: EmailVerificationUserState,
  cutoffValue: string | undefined,
): EmailVerificationDecision {
  if (user.emailVerified) return 'allow';

  const cutoff = parseUtcCutoff(cutoffValue);
  if (!cutoff) return 'unavailable';

  const createdAt = user.createdAt instanceof Date ? user.createdAt : new Date(user.createdAt ?? Number.NaN);
  if (!Number.isFinite(createdAt.getTime())) return 'unavailable';

  return createdAt.getTime() < cutoff.getTime() ? 'allow' : 'require-verification';
}

/**
 * Checks credentials before returning a verification-specific result so the
 * sign-in endpoint does not reveal whether an unverified email is registered.
 */
export async function getEmailVerificationSignInDecision(
  user: EmailVerificationUserState,
  cutoffValue: string | undefined,
  suppliedPassword: unknown,
  verifyPassword: (password: string) => Promise<boolean>,
): Promise<EmailVerificationSignInDecision> {
  const decision = getEmailVerificationDecision(user, cutoffValue);
  if (decision === 'allow') return decision;

  // Let Better Auth validate malformed or out-of-range password inputs itself.
  if (typeof suppliedPassword !== 'string' || suppliedPassword.length === 0 || suppliedPassword.length > 128) {
    return 'allow';
  }

  const credentialsValid = await verifyPassword(suppliedPassword);
  return credentialsValid ? decision : 'invalid-credentials';
}
