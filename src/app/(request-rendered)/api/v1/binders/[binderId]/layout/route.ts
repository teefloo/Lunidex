import { NextRequest } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { apiResponse, readJsonObject, runPublicApi } from '@/lib/public-api';
import { getBinderLayout, setBinderLayout } from '@/lib/public-api-binders';
import { apiQueryError, publicApiRouteError } from '@/lib/public-api-route';
import { getCardSnapshot } from '@/lib/public-api-tcg';

type RouteContext = { params: Promise<{ binderId: string }> };

async function getLayout(request: NextRequest, routeContext: RouteContext): Promise<Response> {
  const { binderId } = await routeContext.params;
  return runPublicApi(request, '/api/v1/binders/:binderId/layout', 'read', undefined, async ({ sql, userId }) => {
    const query = request.nextUrl.searchParams;

    const rawPage = query.get('page');
    let page: number | undefined;
    if (rawPage !== null) {
      if (!/^\d+$/.test(rawPage)) {
        return apiQueryError('page must be a positive integer.');
      }
      const parsed = Number(rawPage);
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        return apiQueryError('page must be a positive integer.');
      }
      page = parsed;
    }

    const rawIncludeMetadata = query.get('includeMetadata');
    let includeMetadata = false;
    if (rawIncludeMetadata !== null) {
      if (rawIncludeMetadata !== 'true' && rawIncludeMetadata !== 'false') {
        return apiQueryError('includeMetadata must be true or false.');
      }
      includeMetadata = rawIncludeMetadata === 'true';
    }

    try {
      const snapshot = await getCardSnapshot(sql, userId);
      const layout = await getBinderLayout(snapshot.state, binderId, { page, includeMetadata });
      return apiResponse(layout, 200);
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

async function putLayout(request: NextRequest, routeContext: RouteContext): Promise<Response> {
  const { binderId } = await routeContext.params;
  return runPublicApi(request, '/api/v1/binders/:binderId/layout', 'write', undefined, async ({ sql, userId, keyId }) => {
    const body = await readJsonObject<Record<string, unknown>>(request, 256 * 1024);
    if (!body) return apiQueryError('A JSON object is required.');
    try {
      const result = await setBinderLayout(sql, userId, keyId, binderId, {
        gridPreset: body.gridPreset,
        cardOrder: body.cardOrder,
        expectedSnapshot: body.expectedSnapshot,
      });
      return apiResponse(result, 200);
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

export const GET = withObservedRouteHandler('/api/v1/binders/:binderId/layout', 'api', getLayout);
export const PUT = withObservedRouteHandler('/api/v1/binders/:binderId/layout', 'api', putLayout);
