import type { NextRequest } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { apiResponse, readJsonObject, runPublicApi } from '@/lib/public-api';
import { getCardNote, setCardNote } from '@/lib/public-api-card-lists';
import { apiQueryError, publicApiRouteError } from '@/lib/public-api-route';
import { getCardSnapshot } from '@/lib/public-api-tcg';

type RouteContext = { params: Promise<{ cardId: string }> };

async function readNote(request: NextRequest, context: RouteContext): Promise<Response> {
  const { cardId } = await context.params;
  return runPublicApi(request, '/api/v1/cards/:cardId/note', 'read', undefined, async ({ sql, userId }) => {
    try {
      return apiResponse(getCardNote((await getCardSnapshot(sql, userId)).state, cardId));
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

async function putNote(request: NextRequest, context: RouteContext): Promise<Response> {
  const { cardId } = await context.params;
  return runPublicApi(request, '/api/v1/cards/:cardId/note', 'write', undefined, async ({ sql, userId, keyId }) => {
    const body = await readJsonObject<{ note?: unknown; state?: unknown }>(request, 32_768);
    if (!body) return apiQueryError('A JSON object is required.');
    try {
      return apiResponse(await setCardNote(sql, userId, keyId, cardId, body.note, body.state));
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

export const GET = withObservedRouteHandler('/api/v1/cards/:cardId/note', 'api', readNote);
export const PUT = withObservedRouteHandler('/api/v1/cards/:cardId/note', 'api', putNote);
