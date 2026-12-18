import { NextRequest } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { apiError, apiResponse, decodeApiCursor, encodeApiCursor, hashRequestBody, parsePageSize, readJsonObject, runPublicApi } from '@/lib/public-api';
import { createDeck, listDecks } from '@/lib/public-api-decks';
import { apiQueryError, cursorOffset, publicApiRouteError, sameCursorSnapshot } from '@/lib/public-api-route';
import { getCardSnapshot } from '@/lib/public-api-tcg';

const route = '/api/v1/decks';

async function getDecks(request: NextRequest): Promise<Response> {
  return runPublicApi(request, route, 'read', undefined, async ({ sql, userId }) => {
    const query = request.nextUrl.searchParams;
    const limit = parsePageSize(query.get('limit'));
    if (limit === null) return apiQueryError('limit must be between 1 and 100.');
    const rawCursor = query.get('cursor');
    const cursor = decodeApiCursor(rawCursor);
    const offset = cursorOffset(cursor);
    if ((rawCursor !== null && !cursor) || offset === null) return apiQueryError('cursor is invalid.');
    try {
      const { state } = await getCardSnapshot(sql, userId);
      const decks = listDecks(state);
      const snapshot = hashRequestBody(decks);
      if (cursor && !sameCursorSnapshot(cursor, snapshot)) {
        return apiError(409, 'CURSOR_STALE', 'The deck list changed after this cursor was created.');
      }
      const nextOffset = offset + limit;
      return apiResponse(decks.slice(offset, nextOffset), 200, {
        limit, total: decks.length, snapshot,
        nextCursor: nextOffset < decks.length ? encodeApiCursor({ snapshot, offset: nextOffset }) : null,
      });
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

async function postDeck(request: NextRequest): Promise<Response> {
  return runPublicApi(request, route, 'write', undefined, async ({ sql, userId, keyId }) => {
    const body = await readJsonObject(request, 2_048);
    if (!body) return apiQueryError('A JSON object is required.');
    try {
      return apiResponse(await createDeck(sql, userId, keyId, body.name), 201);
    } catch (error) {
      return publicApiRouteError(error);
    }
  });
}

export const GET = withObservedRouteHandler(route, 'api', getDecks);
export const POST = withObservedRouteHandler(route, 'api', postDeck);
