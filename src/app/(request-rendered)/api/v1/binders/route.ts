import { NextRequest } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import {
  apiError,
  apiResponse,
  decodeApiCursor,
  encodeApiCursor,
  parsePageSize,
  readJsonObject,
  runPublicApi,
  sha256,
} from '@/lib/public-api';
import { createBinder, listBinders } from '@/lib/public-api-binders';
import { apiQueryError, cursorOffset, publicApiRouteError, sameCursorSnapshot } from '@/lib/public-api-route';
import { getCardSnapshot } from '@/lib/public-api-tcg';

async function getBinders(request: NextRequest): Promise<Response> {
  return runPublicApi(request, '/api/v1/binders', 'read', undefined, async ({ sql, userId }) => {
    const query = request.nextUrl.searchParams;
    const limit = parsePageSize(query.get('limit'));
    if (limit === null) return apiQueryError('limit must be between 1 and 100.');
    const rawQ = query.get('q') ?? undefined;
    const normalizedQ = rawQ?.trim() || null;

    const cursorText = query.get('cursor');
    const cursor = decodeApiCursor(cursorText);
    if (cursorText && !cursor) return apiQueryError('cursor is invalid.');
    const pageOffset = cursorOffset(cursor);
    if (pageOffset === null) return apiQueryError('cursor is invalid.');

    try {
      const snapshot = await getCardSnapshot(sql, userId);
      const version = sha256(JSON.stringify([
        snapshot.updatedAt,
        snapshot.state.tcgCustomCollections,
        snapshot.state.tcgCustomCollectionCards,
      ]));
      if (cursor && !sameCursorSnapshot(cursor, version)) {
        return apiError(409, 'CURSOR_STALE', 'The binder list changed after this cursor was created.');
      }
      if (cursor && cursor.q !== normalizedQ) {
        return apiError(409, 'CURSOR_STALE', 'The binder filters changed after this cursor was created.');
      }

      const binders = listBinders(snapshot.state, { query: rawQ });
      const page = binders.slice(pageOffset, pageOffset + limit + 1);
      const hasMore = page.length > limit;
      const data = page.slice(0, limit);
      return apiResponse(data, 200, {
        limit,
        total: binders.length,
        nextCursor: hasMore
          ? encodeApiCursor({
            snapshot: version,
            offset: pageOffset + limit,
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

async function postBinder(request: NextRequest): Promise<Response> {
  return runPublicApi(request, '/api/v1/binders', 'write', undefined, async ({ sql, userId, keyId }) => {
    const body = await readJsonObject<Record<string, unknown>>(request, 8_192);
    if (!body) return apiQueryError('A JSON object is required.');
    try {
      const result = await createBinder(sql, userId, keyId, {
        name: body.name,
        description: body.description,
      });
      return apiResponse(result, 201);
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

export const GET = withObservedRouteHandler('/api/v1/binders', 'api', getBinders);
export const POST = withObservedRouteHandler('/api/v1/binders', 'api', postBinder);
