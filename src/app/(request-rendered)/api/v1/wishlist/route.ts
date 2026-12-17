import type { NextRequest } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { apiError, apiResponse, decodeApiCursor, encodeApiCursor, parsePageSize, runPublicApi, sha256 } from '@/lib/public-api';
import { listWishlist } from '@/lib/public-api-card-lists';
import { apiQueryError, cursorOffset, sameCursorSnapshot } from '@/lib/public-api-route';
import { getCardSnapshot } from '@/lib/public-api-tcg';

async function getWishlist(request: NextRequest): Promise<Response> {
  return runPublicApi(request, '/api/v1/wishlist', 'read', undefined, async ({ sql, userId }) => {
    const query = request.nextUrl.searchParams;
    const limit = parsePageSize(query.get('limit'));
    const cursorText = query.get('cursor');
    const cursor = decodeApiCursor(cursorText);
    const offset = cursorOffset(cursor);
    if (limit === null || (cursorText && !cursor) || offset === null) {
      return apiQueryError('Provide a valid cursor and limit between 1 and 100.');
    }
    const wishlist = listWishlist((await getCardSnapshot(sql, userId)).state);
    const snapshot = sha256(JSON.stringify(['wishlist', wishlist]));
    if (cursor && !sameCursorSnapshot(cursor, snapshot)) {
      return apiError(409, 'CURSOR_STALE', 'The wishlist changed after this cursor was created.');
    }
    return apiResponse(wishlist.slice(offset, offset + limit), 200, {
      limit, total: wishlist.length,
      nextCursor: offset + limit < wishlist.length ? encodeApiCursor({ snapshot, offset: offset + limit }) : null,
    });
  });
}

export const GET = withObservedRouteHandler('/api/v1/wishlist', 'api', getWishlist);
