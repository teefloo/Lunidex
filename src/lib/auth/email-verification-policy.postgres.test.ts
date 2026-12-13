import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PostgresSql } from '@/lib/database/postgres';

const emailCapture = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock('@/lib/resend', () => ({ sendAuthenticationEmail: emailCapture.send }));

type AuthHandler = { handler: (request: Request) => Promise<Response> };
type CapturedEmail = { to: string; subject: string; text: string; html: string };

const databaseUrl = process.env.LUNIDEX_AUTH_POLICY_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;
let auth: AuthHandler;
let syntheticSuffix: string | null = null;

describeWithPostgres('Better Auth email policy on isolated PostgreSQL 17', () => {
  let sql: PostgresSql;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error('LUNIDEX_AUTH_POLICY_DATABASE_URL is required for this opt-in integration test.');

    vi.stubEnv('DATABASE_URL', databaseUrl);
    vi.stubEnv('BETTER_AUTH_SECRET', randomBytes(32).toString('base64url'));
    vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
    vi.stubEnv('BETTER_AUTH_TRUSTED_ORIGINS', 'http://localhost:3000');
    vi.stubEnv('BETTER_AUTH_EMAIL_VERIFICATION_CUTOFF', '');
    vi.stubEnv('GOOGLE_CLIENT_ID', '');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('NODE_ENV', 'test');

    await vi.resetModules();
    const [{ getBetterAuthServer }, { getPostgresClient }] = await Promise.all([
      import('./server'),
      import('@/lib/database/postgres'),
    ]);
    const configuredAuth = getBetterAuthServer();
    const configuredSql = getPostgresClient();
    if (!configuredAuth || !configuredSql) throw new Error('The isolated Better Auth PostgreSQL runtime did not initialize.');
    auth = configuredAuth;
    sql = configuredSql;
  });

  afterAll(async () => {
    if (syntheticSuffix && sql) {
      const emailPattern = `%${syntheticSuffix}@lunidex.invalid`;
      await sql.query(
        `delete from app.users
         where id in (select id from neon_auth."user" where email like $1)`,
        [emailPattern],
      );
      await sql.query(
        'delete from neon_auth."user" where email like $1',
        [emailPattern],
      );
    }
    await globalThis.__lunidexPostgresPool?.end();
    globalThis.__lunidexPostgresPool = undefined;
    globalThis.__lunidexPostgresSql = undefined;
    globalThis.__lunidexBetterAuthServer = undefined;
    vi.unstubAllEnvs();
  });

  it('covers historic access, signup, email verification, and password recovery without external email', async () => {
    const suffix = randomUUID();
    syntheticSuffix = suffix;
    const historicEmail = `historic-${suffix}@lunidex.invalid`;
    const historicPassword = 'historic-synthetic-password';
    const historicCutoff = new Date(Date.now() + 60_000).toISOString();
    vi.stubEnv('BETTER_AUTH_EMAIL_VERIFICATION_CUTOFF', historicCutoff);

    const historicSignup = await postAuth('sign-up/email', {
      name: 'Historic synthetic user',
      email: historicEmail,
      password: historicPassword,
      callbackURL: 'http://localhost:3000/en/dashboard',
    });
    expect(historicSignup.response.status).toBe(200);
    expect(historicSignup.payload.token).toBeNull();
    expect(historicSignup.response.headers.get('set-cookie') ?? '').not.toContain('session_token=');

    const historicRows = await sql.query<{ emailVerified: boolean; createdAt: Date }>(
      'select "emailVerified", "createdAt" from neon_auth."user" where email = $1',
      [historicEmail],
    );
    expect(historicRows).toHaveLength(1);
    expect(historicRows[0]?.emailVerified).toBe(false);
    expect(historicRows[0]?.createdAt.getTime()).toBeLessThan(Date.parse(historicCutoff));

    const appRowsBeforeSignIn = await sql.query<{ count: string }>(
      `select count(*)::text as count from app.users
       where id = (select id from neon_auth."user" where email = $1)`,
      [historicEmail],
    );
    expect(appRowsBeforeSignIn[0]?.count).toBe('0');

    const sessionBeforeVerification = await getAuth('get-session');
    const sessionBeforeVerificationPayload = await sessionBeforeVerification.json() as { session?: unknown; user?: unknown } | null;
    expect(sessionBeforeVerificationPayload?.session ?? null).toBeNull();
    expect(sessionBeforeVerificationPayload?.user ?? null).toBeNull();

    const historicSignIn = await postAuth('sign-in/email', { email: historicEmail, password: historicPassword });
    expect(historicSignIn.response.status).toBe(200);
    expect((historicSignIn.payload.user as { email?: string } | undefined)?.email).toBe(historicEmail);
    const appRowsAfterSignIn = await sql.query<{ id: string; profile_id: string | null }>(
      `select app.users.id::text, public.profiles.id::text as profile_id
       from app.users
       join neon_auth."user" on neon_auth."user".id = app.users.id
       left join public.profiles on public.profiles.id = app.users.id
       where neon_auth."user".email = $1`,
      [historicEmail],
    );
    expect(appRowsAfterSignIn).toHaveLength(1);
    expect(appRowsAfterSignIn[0]?.profile_id).toBe(appRowsAfterSignIn[0]?.id);

    const signupCutoff = new Date(Date.now() + 250).toISOString();
    vi.stubEnv('BETTER_AUTH_EMAIL_VERIFICATION_CUTOFF', signupCutoff);
    await wait(300);

    const newEmail = `new-${suffix}@lunidex.invalid`;
    const newPassword = 'new-synthetic-password';
    emailCapture.send.mockClear();
    const newSignup = await postAuth('sign-up/email', {
      name: 'New synthetic user',
      email: newEmail,
      password: newPassword,
      callbackURL: 'http://localhost:3000/en/dashboard',
    });
    expect(newSignup.response.status).toBe(200);
    expect(newSignup.payload.token).toBeNull();
    expect(newSignup.response.headers.get('set-cookie') ?? '').not.toContain('session_token=');

    const newUserRows = await sql.query<{ emailVerified: boolean; createdAt: Date }>(
      'select "emailVerified", "createdAt" from neon_auth."user" where email = $1',
      [newEmail],
    );
    expect(newUserRows).toHaveLength(1);
    expect(newUserRows[0]?.emailVerified).toBe(false);
    expect(newUserRows[0]?.createdAt.getTime()).toBeGreaterThanOrEqual(Date.parse(signupCutoff));

    const newSignupEmails = capturedEmails().filter(({ to }) => to === newEmail);
    expect(newSignupEmails).toHaveLength(1);
    expect(newSignupEmails[0]?.subject).toBe('Verify your Lunidex email address');
    const verificationUrl = emailLinkUrl(newSignupEmails[0]!);
    expect(verificationUrl.origin).toBe('http://localhost:3000');
    expect(verificationUrl.pathname).toBe('/api/auth/verify-email');

    const wrongPassword = await postAuth('sign-in/email', { email: newEmail, password: 'wrong-synthetic-password' });
    expect(wrongPassword.response.status).toBe(401);
    expect(wrongPassword.payload.code).toBe('INVALID_EMAIL_OR_PASSWORD');

    const beforeVerification = await postAuth('sign-in/email', { email: newEmail, password: newPassword });
    expect(beforeVerification.response.status).toBe(403);
    expect(beforeVerification.payload.code).toBe('EMAIL_NOT_VERIFIED');

    const verificationResult = await auth.handler(new Request(verificationUrl, {
      method: 'GET',
      headers: { origin: 'http://localhost:3000' },
    }));
    expect(verificationResult.status).toBe(302);
    expect(new URL(verificationResult.headers.get('location') ?? 'http://localhost:3000').pathname)
      .toBe('/en/dashboard');

    const afterVerification = await sql.query<{ emailVerified: boolean }>(
      'select "emailVerified" from neon_auth."user" where email = $1',
      [newEmail],
    );
    expect(afterVerification[0]?.emailVerified).toBe(true);

    const verifiedSignIn = await postAuth('sign-in/email', { email: newEmail, password: newPassword });
    expect(verifiedSignIn.response.status).toBe(200);
    const verifiedAppProfile = await sql.query<{ profile_id: string | null }>(
      `select public.profiles.id::text as profile_id
       from neon_auth."user"
       left join public.profiles on public.profiles.id = neon_auth."user".id
       where neon_auth."user".email = $1`,
      [newEmail],
    );
    expect(verifiedAppProfile).toHaveLength(1);
    expect(verifiedAppProfile[0]?.profile_id).toBeTruthy();
    const sessionCookie = sessionCookieFrom(verifiedSignIn.response);
    const verifiedSession = await getAuth('get-session', sessionCookie);
    expect((await verifiedSession.json() as { user?: { email?: string } }).user?.email).toBe(newEmail);

    const resetEmail = `reset-${suffix}@lunidex.invalid`;
    const resetUserId = randomUUID();
    await sql.query(
      `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       values ($1, $2, $3, false, $4, $4)`,
      [resetUserId, 'Passwordless synthetic user', resetEmail, new Date('2020-01-01T00:00:00.000Z')],
    );
    const credentialBeforeReset = await sql.query<{ id: string }>(
      `select id from neon_auth.account where "userId" = $1 and "providerId" = 'credential'`,
      [resetUserId],
    );
    expect(credentialBeforeReset).toHaveLength(0);

    emailCapture.send.mockClear();
    const resetRequest = await postAuth('request-password-reset', {
      email: resetEmail,
      redirectTo: 'http://localhost:3000/en/auth/reset-password',
    });
    expect(resetRequest.response.status).toBe(200);
    const resetEmails = capturedEmails().filter(({ to }) => to === resetEmail);
    expect(resetEmails).toHaveLength(1);
    expect(resetEmails[0]?.subject).toBe('Reset your Lunidex password');
    const resetUrl = emailLinkUrl(resetEmails[0]!);
    expect(resetUrl.origin).toBe('http://localhost:3000');
    expect(resetUrl.pathname).toMatch(/^\/api\/auth\/reset-password\//);

    const resetRedirect = await auth.handler(new Request(resetUrl, {
      method: 'GET',
      headers: { origin: 'http://localhost:3000' },
    }));
    expect(resetRedirect.status).toBe(302);
    const resetPageUrl = new URL(resetRedirect.headers.get('location') ?? 'http://localhost:3000');
    expect(resetPageUrl.pathname).toBe('/en/auth/reset-password');
    const resetToken = resetPageUrl.searchParams.get('token');
    expect(resetToken).toBeTruthy();

    const completeReset = await postAuth('reset-password', {
      token: resetToken!,
      newPassword: 'recovered-synthetic-password',
    });
    expect(completeReset.response.status).toBe(200);
    const credentialAfterReset = await sql.query<{ password: string | null }>(
      `select password from neon_auth.account where "userId" = $1 and "providerId" = 'credential'`,
      [resetUserId],
    );
    expect(credentialAfterReset).toHaveLength(1);
    expect(credentialAfterReset[0]?.password).toBeTruthy();

    const recoveredSignIn = await postAuth('sign-in/email', {
      email: resetEmail,
      password: 'recovered-synthetic-password',
    });
    expect(recoveredSignIn.response.status).toBe(200);
    expect(emailCapture.send).toHaveBeenCalled();
  }, 30_000);
});

