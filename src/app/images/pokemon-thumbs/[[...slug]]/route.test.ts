import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fsp from 'node:fs/promises';
import { GET, HEAD } from './route';
import { POKEMON_THUMB_HASH_BY_ID, getPokemonThumbFilename } from '@/lib/pokemon-thumb-manifest';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    stat: vi.fn(actual.stat),
    readFile: vi.fn(actual.readFile),
  };
});

afterEach(() => {
  vi.clearAllMocks();
});

function makeRequest(pathname: string, headers?: HeadersInit): Request {
  return new Request(`http://localhost:3000/images/pokemon-thumbs/${pathname}`, {
    headers,
  });
}

function makeContext(slug?: string[]) {
  return {
    params: Promise.resolve({ slug }),
  };
}

describe('GET/HEAD /images/pokemon-thumbs/[[...slug]]', () => {
  it('serves exact manifest WebP files with immutable caching and strong ETag', async () => {
    for (const id of [25, 150, 1025]) {
      const filename = getPokemonThumbFilename(id)!;
      const hash = POKEMON_THUMB_HASH_BY_ID[id];
      const res = await GET(makeRequest(filename), makeContext([filename]));

      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/webp');
      expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      expect(res.headers.get('etag')).toBe(`"${hash}"`);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');

      const body = await res.arrayBuffer();
      expect(body.byteLength).toBeGreaterThan(0);
      expect(res.headers.get('content-length')).toBe(String(body.byteLength));
    }
  });

  it('responds to HEAD with 200, empty body, and Content-Length', async () => {
    const filename = getPokemonThumbFilename(25)!;
    const hash = POKEMON_THUMB_HASH_BY_ID[25];
    const res = await HEAD(makeRequest(filename), makeContext([filename]));

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('etag')).toBe(`"${hash}"`);
    expect(Number(res.headers.get('content-length'))).toBeGreaterThan(0);
    expect((await res.arrayBuffer()).byteLength).toBe(0);
  });

  it('honors If-None-Match unless Cache-Control requests no-cache', async () => {
    const filename = getPokemonThumbFilename(25)!;
    const etag = `"${POKEMON_THUMB_HASH_BY_ID[25]}"`;

    const notModified = await GET(
      makeRequest(filename, { 'If-None-Match': etag }),
      makeContext([filename]),
    );
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get('etag')).toBe(etag);
    expect(notModified.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect((await notModified.arrayBuffer()).byteLength).toBe(0);

    const bypassed = await GET(
      makeRequest(filename, { 'If-None-Match': etag, 'Cache-Control': 'no-cache' }),
      makeContext([filename]),
    );
    expect(bypassed.status).toBe(200);
    expect((await bypassed.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });

  it('returns 404 with Cache-Control: no-store for invalid, legacy, or wrong-hash slugs', async () => {
    const invalidSlugs: (string[] | undefined)[] = [
      ['25-224.webp'],
      ['25.webp'],
      ['25-224.deadbeef.webp'],
      ['150-224.00000000.webp'],
      ['1026-224.deadbeef.webp'],
      ['25', 'extra'],
      undefined,
    ];

    for (const slug of invalidSlugs) {
      const getRes = await GET(makeRequest((slug ?? []).join('/')), makeContext(slug));
      expect(getRes.status).toBe(404);
      expect(getRes.headers.get('cache-control')).toBe('no-store');
      expect(getRes.headers.get('content-type')).toBe('text/plain; charset=utf-8');

      const headRes = await HEAD(makeRequest((slug ?? []).join('/')), makeContext(slug));
      expect(headRes.status).toBe(404);
      expect(headRes.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('returns 404 with Cache-Control: no-store instead of 304 when file is missing on disk', async () => {
    const filename = getPokemonThumbFilename(25)!;
    const etag = `"${POKEMON_THUMB_HASH_BY_ID[25]}"`;
    const enoent = Object.assign(new Error('ENOENT: no such file or directory'), {
      code: 'ENOENT',
    });

    vi.mocked(fsp.stat).mockRejectedValueOnce(enoent);
    const getRes = await GET(
      makeRequest(filename, { 'If-None-Match': etag }),
      makeContext([filename]),
    );
    expect(getRes.status).toBe(404);
    expect(getRes.headers.get('cache-control')).toBe('no-store');

    vi.mocked(fsp.stat).mockRejectedValueOnce(enoent);
    const headRes = await HEAD(
      makeRequest(filename, { 'If-None-Match': etag }),
      makeContext([filename]),
    );
    expect(headRes.status).toBe(404);
    expect(headRes.headers.get('cache-control')).toBe('no-store');
  });
});
