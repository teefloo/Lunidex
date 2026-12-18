import type { NextRequest } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { apiError, apiResponse, readJsonObject, runPublicApi } from '@/lib/public-api';
import { apiQueryError, publicApiRouteError } from '@/lib/public-api-route';
import { getSealedProducts, setSealedAlias } from '@/lib/tcg-sealed-server';

const route = '/api/v1/sealed/aliases/:productId';
type RouteContext = { params: Promise<{ productId: string }> };

function parseProductId(raw: string): number | null {
  const id = Number(raw);
  return /^\d+$/.test(raw) && Number.isSafeInteger(id) && id >= 1 && id <= 2_147_483_647 ? id : null;
}

async function getAlias(request: NextRequest, { params }: RouteContext): Promise<Response> {
  const productId = parseProductId((await params).productId);
  return runPublicApi(request, route, 'read', undefined, async ({ sql, userId }) => {
    if (productId === null) return apiQueryError('productId is invalid.');
    const [product] = await getSealedProducts(sql, userId, [productId], false);
    if (!product) return apiError(404, 'NOT_FOUND', 'The sealed catalogue product was not found.');
    return apiResponse({ productId, alias: product.alias ?? null });
  });
}

async function putAlias(request: NextRequest, { params }: RouteContext): Promise<Response> {
  const productId = parseProductId((await params).productId);
  return runPublicApi(request, route, 'write', undefined, async ({ sql, userId }) => {
    if (productId === null) return apiQueryError('productId is invalid.');
    const body = await readJsonObject<{ alias?: unknown }>(request, 4096);
    if (!body || (body.alias !== null && (typeof body.alias !== 'string' || body.alias.length > 512))) {
      return apiQueryError('alias must be null or a string up to 512 characters.');
    }
    try {
      return apiResponse(await setSealedAlias(sql, userId, productId, body.alias));
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

export const GET = withObservedRouteHandler(route, 'api', getAlias);
export const PUT = withObservedRouteHandler(route, 'api', putAlias);
