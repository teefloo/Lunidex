import { NextRequest } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { apiResponse, readJsonObject, runPublicApi } from '@/lib/public-api';
import { removeCardsFromBinder } from '@/lib/public-api-binders';
import { apiQueryError, publicApiRouteError } from '@/lib/public-api-route';

type RouteContext = { params: Promise<{ binderId: string }> };

async function postRemoveBinderCards(request: NextRequest, routeContext: RouteContext): Promise<Response> {
  const { binderId } = await routeContext.params;
  return runPublicApi(
    request,
    '/api/v1/binders/:binderId/cards/remove',
    'write',
    undefined,
    async ({ sql, userId, keyId }) => {
      const body = await readJsonObject<Record<string, unknown>>(request, 32 * 1024);
      if (!body) return apiQueryError('A JSON object is required.');
      try {
        const result = await removeCardsFromBinder(sql, userId, keyId, binderId, {
          cards: body.cards,
        });
        return apiResponse(result, 200);
      } catch (error) {
        return publicApiRouteError(error);
      }
    },
  );
}

export const POST = withObservedRouteHandler('/api/v1/binders/:binderId/cards/remove', 'api', postRemoveBinderCards);
