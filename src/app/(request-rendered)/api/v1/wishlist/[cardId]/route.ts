import type { NextRequest } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { apiResponse, readJsonObject, runPublicApi } from '@/lib/public-api';
import { setWishlistCard } from '@/lib/public-api-card-lists';
import { apiQueryError, publicApiRouteError } from '@/lib/public-api-route';

type RouteContext = { params: Promise<{ cardId: string }> };

async function putWishlist(request: NextRequest, context: RouteContext): Promise<Response> {
  const { cardId } = await context.params;
  return runPublicApi(request, '/api/v1/wishlist/:cardId', 'write', undefined, async ({ sql, userId, keyId }) => {
    const body = await readJsonObject<{ present?: unknown }>(request, 1024);
    if (!body) return apiQueryError('A JSON object is required.');
    try {
      return apiResponse(await setWishlistCard(sql, userId, keyId, cardId, body.present));
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

export const PUT = withObservedRouteHandler('/api/v1/wishlist/:cardId', 'api', putWishlist);
