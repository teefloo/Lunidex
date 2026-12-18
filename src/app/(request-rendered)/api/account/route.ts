import { NextRequest, NextResponse } from 'next/server';

import { readJsonBody, requireTrustedMutationOrigin } from '@/lib/api/route-helpers';
import { ensureAppUser, getAuthUserFromRequest } from '@/lib/auth/server';
import { getBetterAuthServer } from '@/lib/auth/server';
import { getPostgresClient, type PostgresSql } from '@/lib/database/postgres';
import { consumeRouteRateLimit } from '@/lib/rate-limit-store';
import { withObservedRouteHandler } from '@/lib/api/observed-route';

type DeletePayload = {
  confirmation?: unknown;
  password?: unknown;
};

type DeletionState = 'active' | 'pending' | 'deleted';

interface DeletionStateRow {
  deletion_state: DeletionState;
}

interface ClaimedDeletionRow {
  id: string;
}

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };

function pendingResponse(status = 202): NextResponse {
  return NextResponse.json(
    {
      deletion: 'pending',
      error: 'Account deletion is pending. Please retry after authentication is available.',
    },
    { status, headers: NO_STORE_HEADERS },
  );
}

async function getDeletionState(sql: PostgresSql, userId: string): Promise<DeletionState | null> {
  const rows = await sql`
    select deletion_state
    from app.users
    where id = ${userId}::uuid
    limit 1
  ` as DeletionStateRow[];
  return rows[0]?.deletion_state ?? null;
}

async function claimDeletion(sql: PostgresSql, userId: string): Promise<boolean> {
  const [rows] = await sql.transaction((tx) => [
    tx`
      update app.users
      set deletion_state = 'pending',
          deleted_at = coalesce(deleted_at, now()),
          deletion_requested_at = coalesce(deletion_requested_at, now())
      where id = ${userId}::uuid
        and deletion_state = 'active'
      returning id
    `,
  ]) as [ClaimedDeletionRow[]];
  return Boolean(rows[0]);
}

async function deleteAccount(request: NextRequest): Promise<Response> {
  const originError = requireTrustedMutationOrigin(request);
  if (originError) return originError;

  const payload = await readJsonBody<DeletePayload>(request);
  if (payload?.confirmation !== 'DELETE') {
    return NextResponse.json({ error: 'Explicit confirmation required' }, { status: 400, headers: NO_STORE_HEADERS });
  }
  if (payload.password !== undefined && (typeof payload.password !== 'string' || payload.password.length > 256)) {
    return NextResponse.json({ error: 'Invalid password' }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const sql = getPostgresClient();
  const auth = getBetterAuthServer();
  if (!sql || !auth) {
    return NextResponse.json({ error: 'Account deletion unavailable' }, { status: 503, headers: NO_STORE_HEADERS });
  }

  // Account deletion is the one endpoint allowed to inspect a pending or
  // terminal tombstone so that retries remain possible and idempotent.
  const user = await getAuthUserFromRequest(request);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE_HEADERS });

  // Deletion triggers a multi-table cleanup plus Better Auth's credential/session
  // deletion; throttle retries per account while keeping legitimate retries possible.
  if (!(await consumeRouteRateLimit(`account-delete:${user.id}`, 3)).allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: NO_STORE_HEADERS });
  }

  let state = await getDeletionState(sql, user.id);
  if (!state) {
    await ensureAppUser(sql, user);
    state = await getDeletionState(sql, user.id);
  }
  if (!state) return NextResponse.json({ error: 'Account deletion unavailable' }, { status: 503, headers: NO_STORE_HEADERS });
  if (state === 'deleted') return new NextResponse(null, { status: 204, headers: NO_STORE_HEADERS });

  if (state === 'active') {
    await claimDeletion(sql, user.id);
    state = await getDeletionState(sql, user.id);
    if (state === 'deleted') return new NextResponse(null, { status: 204, headers: NO_STORE_HEADERS });
  }

  let authDeletion: Response;
  try {
    const authRequestHeaders = new Headers(request.headers);
    authRequestHeaders.set('Content-Type', 'application/json');
    const authRequest = new Request(new URL('/api/auth/delete-user', request.url), {
      method: 'POST',
      headers: authRequestHeaders,
      body: JSON.stringify(typeof payload.password === 'string' && payload.password
        ? { password: payload.password }
        : {}),
    });
    authDeletion = await auth.handler(authRequest);
  } catch {
    return pendingResponse();
  }

  if (!authDeletion.ok) return pendingResponse();

  const responseHeaders = new Headers(authDeletion.headers);
  responseHeaders.set('Cache-Control', 'private, no-store');
  return new Response(authDeletion.body, {
    status: authDeletion.status,
    statusText: authDeletion.statusText,
    headers: responseHeaders,
  });
}

export const DELETE = withObservedRouteHandler('/api/account', 'profile', deleteAccount);
