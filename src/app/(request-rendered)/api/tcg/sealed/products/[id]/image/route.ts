import { NextRequest, NextResponse } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';
import { getPostgresClient } from '@/lib/database/postgres';
import { ipKey, rateLimit } from '@/lib/rate-limit';
import { getSealedImageUrl } from '@/lib/tcg-sealed-server';
import { positiveId, sealedErrorResponse, unavailableResponse } from '@/lib/tcg-sealed-route';
import { sealedImageContentType } from '@/lib/tcg-sealed-image';
import { reportSentryException } from '@/lib/sentry-observability';

export const runtime = 'nodejs';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

async function readBodyWithLimit(response: Response, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const body = response.body;
  if (!body) return null;

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

async function getImage(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const sql = getPostgresClient();
  if (!sql) return unavailableResponse();
  if (!rateLimit(`tcg-sealed-image:${ipKey(request)}`, 120)) return NextResponse.json({ error: 'Too many sealed product image requests.' }, { status: 429, headers: { 'Cache-Control': 'private, no-store' } });
  const id = positiveId((await context.params).id);
  if (id === null) return NextResponse.json({ error: 'Invalid sealed product id.' }, { status: 400 });
  try {
    const candidates = await getSealedImageUrl(sql, id);
    for (const url of candidates) {
      try {
        const response = await fetch(url, {
          redirect: 'error',
          cache: 'no-store',
          headers: {
            Accept: 'image/*',
            Referer: 'https://www.cardmarket.com/',
          },
          signal: AbortSignal.timeout(8_000),
        });
        if (!response.ok) continue;
        const declaredLength = Number(response.headers.get('content-length'));
        if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) continue;
        const bytes = await readBodyWithLimit(response, MAX_IMAGE_BYTES);
        if (!bytes) continue;
        const contentType = sealedImageContentType(bytes);
        if (!contentType) continue;
        return new Response(bytes, {
          status: 200,
          headers: {
            'Content-Type': contentType,
            'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      } catch {
        // Try Cardmarket's alternate extension before returning a placeholder.
      }
    }
    return NextResponse.json({ error: 'Sealed product image unavailable.' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const response = sealedErrorResponse(error);
    if (response.status >= 500) {
      reportSentryException(error, {
        feature: 'tcg-sealed',
        route: '/api/tcg/sealed/products/:id/image',
        method: 'GET',
        operation: 'image-read',
      });
    }
    return response;
  }
}

export const GET = withObservedRouteHandler(
  '/api/tcg/sealed/products/:id/image',
  'tcg-sealed',
  getImage,
  { skipSentryResponseFailureStatuses: [500] },
);
