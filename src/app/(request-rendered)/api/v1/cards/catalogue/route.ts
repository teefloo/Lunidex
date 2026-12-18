import type { NextRequest } from 'next/server';
import { DEFAULT_TCG_CARD_LANGUAGE, normalizeTCGCardLanguage } from '@primedex/core/lib/tcg-language';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { searchCards } from '@/lib/api/tcg';
import { apiError, apiResponse, parsePageSize, runPublicApi } from '@/lib/public-api';
import { apiQueryError } from '@/lib/public-api-route';
import { publicCardProjection } from '@/lib/public-api-tcg';

async function getCatalogue(request: NextRequest): Promise<Response> {
  return runPublicApi(request, '/api/v1/cards/catalogue', 'read', 'cards', async () => {
    const params = request.nextUrl.searchParams;
    const q = params.get('q')?.trim() ?? '';
    const setId = params.get('setId')?.trim().toLowerCase() ?? '';
    const rawLanguage = params.get('language');
    const language = rawLanguage === null ? DEFAULT_TCG_CARD_LANGUAGE : normalizeTCGCardLanguage(rawLanguage);
    const page = parsePageSize(params.get('page'), 1, 100);
    const limit = parsePageSize(params.get('limit'), 24, 50);
    if ((!q && !setId) || q.length > 150 || (setId && !/^[a-z0-9][a-z0-9._-]{0,127}$/.test(setId))) {
      return apiQueryError('Provide a card name (q, at most 150 characters) or a valid setId.');
    }
    if (!language || page === null || limit === null) {
      return apiQueryError('Use a supported TCG language, page 1 to 100, and limit 1 to 50.');
    }

    try {
      const results = await searchCards(
        { ...(q ? { searchTerm: q } : {}), ...(setId ? { selectedSet: setId } : {}) },
        language, page, limit, undefined, undefined, undefined, false,
        { allowEnglishFallback: false, hydrateVisualMetadata: false },
      );
      return apiResponse(results.cards.map(publicCardProjection), 200, { page, limit, hasMore: results.hasMore });
    } catch {
      return apiError(502, 'CARD_DATA_UNAVAILABLE', 'The card catalogue could not be searched.');
    }
  });
}

export const GET = withObservedRouteHandler('/api/v1/cards/catalogue', 'api', getCatalogue);
