import { NextRequest, NextResponse } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { getPostgresClient } from '@/lib/database/postgres';
import { ipKey, rateLimit } from '@/lib/rate-limit';
import { reportSentryException } from '@/lib/sentry-observability';
import { getSealedProductsByTcgdexCardCached } from '@/lib/tcg-sealed-public-cache';

const CARD_ID_PATTERN = /^[A-Za-z0-9._-]{1,120}$/;
const SET_CODE_PATTERN = /^[A-Za-z0-9._-]{1,40}$/;
const CARD_NUMBER_PATTERN = /^[A-Za-z0-9./-]{1,20}$/;
const PUBLIC_CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=0, s-maxage=3600, stale-while-revalidate=21600',
};
const SHORT_CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=0, s-maxage=60, stale-while-revalidate=300',
};
const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };

interface RouteContext {
  params: Promise<{ id: string }>;
}

async function getCardSealedProducts(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  if (!rateLimit(`tcg-card-sealed:${ipKey(request)}`, 60)) {
    return NextResponse.json(
      { error: 'Too many requests.' },
      { status: 429, headers: NO_STORE_HEADERS },
    );
  }

  const { id } = await context.params;
  const trimmedId = id.trim();
  if (!CARD_ID_PATTERN.test(trimmedId)) {
    return NextResponse.json(
      { error: 'Invalid card identifier.' },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const rawSetCode = request.nextUrl.searchParams.get('setCode')?.trim() ?? '';
  const rawCardNumber = request.nextUrl.searchParams.get('cardNumber')?.trim() ?? '';

  if (rawSetCode && !SET_CODE_PATTERN.test(rawSetCode)) {
    return NextResponse.json(
      { error: 'Invalid setCode parameter.' },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  if (rawCardNumber && !CARD_NUMBER_PATTERN.test(rawCardNumber)) {
    return NextResponse.json(
      { error: 'Invalid cardNumber parameter.' },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const sql = getPostgresClient();
  if (!sql) {
    return NextResponse.json({ products: [] }, { status: 200, headers: SHORT_CACHE_HEADERS });
  }

  try {
    const products = await getSealedProductsByTcgdexCardCached(sql, {
      tcgdexCardId: trimmedId,
      ...(rawSetCode ? { setCode: rawSetCode } : {}),
      ...(rawCardNumber ? { cardNumber: rawCardNumber } : {}),
    });
    return NextResponse.json({ products }, { status: 200, headers: PUBLIC_CACHE_HEADERS });
  } catch (error) {
    reportSentryException(error, {
      feature: 'tcg-sealed',
      route: '/api/tcg/cards/[id]/sealed-products',
      method: 'GET',
      operation: 'card-sealed-products-read',
    });
    return NextResponse.json({ products: [] }, { status: 200, headers: SHORT_CACHE_HEADERS });
  }
}

export const GET = withObservedRouteHandler(
  '/api/tcg/cards/[id]/sealed-products',
  'tcg-sealed',
  getCardSealedProducts,
);
