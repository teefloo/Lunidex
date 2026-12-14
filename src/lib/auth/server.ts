import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { headers } from 'next/headers';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { organization } from 'better-auth/plugins';
import { PostgresDialect } from 'kysely';
import { getPostgresClient, getPostgresPool, type PostgresSql } from '@/lib/database/postgres';
import { markAppAccountDeleted, removeApplicationData } from '@/lib/auth/account-lifecycle';
import { getEmailVerificationSignInDecision } from '@/lib/auth/email-verification-policy';
import { sendAuthenticationEmail } from '@/lib/resend';

export interface AuthenticatedUser {
  id: string;
  email: string;
  user_metadata: {
    name?: string;
    display_name?: string;
  };
}

interface BetterAuthUser {
  id: string;
  email: string;
  name?: string | null;
  createdAt?: Date | string;
}

const BETTER_AUTH_BASE_PATH = '/api/auth';
const DEFAULT_TRUSTED_PROXIES = [
  '127.0.0.1/32',
  '::1/128',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
] as const;

function isValidIpOrCidr(entry: string): boolean {
  const slashIndex = entry.indexOf('/');
  if (slashIndex === -1) return isIP(entry) !== 0;

  const ip = entry.slice(0, slashIndex);
  const prefixPart = entry.slice(slashIndex + 1);
  if (!/^\d+$/.test(prefixPart)) return false;

  const family = isIP(ip);
  if (family === 0) return false;

  const prefix = Number(prefixPart);
  return family === 4 ? prefix <= 32 : prefix <= 128;
}

export function getBetterAuthIpAddressConfig(): {
  ipAddressHeaders: string[];
  trustedProxies: string[];
  ipv6Subnet: number;
} {
  const configuredProxies = (process.env.BETTER_AUTH_TRUSTED_PROXIES ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && isValidIpOrCidr(entry));

  return {
    ipAddressHeaders: ['x-forwarded-for'],
    trustedProxies: [...new Set([...DEFAULT_TRUSTED_PROXIES, ...configuredProxies])],
    ipv6Subnet: 64,
  };
}

function toBetterAuthEndpointUrl(url: string): string {
  const parsedUrl = new URL(url);
  if (!parsedUrl.pathname.startsWith(`${BETTER_AUTH_BASE_PATH}/`)) {
    parsedUrl.pathname = `${BETTER_AUTH_BASE_PATH}${parsedUrl.pathname}`;
  }
  return parsedUrl.toString();
}

