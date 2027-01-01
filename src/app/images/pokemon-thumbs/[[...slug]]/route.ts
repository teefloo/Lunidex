import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { POKEMON_THUMB_FILENAMES } from '@/lib/pokemon-thumb-manifest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const THUMBS_DIR = path.join(process.cwd(), 'assets', 'pokemon-thumbs');
const HASH_PATTERN = /^\d+-224\.([0-9a-f]{8})\.webp$/;

const NOT_FOUND_HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Type': 'text/plain; charset=utf-8',
};

function notFound(): NextResponse {
  return new NextResponse('Not Found', {
    status: 404,
    headers: NOT_FOUND_HEADERS,
  });
}

function resolveFilename(slug: string[] | undefined): { filename: string; etag: string } | null {
  if (!slug || slug.length !== 1) return null;
  const filename = slug[0];
  if (!POKEMON_THUMB_FILENAMES.has(filename)) return null;
  const match = filename.match(HASH_PATTERN);
  if (!match) return null;
  return { filename, etag: `"${match[1]}"` };
}

function isIfNoneMatchFresh(request: Request, etag: string): boolean {
  const cacheControl = request.headers.get('cache-control');
  if (cacheControl && /(?:^|,)\s*no-cache\s*(?:,|$)/i.test(cacheControl)) {
    return false;
  }
  const ifNoneMatch = request.headers.get('if-none-match');
  if (!ifNoneMatch) return false;
  const trimmed = ifNoneMatch.trim();
  if (trimmed === '*') return true;
  return trimmed
    .split(',')
    .map((part) => part.trim())
    .some((candidate) => candidate === etag || candidate === `W/${etag}`);
}

function buildCommonHeaders(etag: string): Record<string, string> {
  return {
    'Cache-Control': 'public, max-age=31536000, immutable',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
  };
}

type RouteContext = {
  params: Promise<{ slug?: string[] }>;
};

export async function GET(request: Request, context: RouteContext): Promise<NextResponse> {
  const { slug } = await context.params;
  const resolved = resolveFilename(slug);
  if (!resolved) return notFound();

  const filePath = path.join(THUMBS_DIR, resolved.filename);
  const commonHeaders = buildCommonHeaders(resolved.etag);
  if (isIfNoneMatchFresh(request, resolved.etag)) {
    try {
      await stat(filePath);
      return new NextResponse(null, {
        status: 304,
        headers: commonHeaders,
      });
    } catch {
      return notFound();
    }
  }

  try {
    const buffer = await readFile(filePath);
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        ...commonHeaders,
        'Content-Type': 'image/webp',
        'Content-Length': String(buffer.byteLength),
      },
    });
  } catch {
    return notFound();
  }
}

export async function HEAD(request: Request, context: RouteContext): Promise<NextResponse> {
  const { slug } = await context.params;
  const resolved = resolveFilename(slug);
  if (!resolved) {
    return new NextResponse(null, {
      status: 404,
      headers: NOT_FOUND_HEADERS,
    });
  }

  const filePath = path.join(THUMBS_DIR, resolved.filename);
  let info;
  try {
    info = await stat(filePath);
  } catch {
    return new NextResponse(null, {
      status: 404,
      headers: NOT_FOUND_HEADERS,
    });
  }

  const commonHeaders = buildCommonHeaders(resolved.etag);
  if (isIfNoneMatchFresh(request, resolved.etag)) {
    return new NextResponse(null, {
      status: 304,
      headers: commonHeaders,
    });
  }

  return new NextResponse(null, {
    status: 200,
    headers: {
      ...commonHeaders,
      'Content-Type': 'image/webp',
      'Content-Length': String(info.size),
    },
  });
}