async function postAuth(path: string, body: Record<string, string>) {
  const response = await auth.handler(new Request(`http://localhost:3000/api/auth/${path}`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      origin: 'http://localhost:3000',
    },
    body: JSON.stringify(body),
  }));
  const payload: unknown = await response.json().catch(() => null);
  return {
    response,
    payload: typeof payload === 'object' && payload !== null ? payload as Record<string, unknown> : {},
  };
}

async function getAuth(path: string, cookie?: string): Promise<Response> {
  return auth.handler(new Request(`http://localhost:3000/api/auth/${path}`, {
    headers: cookie ? { cookie } : undefined,
  }));
}

function capturedEmails(): CapturedEmail[] {
  return emailCapture.send.mock.calls.map(([input]) => input as CapturedEmail);
}

function emailLinkUrl(email: CapturedEmail): URL {
  const href = /href="([^"]+)"/.exec(email.html)?.[1];
  if (!href) throw new Error('Synthetic email has no link.');
  return new URL(href.replaceAll('&amp;', '&'));
}

function sessionCookieFrom(response: Response): string {
  const setCookie = response.headers.get('set-cookie') ?? '';
  const sessionCookie = setCookie.split(',').find((cookie) => cookie.includes('lunidex-auth.session_token='))?.split(';')[0];
  if (!sessionCookie) throw new Error('Successful sign-in did not return the Better Auth session cookie.');
  return sessionCookie;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
