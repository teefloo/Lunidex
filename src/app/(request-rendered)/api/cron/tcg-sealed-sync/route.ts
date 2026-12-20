import { NextRequest, NextResponse } from 'next/server';
import { verifyCronBearerToken } from '@/lib/api/cron-auth';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { getPostgresClient } from '@/lib/database/postgres';
import { reportSentryException } from '@/lib/sentry-observability';
import { runIsolatedPokepediaSync } from '@/lib/tcg-sealed-pokepedia-server';
import { synchronizeSealedCardmarket } from '@/lib/tcg-sealed-server';

export const runtime = 'nodejs';
const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };

async function runSync(request: NextRequest): Promise<NextResponse> {
  const secret = process.env.LUNIDEX_CRON_SECRET;
  if (!secret) return NextResponse.json({ error: 'Sealed sync unavailable.' }, { status: 503, headers: NO_STORE_HEADERS });
  if (!verifyCronBearerToken(request.headers.get('authorization'), secret)) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401, headers: NO_STORE_HEADERS });
  }
  const sql = getPostgresClient();
  if (!sql) return NextResponse.json({ error: 'Application database unavailable.' }, { status: 503, headers: NO_STORE_HEADERS });
  try {
    const sync = await synchronizeSealedCardmarket(sql);
    const pokepedia = await runIsolatedPokepediaSync(sql);
    if (pokepedia.status === 'failed') {
      reportSentryException(new Error(pokepedia.error), {
        feature: 'tcg-sealed',
        route: '/api/cron/tcg-sealed-sync',
        method: 'GET',
        operation: 'sealed-pokepedia-sync',
      });
    }
    return NextResponse.json({ ok: true, sync, pokepedia }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    reportSentryException(error, {
      feature: 'tcg-sealed',
      route: '/api/cron/tcg-sealed-sync',
      method: 'GET',
      operation: 'sealed-cardmarket-sync',
    });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE_HEADERS });
  }
}

export const GET = withObservedRouteHandler('/api/cron/tcg-sealed-sync', 'tcg-sealed', runSync);
