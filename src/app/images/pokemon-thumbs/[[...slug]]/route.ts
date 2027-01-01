import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NOT_FOUND_HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Type': 'text/plain; charset=utf-8',
};

export function GET(): NextResponse {
  return new NextResponse('Not Found', {
    status: 404,
    headers: NOT_FOUND_HEADERS,
  });
}

export function HEAD(): NextResponse {
  return new NextResponse(null, {
    status: 404,
    headers: NOT_FOUND_HEADERS,
  });
}
