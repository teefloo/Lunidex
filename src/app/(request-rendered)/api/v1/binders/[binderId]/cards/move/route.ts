import { NextRequest } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { apiResponse, readJsonObject, runPublicApi } from '@/lib/public-api';
import { moveCardsBetweenBinders } from '@/lib/public-api-binders';
import { apiQueryError, publicApiRouteError } from '@/lib/public-api-route';

type RouteContext = { params: Promise<{ binderId: string }> };

async function postMoveBinderCards(request: NextRequest, routeContext: RouteContext): Promise<Response> {
  const { binderId } = await routeContext.params;
  return runPublicApi(
    request,
    '/api/v1/binders/:binderId/cards/move',
    'write',
    undefined,
    async ({ sql, userId, keyId }) => {
      const body = await readJsonObject<Record<string, unknown>>(request, 32 * 1024);
      if (!body) return apiQueryError('A JSON object is required.');
      try {
        const result = await moveCardsBetweenBinders(sql, userId, keyId, binderId, {
          targetBinderId: body.targetBinderId,
          cards: body.cards,
        });
        return apiResponse(result, 200);
      } catch (error) {
        return publicApiRouteError(error);
      }
    },
  );
}

export const POST = withObservedRouteHandler('/api/v1/binders/:binderId/cards/move', 'api', postMoveBinderCards);
