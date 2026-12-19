import { NextRequest, NextResponse } from 'next/server';
import { readJsonBody, requireTrustedMutationOrigin } from '@/lib/api/route-helpers';
import { ensureAppUser, getAuthUserFromRequest } from '@/lib/auth/server';
import { isInactiveAccountError } from '@/lib/database/errors';
import { getPostgresClient } from '@/lib/database/postgres';
import { consumeRouteRateLimit } from '@/lib/rate-limit-store';
import { withObservedRouteHandler } from '@/lib/api/observed-route';

const PRICE_ALERT_RATE_LIMIT_WINDOW_MS = 60_000;

async function enforcePriceAlertRateLimit(key: string, maxRequests: number): Promise<NextResponse | null> {
  const result = await consumeRouteRateLimit(key, maxRequests, PRICE_ALERT_RATE_LIMIT_WINDOW_MS);
  if (result.allowed) return null;
  const retryAfterSeconds = Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1_000));
  return NextResponse.json(
    { error: 'Too many requests' },
    {
      status: 429,
      headers: {
        'Retry-After': String(retryAfterSeconds),
        'Cache-Control': 'private, no-store',
      },
    },
  );
}

// Price polling is intentionally paused for the public launch. The scheduled
// sender does not yet use standards-compliant web-push payload encryption.
const PRICE_ALERTS_ENABLED = false;

function unavailableResponse() {
  return NextResponse.json(
    { error: 'Price alerts are temporarily unavailable' },
    { status: 410 },
  );
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Rejects malformed ids before they are cast to uuid (which throws a 500). */
function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface CreateAlertPayload {
  card_id?: string;
  card_name?: string;
  alert_type?: string;
  threshold_usd?: number;
  threshold_eur?: number;
  currency?: string;
}

type NumericValue = number | string | null;

interface PriceAlertRow {
  id: string;
  card_id: string;
  card_name: string;
  alert_type: 'below' | 'above';
  threshold_usd: NumericValue;
  threshold_eur: NumericValue;
  currency: 'USD' | 'EUR';
  is_active: boolean;
  last_triggered_at: string | null;
  created_at: string;
}

function toPriceAlert(row: PriceAlertRow) {
  return {
    ...row,
    threshold_usd: row.threshold_usd === null ? null : Number(row.threshold_usd),
    threshold_eur: row.threshold_eur === null ? null : Number(row.threshold_eur),
  };
}

function isValidAlertType(v: unknown): v is 'below' | 'above' {
  return v === 'below' || v === 'above';
}

function isValidCurrency(v: unknown): v is 'USD' | 'EUR' {
  return v === 'USD' || v === 'EUR';
}

// ---------------------------------------------------------------------------
// GET — list user's alerts
// ---------------------------------------------------------------------------

async function getPriceAlerts(request: NextRequest) {
  if (!PRICE_ALERTS_ENABLED) return unavailableResponse();
  const sql = getPostgresClient();
  if (!sql) return NextResponse.json({ error: 'Application database unavailable' }, { status: 503 });
  const user = await getAuthUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rateLimitError = await enforcePriceAlertRateLimit(`tcg-price-alerts:get:${user.id}`, 60);
  if (rateLimitError) return rateLimitError;
  if (await ensureAppUser(sql, user) === false) {
    return NextResponse.json({ error: 'Account deletion is in progress' }, { status: 410, headers: { 'Cache-Control': 'private, no-store' } });
  }

  const rows = await sql`
    select id, card_id, card_name, alert_type, threshold_usd, threshold_eur,
      currency, is_active, last_triggered_at, created_at
    from public.tcg_price_alerts
    where user_id = ${user.id}::uuid
    order by created_at desc
  ` as PriceAlertRow[];

  return NextResponse.json(
    { alerts: rows.map(toPriceAlert) },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}

// ---------------------------------------------------------------------------
// POST — create an alert
// ---------------------------------------------------------------------------

async function postPriceAlert(request: NextRequest) {
  if (!PRICE_ALERTS_ENABLED) return unavailableResponse();
  const originError = requireTrustedMutationOrigin(request);
  if (originError) return originError;
  const sql = getPostgresClient();
  if (!sql) return NextResponse.json({ error: 'Application database unavailable' }, { status: 503 });
  const user = await getAuthUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rateLimitError = await enforcePriceAlertRateLimit(`tcg-price-alerts:post:${user.id}`, 30);
  if (rateLimitError) return rateLimitError;
  if (await ensureAppUser(sql, user) === false) {
    return NextResponse.json({ error: 'Account deletion is in progress' }, { status: 410, headers: { 'Cache-Control': 'private, no-store' } });
  }

  const payload = await readJsonBody<CreateAlertPayload>(request);

  if (
    typeof payload?.card_id !== 'string' ||
    typeof payload.card_name !== 'string' ||
    !payload.card_id ||
    !payload.card_name ||
    payload.card_id.length > 128 ||
    payload.card_name.length > 256
  ) {
    return NextResponse.json({ error: 'card_id and card_name are required' }, { status: 400 });
  }
  if (!isValidAlertType(payload.alert_type)) {
    return NextResponse.json({ error: 'alert_type must be "below" or "above"' }, { status: 400 });
  }
  const currency = isValidCurrency(payload.currency) ? payload.currency : 'USD';
  const isValidThreshold = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0;
  const hasUsdField = payload.threshold_usd !== undefined && payload.threshold_usd !== null;
  const hasEurField = payload.threshold_eur !== undefined && payload.threshold_eur !== null;
  if (hasUsdField && !isValidThreshold(payload.threshold_usd)) {
    return NextResponse.json({ error: 'threshold_usd must be a positive finite number' }, { status: 400 });
  }
  if (hasEurField && !isValidThreshold(payload.threshold_eur)) {
    return NextResponse.json({ error: 'threshold_eur must be a positive finite number' }, { status: 400 });
  }
  if (!hasUsdField && !hasEurField) {
    return NextResponse.json({ error: 'At least one threshold is required' }, { status: 400 });
  }

  let rows: PriceAlertRow[];
  try {
    rows = await sql`
      insert into public.tcg_price_alerts (
        user_id, card_id, card_name, alert_type,
        threshold_usd, threshold_eur, currency
      )
      values (
        ${user.id}::uuid, ${payload.card_id}, ${payload.card_name}, ${payload.alert_type},
        ${payload.threshold_usd ?? null}, ${payload.threshold_eur ?? null}, ${currency}
      )
      returning id, card_id, card_name, alert_type, threshold_usd, threshold_eur,
        currency, is_active, last_triggered_at, created_at
    ` as PriceAlertRow[];
  } catch (error) {
    if (isInactiveAccountError(error)) {
      return NextResponse.json({ error: 'Account deletion is in progress' }, { status: 410, headers: { 'Cache-Control': 'private, no-store' } });
    }
    return NextResponse.json({ error: 'Failed to create alert' }, { status: 500 });
  }
  const data = rows[0];
  if (!data) return NextResponse.json({ error: 'Failed to create alert' }, { status: 500 });

  return NextResponse.json({ alert: toPriceAlert(data) }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
}

// ---------------------------------------------------------------------------
// DELETE — remove an alert by id (?id=uuid)
// ---------------------------------------------------------------------------

async function deletePriceAlert(request: NextRequest) {
  if (!PRICE_ALERTS_ENABLED) return unavailableResponse();
  const originError = requireTrustedMutationOrigin(request);
  if (originError) return originError;
  const sql = getPostgresClient();
  if (!sql) return NextResponse.json({ error: 'Application database unavailable' }, { status: 503 });
  const user = await getAuthUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rateLimitError = await enforcePriceAlertRateLimit(`tcg-price-alerts:delete:${user.id}`, 30);
  if (rateLimitError) return rateLimitError;
  if (await ensureAppUser(sql, user) === false) {
    return NextResponse.json({ error: 'Account deletion is in progress' }, { status: 410, headers: { 'Cache-Control': 'private, no-store' } });
  }

  const id = request.nextUrl.searchParams.get('id');
  if (!isUuid(id)) {
    return NextResponse.json({ error: 'Missing alert id' }, { status: 400 });
  }

  await sql`
    delete from public.tcg_price_alerts
    where id = ${id}::uuid and user_id = ${user.id}::uuid
  `;

  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } });
}

