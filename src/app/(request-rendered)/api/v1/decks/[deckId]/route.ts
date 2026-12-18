import { NextRequest } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { apiResponse, readJsonObject, runPublicApi } from '@/lib/public-api';
import { deleteDeck, getDeckDetail, renameDeck } from '@/lib/public-api-decks';
import { apiQueryError, publicApiRouteError } from '@/lib/public-api-route';
import { getCardSnapshot } from '@/lib/public-api-tcg';

const route = '/api/v1/decks/:deckId';
type RouteContext = { params: Promise<{ deckId: string }> };

async function getDeck(request: NextRequest, { params }: RouteContext): Promise<Response> {
  const { deckId } = await params;
  return runPublicApi(request, route, 'read', undefined, async ({ sql, userId }) => {
    try {
      const { state } = await getCardSnapshot(sql, userId);
      return apiResponse(getDeckDetail(state, deckId));
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

async function patchDeck(request: NextRequest, { params }: RouteContext): Promise<Response> {
  const { deckId } = await params;
  return runPublicApi(request, route, 'write', undefined, async ({ sql, userId, keyId }) => {
    const body = await readJsonObject(request, 2_048);
    if (!body) return apiQueryError('A JSON object is required.');
    try {
      return apiResponse(await renameDeck(sql, userId, keyId, deckId, body.name, body.expectedSnapshot));
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

async function removeDeck(request: NextRequest, { params }: RouteContext): Promise<Response> {
  const { deckId } = await params;
  return runPublicApi(request, route, 'write', undefined, async ({ sql, userId, keyId }) => {
    const body = await readJsonObject(request, 2_048);
    if (!body) return apiQueryError('A JSON object is required.');
    try {
      return apiResponse(await deleteDeck(sql, userId, keyId, deckId, body.confirm, body.expectedSnapshot));
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

export const GET = withObservedRouteHandler(route, 'api', getDeck);
export const PATCH = withObservedRouteHandler(route, 'api', patchDeck);
export const DELETE = withObservedRouteHandler(route, 'api', removeDeck);
