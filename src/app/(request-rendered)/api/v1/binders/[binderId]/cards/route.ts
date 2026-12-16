import { NextRequest } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { apiResponse, readJsonObject, runPublicApi } from '@/lib/public-api';
import { addCardsToBinder } from '@/lib/public-api-binders';
import { apiQueryError, publicApiRouteError } from '@/lib/public-api-route';

type RouteContext = { params: Promise<{ binderId: string }> };

async function postBinderCards(request: NextRequest, routeContext: RouteContext): Promise<Response> {
  const { binderId } = await routeContext.params;
  return runPublicApi(request, '/api/v1/binders/:binderId/cards', 'write', undefined, async ({ sql, userId, keyId }) => {
    const body = await readJsonObject<Record<string, unknown>>(request, 64 * 1024);
    if (!body) return apiQueryError('A JSON object is required.');
    try {
      const result = await addCardsToBinder(sql, userId, keyId, binderId, {
        cards: body.cards,
        onDuplicate: body.onDuplicate,
        syncCollection: body.syncCollection,
      });
      return apiResponse(result, 200);
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

export const POST = withObservedRouteHandler('/api/v1/binders/:binderId/cards', 'api', postBinderCards);
