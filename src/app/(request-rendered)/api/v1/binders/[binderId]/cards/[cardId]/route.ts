import { NextRequest } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { apiResponse, readJsonObject, runPublicApi } from '@/lib/public-api';
import { setBinderCardQuantity } from '@/lib/public-api-binders';
import { apiQueryError, publicApiRouteError } from '@/lib/public-api-route';

type RouteContext = { params: Promise<{ binderId: string; cardId: string }> };

async function putBinderCard(request: NextRequest, routeContext: RouteContext): Promise<Response> {
  const { binderId, cardId } = await routeContext.params;
  return runPublicApi(
    request,
    '/api/v1/binders/:binderId/cards/:cardId',
    'write',
    undefined,
    async ({ sql, userId, keyId }) => {
      const body = await readJsonObject<Record<string, unknown>>(request, 4_096);
      if (!body) return apiQueryError('A JSON object is required.');
      try {
        const result = await setBinderCardQuantity(sql, userId, keyId, binderId, cardId, {
          language: body.language,
          quantity: body.quantity,
          variant: body.variant,
          syncCollection: body.syncCollection,
        });
        return apiResponse(result, 200);
      } catch (error) {
        return publicApiRouteError(error);
      }
    },
  );
}

export const PUT = withObservedRouteHandler('/api/v1/binders/:binderId/cards/:cardId', 'api', putBinderCard);