// ---------------------------------------------------------------------------
// PATCH — toggle is_active on an alert
// ---------------------------------------------------------------------------

async function patchPriceAlert(request: NextRequest) {
  if (!PRICE_ALERTS_ENABLED) return unavailableResponse();
  const originError = requireTrustedMutationOrigin(request);
  if (originError) return originError;
  const sql = getPostgresClient();
  if (!sql) return NextResponse.json({ error: 'Application database unavailable' }, { status: 503 });
  const user = await getAuthUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rateLimitError = await enforcePriceAlertRateLimit(`tcg-price-alerts:patch:${user.id}`, 30);
  if (rateLimitError) return rateLimitError;
  if (await ensureAppUser(sql, user) === false) {
    return NextResponse.json({ error: 'Account deletion is in progress' }, { status: 410, headers: { 'Cache-Control': 'private, no-store' } });
  }

  const payload = await readJsonBody<{ id?: string; is_active?: boolean }>(request);
  if (!isUuid(payload?.id) || typeof payload.is_active !== 'boolean') {
    return NextResponse.json({ error: 'id and is_active are required' }, { status: 400 });
  }

  let rows: PriceAlertRow[];
  try {
    rows = await sql`
      update public.tcg_price_alerts
      set is_active = ${payload.is_active}
      where id = ${payload.id}::uuid and user_id = ${user.id}::uuid
      returning id, card_id, card_name, alert_type, threshold_usd, threshold_eur,
        currency, is_active, last_triggered_at, created_at
    ` as PriceAlertRow[];
  } catch (error) {
    if (isInactiveAccountError(error)) {
      return NextResponse.json({ error: 'Account deletion is in progress' }, { status: 410, headers: { 'Cache-Control': 'private, no-store' } });
    }
    return NextResponse.json({ error: 'Failed to update alert' }, { status: 500 });
  }
  const data = rows[0];
  if (!data) return NextResponse.json({ error: 'Alert not found' }, { status: 404 });

  return NextResponse.json({ alert: toPriceAlert(data) }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export const GET = withObservedRouteHandler('/api/tcg/price-alerts', 'tcg', getPriceAlerts);
export const POST = withObservedRouteHandler('/api/tcg/price-alerts', 'tcg', postPriceAlert);
export const DELETE = withObservedRouteHandler('/api/tcg/price-alerts', 'tcg', deletePriceAlert);
export const PATCH = withObservedRouteHandler('/api/tcg/price-alerts', 'tcg', patchPriceAlert);
