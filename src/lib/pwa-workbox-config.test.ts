import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  API_AND_AUTH_NETWORK_ONLY_PATTERN,
  isEligiblePageDocumentPath,
  isSameOriginApiOrAuthPath,
  NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN,
} from '../../scripts/pwa/workbox-config';

describe('NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN', () => {
  it('excludes only Next app modal chunks from the Workbox precache', () => {
    // Workbox evaluates exclude patterns against webpack asset names before
    // next-pwa turns them into public URLs.
    expect(NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN.test(
      'static/chunks/app/@modal/(.)tcg/cards/[id]/page-b48f8a345e3a4fe2.js',
    )).toBe(true);
    expect(NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN.test(
      'static/chunks/app/@modal/[...catchAll]/page-b8234862677ad939.js',
    )).toBe(true);
    expect(NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN.test(
      '/_next/static/chunks/app/@modal/%5B...catchAll%5D/page-b8234862677ad939.js',
    )).toBe(true);
    expect(NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN.test(
      '/_next/static/chunks/app/@modal/(.)tcg/cards/%5Bid%5D/page-b48f8a345e3a4fe2.js',
    )).toBe(true);
    expect(NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN.test(
      'static/chunks/app/(request-rendered)/@modal/(.)tcg/cards/[id]/page-b48f8a345e3a4fe2.js',
    )).toBe(true);
    expect(NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN.test(
      '/_next/static/chunks/app/(request-rendered)/@modal/%5B...catchAll%5D/page-b8234862677ad939.js',
    )).toBe(true);
    expect(NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN.test(
      '/_next/static/chunks/app/%28request-rendered%29/@modal/%5B...catchAll%5D/page-b8234862677ad939.js',
    )).toBe(true);
    expect(NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN.test(
      'static/chunks/app/pokedex/page-1234.js',
    )).toBe(false);
    expect(NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN.test(
      '/_next/static/chunks/app/pokedex/page-1234.js',
    )).toBe(false);
    expect(NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN.test(
      'static/chunks/app/(request-rendered)/pokemon/page-1234.js',
    )).toBe(false);
    expect(NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN.test(
      'static/chunks/app/(layout)/@modal/page-1234.js',
    )).toBe(false);
    expect(NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN.test(
      'static/chunks/pages/@modal/page-1234.js',
    )).toBe(false);
  });
});

describe('Workbox API and auth NetworkOnly routing', () => {
  it('matches /api/* and /auth/* routes for NetworkOnly and excludes them from pages-v5', () => {
    const protectedPaths = [
      '/api/user-state',
      '/api/auth/get-session',
      '/api/account',
      '/fr/api/user-state',
      '/en/api/auth/get-session',
      '/auth/signin',
      '/fr/auth/callback',
    ];

    for (const pathname of protectedPaths) {
      expect(isSameOriginApiOrAuthPath(pathname)).toBe(true);
      expect(isEligiblePageDocumentPath(pathname)).toBe(false);
    }

    expect(API_AND_AUTH_NETWORK_ONLY_PATTERN.test('/api/user-state')).toBe(true);
    expect(API_AND_AUTH_NETWORK_ONLY_PATTERN.test('/auth/login')).toBe(true);
    expect(API_AND_AUTH_NETWORK_ONLY_PATTERN.test('/pokedex')).toBe(false);
    expect(isSameOriginApiOrAuthPath('/pokedex')).toBe(false);
    expect(isEligiblePageDocumentPath('/pokedex')).toBe(true);
    expect(isEligiblePageDocumentPath('/fr/tcg/showcase/abc')).toBe(false);
    expect(isEligiblePageDocumentPath('/offline')).toBe(false);
  });

  it('places the NetworkOnly rule first in next.config.ts runtimeCaching', () => {
    const nextConfigSource = readFileSync(resolve(process.cwd(), 'next.config.ts'), 'utf8');
    const runtimeCachingStart = nextConfigSource.indexOf('runtimeCaching: [');
    expect(runtimeCachingStart).toBeGreaterThan(-1);

    const firstHandlerIndex = nextConfigSource.indexOf('handler:', runtimeCachingStart);
    expect(firstHandlerIndex).toBeGreaterThan(-1);

    const firstRuleSnippet = nextConfigSource.slice(runtimeCachingStart, firstHandlerIndex + 30);
    expect(firstRuleSnippet).toContain('handler: "NetworkOnly"');
    expect(firstRuleSnippet).toContain('/^\\/(?:api|auth)(?:\\/|$)/i');
  });
});