function createBetterAuthInstance(
  pool: NonNullable<ReturnType<typeof getPostgresPool>>,
  secret: string,
  baseURL: string,
) {
  return betterAuth({
    appName: 'Lunidex',
    database: {
      dialect: new PostgresDialect({ pool }),
      type: 'postgres',
      schemaName: 'neon_auth',
    },
    secret,
    baseURL,
    basePath: BETTER_AUTH_BASE_PATH,
    session: {
      cookieCache: { enabled: false },
    },
    trustedOrigins: trustedOrigins(baseURL),
    socialProviders: getSocialProviderConfig(),
    account: {
      accountLinking: {
        // The imported users are not marked email-verified. Require an
        // authenticated user to link Google explicitly instead of implicitly
        // attaching a provider account on an unverified email match.
        disableImplicitLinking: true,
        trustedProviders: ['google'],
      },
    },
    plugins: [organization()],
    emailAndPassword: {
      enabled: true,
      // The per-account middleware below preserves historical unverified users.
      requireEmailVerification: false,
      // Never create a session at signup; the user must verify and then sign in.
      autoSignIn: false,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        const endpointUrl = toBetterAuthEndpointUrl(url);
        const safeUrl = escapeEmailHtml(endpointUrl);
        await sendAuthenticationEmail({
          to: user.email,
          subject: 'Reset your Lunidex password',
          text: `Use this link to reset your Lunidex password: ${endpointUrl}`,
          html: `<p>Use this link to reset your Lunidex password:</p><p><a href="${safeUrl}">Reset password</a></p>`,
        });
      },
    },
    emailVerification: {
      // New password signups receive a verification link. The sign-in policy
      // uses the imported user's preserved createdAt timestamp to exempt only
      // accounts created before the configured cutover.
      sendOnSignUp: true,
      sendVerificationEmail: async ({ user, url }) => {
        const endpointUrl = toBetterAuthEndpointUrl(url);
        const safeUrl = escapeEmailHtml(endpointUrl);
        await sendAuthenticationEmail({
          to: user.email,
          subject: 'Verify your Lunidex email address',
          text: `Verify your Lunidex email address: ${endpointUrl}`,
          html: `<p>Verify your Lunidex email address:</p><p><a href="${safeUrl}">Verify email address</a></p>`,
        });
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-in/email' || ctx.request?.method !== 'POST') return;
        if (typeof ctx.body !== 'object' || ctx.body === null || !('email' in ctx.body)) return;

        const emailValue = ctx.body.email;
        if (typeof emailValue !== 'string' || emailValue.trim().length === 0) return;

        let account: Awaited<ReturnType<typeof ctx.context.internalAdapter.findUserByEmail>>;
        try {
          account = await ctx.context.internalAdapter.findUserByEmail(emailValue.toLowerCase(), {
            includeAccounts: false,
          });
        } catch {
          throw new APIError('SERVICE_UNAVAILABLE', {
            code: 'EMAIL_VERIFICATION_POLICY_UNAVAILABLE',
            message: 'Email verification policy is unavailable.',
          });
        }

        if (!account) return;

        let decision: Awaited<ReturnType<typeof getEmailVerificationSignInDecision>>;
        try {
          decision = await getEmailVerificationSignInDecision(
            account.user,
            process.env.BETTER_AUTH_EMAIL_VERIFICATION_CUTOFF,
            ctx.body.password,
            async (password) => {
              const credentialAccount = await ctx.context.internalAdapter.findCredentialAccount(account.user.id);
              if (!credentialAccount?.password) {
                await ctx.context.password.hash(password);
                return false;
              }

              return ctx.context.password.verify({ hash: credentialAccount.password, password });
            },
          );
        } catch {
          throw new APIError('SERVICE_UNAVAILABLE', {
            code: 'EMAIL_VERIFICATION_POLICY_UNAVAILABLE',
            message: 'Email verification policy is unavailable.',
          });
        }

        if (decision === 'allow') return;
        if (decision === 'invalid-credentials') {
          throw APIError.from('UNAUTHORIZED', {
            code: 'INVALID_EMAIL_OR_PASSWORD',
            message: 'Invalid email or password.',
          });
        }
        if (decision === 'require-verification') {
          throw new APIError('FORBIDDEN', {
            code: 'EMAIL_NOT_VERIFIED',
            message: 'Verify your email address before signing in.',
          });
        }

        throw new APIError('SERVICE_UNAVAILABLE', {
          code: 'EMAIL_VERIFICATION_POLICY_UNAVAILABLE',
          message: 'Email verification policy is unavailable.',
        });
      }),
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            // A newly issued Better Auth session is the first reliable point
            // at which both an imported identity and its successful login are
            // known. Create the UUID application bridge before allowing that
            // session to be stored, especially for the 32 historical Auth
            // users that have no app.users/profile rows yet.
            const sql = getPostgresClient();
            if (!sql) return false;

            try {
              const [identity] = await sql.query<{
                id: string;
                email: string;
                name: string | null;
              }>(
                'select id, email, name from neon_auth."user" where id = $1 limit 1',
                [session.userId],
              );
              if (!identity) return false;

              return ensureAppUser(sql, {
                id: identity.id,
                email: identity.email,
                user_metadata: identity.name ? { name: identity.name } : {},
              });
            } catch {
              throw new APIError('SERVICE_UNAVAILABLE', {
                code: 'APPLICATION_PROFILE_UNAVAILABLE',
                message: 'The application profile is temporarily unavailable.',
              });
            }
          },
        },
      },
    },
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => {
          const sql = getPostgresClient();
          if (!sql) throw new Error('Account deletion is unavailable.');
          await removeApplicationData(sql, user.id);
        },
        afterDelete: async (user) => {
          const sql = getPostgresClient();
          if (!sql) throw new Error('Account deletion is unavailable.');
          await markAppAccountDeleted(sql, user.id);
        },
      },
    },
    advanced: {
      // Start new sessions with Lunidex-owned cookies and signing material.
      cookiePrefix: 'lunidex-auth',
      database: { generateId: () => randomUUID() },
      useSecureCookies: process.env.NODE_ENV === 'production',
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
      },
      ipAddress: getBetterAuthIpAddressConfig(),
    },
  });
}

type BetterAuthServer = NonNullable<ReturnType<typeof createBetterAuthInstance>>;

declare global {
  var __lunidexBetterAuthServer: BetterAuthServer | undefined;
}

function getSocialProviderConfig() {
  const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const githubClientId = process.env.GITHUB_CLIENT_ID?.trim();
  const githubClientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();

  return {
    ...(googleClientId && googleClientSecret
      ? {
          google: {
            clientId: googleClientId,
            clientSecret: googleClientSecret,
            requireEmailVerification: true,
          },
        }
      : {}),
    ...(githubClientId && githubClientSecret
      ? { github: { clientId: githubClientId, clientSecret: githubClientSecret } }
      : {}),
  };
}

function escapeEmailHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function trustedOrigins(baseUrl: string): string[] {
  const configuredOrigins = (process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  return [...new Set([new URL(baseUrl).origin, ...configuredOrigins])];
}

/** Returns false unless the standalone auth server has every required secret. */
export function isAuthServerConfigured(): boolean {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  const secret = process.env.BETTER_AUTH_SECRET;
  const baseUrl = process.env.BETTER_AUTH_URL?.trim();
  if (!databaseUrl || !secret || secret.length < 32 || !baseUrl) return false;

  try {
    const url = new URL(baseUrl);
    return url.protocol === 'https:' || (process.env.NODE_ENV !== 'production' && url.protocol === 'http:');
  } catch {
    return false;
  }
}

/**
 * Creates Better Auth lazily so builds and local-first deployments can run
 * without database or authentication secrets.
 */
export function getBetterAuthServer(): BetterAuthServer | null {
  if (!isAuthServerConfigured()) return null;
  if (globalThis.__lunidexBetterAuthServer) return globalThis.__lunidexBetterAuthServer;

  const pool = getPostgresPool();
  const secret = process.env.BETTER_AUTH_SECRET;
  const baseURL = process.env.BETTER_AUTH_URL?.trim();
  if (!pool || !secret || !baseURL) return null;

  const auth = createBetterAuthInstance(pool, secret, baseURL);
  if (!auth) return null;

  globalThis.__lunidexBetterAuthServer = auth;
  return auth;
}

function mapAuthenticatedUser(user: BetterAuthUser): AuthenticatedUser {
  const name = user.name?.trim() ?? '';
  return {
    id: user.id,
    email: user.email,
    user_metadata: name ? { name, display_name: name } : {},
  };
}

/** Validates the request's Better Auth session against the PostgreSQL store. */
export async function getAuthUserFromRequest(request: Request): Promise<AuthenticatedUser | null> {
  const auth = getBetterAuthServer();
  if (!auth) return null;

  try {
    const result = await auth.api.getSession({ headers: request.headers });
    if (!result?.user?.id || !result.user.email) return null;
    return mapAuthenticatedUser(result.user);
  } catch {
    return null;
  }
}

/** Reads the current Better Auth user in a Server Component without writing cookies. */
export async function getServerAuthUser(): Promise<AuthenticatedUser | null> {
  const auth = getBetterAuthServer();
  if (!auth) return null;

  try {
    const result = await auth.api.getSession({ headers: await headers() });
    if (!result?.user?.id || !result.user.email) return null;
    return mapAuthenticatedUser(result.user);
  } catch {
    return null;
  }
}

/** Creates the UUID identity bridge used by Lunidex application tables. */
export async function ensureAppUser(sql: PostgresSql, user: AuthenticatedUser): Promise<boolean> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(user.id)) {
    return false;
  }

  interface AccountStateRow {
    deletion_state: 'active' | 'pending' | 'deleted';
  }

  // Fast-path for already-initialized users: avoid a 4-statement write
  // transaction + row lock on every authenticated API request.
  const existing = await sql`
    select u.deletion_state
    from app.users u
    join public.profiles p on p.id = u.id
    where u.id = ${user.id}::uuid
    limit 1
  ` as unknown as AccountStateRow[];
  if (existing.length > 0) {
    return existing[0].deletion_state === 'active';
  }

  const rawName = typeof user.user_metadata.name === 'string'
    ? user.user_metadata.name
    : typeof user.user_metadata.display_name === 'string' ? user.user_metadata.display_name : null;
  const name = rawName?.trim().slice(0, 120) || null;
  const email = user.email.trim().slice(0, 320) || null;

  const [, stateRows, , profileRows] = await sql.transaction((tx) => [
    tx`
      insert into app.users (id)
      values (${user.id}::uuid)
      on conflict (id) do nothing
    `,
    tx`
      select deletion_state
      from app.users
      where id = ${user.id}::uuid
      for update
    `,
    tx`
      insert into public.profiles (id, name, email)
      select ${user.id}::uuid, ${name}, ${email}
      from app.users
      where id = ${user.id}::uuid
        and deletion_state = 'active'
      on conflict (id) do nothing
    `,
    tx`
      select profiles.id
      from public.profiles
      join app.users on app.users.id = profiles.id
      where profiles.id = ${user.id}::uuid
        and app.users.deletion_state = 'active'
    `,
  ]) as [unknown[], AccountStateRow[], unknown[], Array<{ id: string }>];

  return stateRows[0]?.deletion_state === 'active' && Boolean(profileRows[0]);
}
