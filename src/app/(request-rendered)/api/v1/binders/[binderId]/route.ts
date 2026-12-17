import { NextRequest } from 'next/server';
import { normalizeTCGCardLanguage } from '@primedex/core/lib/tcg-language';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import {
  apiError,
  apiResponse,
  decodeApiCursor,
  encodeApiCursor,
  parsePageSize,
  readJsonObject,
  runPublicApi,
} from '@/lib/public-api';
import { deleteBinder, getBinderDetail, getBinderSnapshotVersion, updateBinder } from '@/lib/public-api-binders';
import { apiQueryError, cursorOffset, publicApiRouteError, sameCursorSnapshot } from '@/lib/public-api-route';
import { getCardSnapshot } from '@/lib/public-api-tcg';

type RouteContext = { params: Promise<{ binderId: string }> };

async function getBinder(request: NextRequest, routeContext: RouteContext): Promise<Response> {
  const { binderId } = await routeContext.params;
  return runPublicApi(request, '/api/v1/binders/:binderId', 'read', undefined, async ({ sql, userId }) => {
    const query = request.nextUrl.searchParams;
    const limit = parsePageSize(query.get('limit'));
    if (limit === null) return apiQueryError('limit must be between 1 and 100.');

    const rawLanguage = query.get('language');
    const language = rawLanguage ? normalizeTCGCardLanguage(rawLanguage) ?? undefined : undefined;
    if (rawLanguage && !language) return apiQueryError('language is invalid.');

    const rawQ = query.get('q') ?? undefined;
    const normalizedQ = rawQ?.trim() || null;

    const cursorText = query.get('cursor');
    const cursor = decodeApiCursor(cursorText);
    if (cursorText && !cursor) return apiQueryError('cursor is invalid.');
    const pageOffset = cursorOffset(cursor);
    if (pageOffset === null) return apiQueryError('cursor is invalid.');

    try {
      const snapshot = await getCardSnapshot(sql, userId);
      const version = getBinderSnapshotVersion(snapshot);
      if (cursor && !sameCursorSnapshot(cursor, version)) {
        return apiError(409, 'CURSOR_STALE', 'The binder changed after this cursor was created.');
      }
      if (
        cursor
        && (
          cursor.binderId !== binderId.toLowerCase()
          || cursor.language !== (language ?? null)
          || cursor.q !== normalizedQ
        )
      ) {
        return apiError(409, 'CURSOR_STALE', 'The binder filters changed after this cursor was created.');
      }

      const detail = getBinderDetail(snapshot.state, binderId, { language, query: rawQ });
      const page = detail.cards.slice(pageOffset, pageOffset + limit + 1);
      const hasMore = page.length > limit;
      const data = page.slice(0, limit);

      return apiResponse({ binder: detail.binder, cards: data }, 200, {
        limit,
        total: detail.cards.length,
        nextCursor: hasMore
          ? encodeApiCursor({
            snapshot: version,
            offset: pageOffset + limit,
            binderId: binderId.toLowerCase(),
            language: language ?? null,
            q: normalizedQ,
          })
          : null,
        snapshot: version,
      });
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

async function patchBinder(request: NextRequest, routeContext: RouteContext): Promise<Response> {
  const { binderId } = await routeContext.params;
  return runPublicApi(request, '/api/v1/binders/:binderId', 'write', undefined, async ({ sql, userId, keyId }) => {
    const body = await readJsonObject<Record<string, unknown>>(request, 8_192);
    if (!body) return apiQueryError('A JSON object is required.');
    try {
      const result = await updateBinder(sql, userId, keyId, binderId, {
        name: body.name,
        description: body.description,
      });
      return apiResponse(result, 200);
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

async function removeBinder(request: NextRequest, routeContext: RouteContext): Promise<Response> {
  const { binderId } = await routeContext.params;
  return runPublicApi(request, '/api/v1/binders/:binderId', 'write', undefined, async ({ sql, userId, keyId }) => {
    const body = await readJsonObject<Record<string, unknown>>(request, 2048);
    if (!body) return apiQueryError('A JSON object is required.');
    try {
      return apiResponse(await deleteBinder(sql, userId, keyId, binderId, body.confirm, body.expectedSnapshot));
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

export const GET = withObservedRouteHandler('/api/v1/binders/:binderId', 'api', getBinder);
export const PATCH = withObservedRouteHandler('/api/v1/binders/:binderId', 'api', patchBinder);
export const DELETE = withObservedRouteHandler('/api/v1/binders/:binderId', 'api', removeBinder);
