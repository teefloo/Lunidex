import { NextRequest } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { apiResponse, readJsonObject, runPublicApi } from '@/lib/public-api';
import { setDeckCardQuantity } from '@/lib/public-api-decks';
import { apiQueryError, publicApiRouteError } from '@/lib/public-api-route';

const route = '/api/v1/decks/:deckId/cards/:cardId';
type RouteContext = { params: Promise<{ deckId: string; cardId: string }> };

async function putDeckCard(request: NextRequest, { params }: RouteContext): Promise<Response> {
  const { deckId, cardId } = await params;
  return runPublicApi(request, route, 'write', 'cards', async ({ sql, userId, keyId }) => {
    const body = await readJsonObject(request, 2_048);
    if (!body) return apiQueryError('A JSON object is required.');
    try {
      return apiResponse(await setDeckCardQuantity(sql, userId, keyId, deckId, cardId, {
        language: body.language,
        quantity: body.quantity,
        expectedSnapshot: body.expectedSnapshot,
      }));
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

export const PUT = withObservedRouteHandler(route, 'api', putDeckCard);
