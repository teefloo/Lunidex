import { NextResponse } from 'next/server';
import { toNextJsHandler } from 'better-auth/next-js';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { getBetterAuthServer } from '@/lib/auth/server';

type AuthMethod = 'GET' | 'POST';

function unavailableResponse(): Response {
  return NextResponse.json({ error: 'Authentication is not configured' }, { status: 503 });
}

function createHandler(method: AuthMethod) {
  return async (request: Request): Promise<Response> => {
    const auth = getBetterAuthServer();
    if (!auth) return unavailableResponse();

    const handlers = toNextJsHandler(auth);
    return handlers[method](request);
  };
}

export const GET = withObservedRouteHandler('/api/auth/:path', 'auth', createHandler('GET'));
export const POST = withObservedRouteHandler('/api/auth/:path', 'auth', createHandler('POST'));
