import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { config, proxy } from './proxy';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('public localized proxy responses', () => {
  it.each(['en', 'fr', 'es', 'de', 'it', 'ja', 'ko', 'zh'] as const)(
    'keeps the localized homepage on the locale-aware static route for %s',
    async (locale) => {
      const response = await proxy(new NextRequest(`https://lunidex.test/${locale}`, {
        headers: { accept: 'text/html', 'user-agent': 'Mozilla/5.0' },
      }));

      expect(response.status).toBe(200);
      expect(response.headers.get('x-middleware-request-x-primedex-static-localized-route')).toBe('home');
      expect(response.headers.get('x-middleware-request-x-primedex-lang')).toBe(locale);
      expect(response.headers.get('set-cookie')).toBeNull();
    },
  );

  it.each(['', '?tcgLang=fr'])('forwards a full TCG card document to the dynamic detail route (%s)', async (query) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));

    const response = await proxy(new NextRequest(`https://lunidex.test/en/tcg/cards/lxd-oom-card-1${query}`, {
      headers: { accept: 'text/html' },
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(response.headers.get('x-middleware-request-x-primedex-static-localized-route')).toBeNull();
    expect(response.headers.get('x-middleware-request-x-primedex-tcg-language')).toBeNull();
    expect(response.headers.get('x-middleware-request-x-primedex-lang')).toBe('en');
  });

  it('routes non-Flight card requests without Accept through the dynamic detail route', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const response = await proxy(new NextRequest('https://lunidex.test/en/tcg/cards/lxd-oom-card-no-accept?tcgLang=ja'));

    expect(response.status).toBe(200);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://api.tcgdex.net/v2/ja/cards/lxd-oom-card-no-accept',
    ]);
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(response.headers.get('x-middleware-request-x-primedex-static-localized-route')).toBeNull();
    expect(response.headers.get('x-middleware-request-x-primedex-tcg-language')).toBeNull();
    expect(response.headers.get('x-middleware-request-x-primedex-lang')).toBe('en');
  });

  it.each([429, 503])('does not probe English after a transient localized card %i response', async (status) => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status }));
    const response = await proxy(new NextRequest(`https://lunidex.test/en/tcg/cards/lxd-probe-transient-${status}?tcgLang=fr`, {
      headers: { accept: 'text/html' },
    }));

    expect(response.status).toBe(200);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `https://api.tcgdex.net/v2/fr/cards/lxd-probe-transient-${status}`,
    ]);
  });

  it('checks English after a confirmed localized card 404', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const response = await proxy(new NextRequest('https://lunidex.test/en/tcg/cards/lxd-probe-localized-404?tcgLang=fr', {
      headers: { accept: 'text/html' },
    }));

    expect(response.status).toBe(200);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://api.tcgdex.net/v2/fr/cards/lxd-probe-localized-404',
      'https://api.tcgdex.net/v2/en/cards/lxd-probe-localized-404',
    ]);
  });

  it('routes card HEAD requests without Accept through the dynamic detail route', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const response = await proxy(new NextRequest('https://lunidex.test/en/tcg/cards/lxd-oom-card-head', {
      method: 'HEAD',
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-request-x-primedex-static-localized-route')).toBeNull();
    expect(response.headers.get('x-middleware-request-x-primedex-lang')).toBe('en');
  });

  it('keeps TCG card client navigations on the existing intercepted route', async () => {
    const response = await proxy(new NextRequest('https://lunidex.test/en/tcg/cards/lxd-oom-card-1?tcgLang=fr', {
      headers: { rsc: '1', accept: 'text/x-component', 'user-agent': 'Mozilla/5.0' },
    }));

    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(response.headers.get('x-middleware-request-x-primedex-static-localized-route')).toBeNull();
  });

  it('recognizes standalone Flight requests by Accept when Next strips its internal RSC header', async () => {
    const response = await proxy(new NextRequest('https://lunidex.test/en/tcg/cards/lxd-oom-card-flight-accept', {
      headers: { accept: 'text/x-component', 'user-agent': 'Mozilla/5.0' },
    }));

    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(response.headers.get('x-middleware-request-x-primedex-static-localized-route')).toBeNull();
  });

  it.each(['Googlebot/2.1', 'Lightpanda/1.0', 'Mozilla/5.0 HeadlessChrome/126.0']) (
    'drops automated card Flight requests from %s before dynamic rendering',
    async (userAgent) => {
      const response = await proxy(new NextRequest('https://lunidex.test/en/tcg/cards/lxd-oom-card-flight', {
        headers: { accept: 'text/x-component', 'user-agent': userAgent },
      }));

      expect(response.status).toBe(204);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(response.headers.get('x-middleware-next')).toBeNull();
    },
  );

  it('keeps automated card HTML documents crawlable through the dynamic detail route', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const response = await proxy(new NextRequest('https://lunidex.test/en/tcg/cards/lxd-oom-card-crawler-html', {
      headers: { accept: 'text/html', 'user-agent': 'Googlebot/2.1' },
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-request-x-primedex-static-localized-route')).toBeNull();
    expect(response.headers.get('x-middleware-request-x-primedex-lang')).toBe('en');
  });

  it('keeps localized Pokedex paths on the locale-aware static route and forwards returnCount', async () => {
    const response = await proxy(new NextRequest('https://lunidex.test/fr/pokedex?returnCount=40', {
      headers: { accept: 'text/html', 'user-agent': 'Mozilla/5.0' },
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-request-x-primedex-static-localized-route')).toBe('pokedex');
    expect(response.headers.get('x-middleware-request-x-primedex-lang')).toBe('fr');
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('does not let client supplied static route markers bypass normal locale routing', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const response = await proxy(new NextRequest('https://lunidex.test/fr/pokemon/static-marker-spoof-test', {
      headers: {
        accept: 'text/html',
        'x-primedex-static-pokedex-route': '1',
        'x-primedex-static-localized-route': 'home',
      },
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-request-x-primedex-static-localized-route')).toBeNull();
  });

  it('does not attach a locale preference cookie to a public localized page', async () => {
    const response = await proxy(new NextRequest('https://lunidex.test/fr/tcg', {
      headers: { accept: 'text/html', 'user-agent': 'Mozilla/5.0' },
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('returns a hard 404 for confirmed missing public resources', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }));

    const response = await proxy(new NextRequest('https://lunidex.test/fr/pokemon/not-a-real-pokemon', {
      headers: { accept: 'text/html', 'user-agent': 'ClaudeBot/1.0' },
    }));

    expect(response.status).toBe(404);
  });

  it.each([
    '/.config/aichat/config.yaml',
    '/.claude/settings.local.json',
    '/.env.production.local',
    '/.env.txt',
    '/.dockercfg',
    '/config/parameters.yml',
    '/fr/.env.production.local',
  ])('returns a cacheable 404 for known secret/configuration probes at %s before rendering', async (path) => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    const response = await proxy(new NextRequest(`https://lunidex.test${path}`, {
      headers: { accept: 'text/html' },
    }));

    expect(response.status).toBe(404);
    expect(response.headers.get('Cache-Control')).toContain('s-maxage=3600');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not treat the ACME well-known path as a scanner probe', async () => {
    const response = await proxy(new NextRequest('https://lunidex.test/.well-known/acme-challenge/example-token'));

    expect(response.status).toBe(308);
    expect(response.headers.get('Cache-Control')).toBeNull();
  });

  it('logs only an allowlisted route family and method during the active heap diagnostic window', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('LUNIDEX_HEAP_SAMPLER_DIAGNOSTIC', 'enabled');
    vi.stubEnv('LUNIDEX_HEAP_SAMPLER_EXPIRES_AT', '2000');
    vi.stubEnv('LUNIDEX_HEAP_SAMPLER_RUN_ID', '1234-5');
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const infoMock = vi.spyOn(console, 'info').mockImplementation(() => {});

    const response = await proxy(new NextRequest(
      'https://lunidex.test/en/tcg/cards/private-card-id?token=private-query',
      { headers: { accept: 'text/html', 'x-private-header': 'private-header-value' } },
    ));

    expect(response.status).toBe(200);
    expect(infoMock).toHaveBeenCalledOnce();
    expect(infoMock).toHaveBeenCalledWith('LUNIDEX_ROUTE_FAMILY_V1 run=1234-5 family=localized_tcg_cards method=GET');
    const loggedValues = JSON.stringify(infoMock.mock.calls);
    for (const sensitiveValue of ['private-card-id', 'private-query', 'private-header-value']) {
      expect(loggedValues).not.toContain(sensitiveValue);
    }
  });

  it.each([
    ['/en/tcg', 'localized_tcg_home'],
    ['/en/tcg/sets/private-set-id?token=private-query', 'localized_tcg_sets'],
    ['/en/tcg/collection/fr/private-set-id?token=private-query', 'localized_tcg_collection'],
    ['/en/tcg/sealed/market/private-product-id?token=private-query', 'localized_tcg_sealed'],
    ['/en/tcg/illustrators/private-artist?token=private-query', 'localized_tcg_illustrators'],
    ['/en/tcg/pull-rates/private-study?token=private-query', 'localized_tcg_other'],
  ])('records only the fixed TCG route family for %s', async (path, family) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('LUNIDEX_HEAP_SAMPLER_DIAGNOSTIC', 'enabled');
    vi.stubEnv('LUNIDEX_HEAP_SAMPLER_EXPIRES_AT', '2000');
    vi.stubEnv('LUNIDEX_HEAP_SAMPLER_RUN_ID', '1234-5');
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const infoMock = vi.spyOn(console, 'info').mockImplementation(() => {});

    const response = await proxy(new NextRequest(`https://lunidex.test${path}`, {
      headers: { accept: 'text/html' },
    }));

    expect(response.status).toBe(200);
    expect(infoMock).toHaveBeenCalledOnce();
    expect(infoMock).toHaveBeenCalledWith(
      `LUNIDEX_ROUTE_FAMILY_V1 run=1234-5 family=${family} method=GET`,
    );
    const loggedValues = JSON.stringify(infoMock.mock.calls);
    for (const sensitiveValue of ['private-set-id', 'private-product-id', 'private-artist', 'private-study', 'private-query']) {
      expect(loggedValues).not.toContain(sensitiveValue);
    }
  });

  it.each([
    { nodeEnv: 'test', enabled: 'enabled', expires: '2000', runId: '1234-5' },
    { nodeEnv: 'production', enabled: 'enabled', expires: '1000', runId: '1234-5' },
    { nodeEnv: 'production', enabled: 'enabled', expires: '2000', runId: 'invalid-run-id' },
    { nodeEnv: 'production', enabled: 'disabled', expires: '2000', runId: '1234-5' },
  ])('does not log route families outside a valid active diagnostic window', async ({ nodeEnv, enabled, expires, runId }) => {
    vi.stubEnv('NODE_ENV', nodeEnv);
    vi.stubEnv('LUNIDEX_HEAP_SAMPLER_DIAGNOSTIC', enabled);
    vi.stubEnv('LUNIDEX_HEAP_SAMPLER_EXPIRES_AT', expires);
    vi.stubEnv('LUNIDEX_HEAP_SAMPLER_RUN_ID', runId);
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const infoMock = vi.spyOn(console, 'info').mockImplementation(() => {});

    await proxy(new NextRequest('https://lunidex.test/fr/pokedex'));

    expect(infoMock).not.toHaveBeenCalled();
  });

  it('short-circuits automated Next prefetches before rendering the page', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    const response = await proxy(new NextRequest('https://lunidex.test/fr/tcg/sets/sv10', {
      headers: {
        accept: '*/*',
        'next-router-prefetch': '1',
        'user-agent': 'Lightpanda/1.0',
      },
    }));

    expect(response.status).toBe(204);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects obvious invalid resource identifiers without an upstream probe', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    const response = await proxy(new NextRequest('https://lunidex.test/fr/tcg/cards/null', {
      headers: { accept: 'text/html', 'user-agent': 'Meta-ExternalAgent/1.0' },
    }));

    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['/en/pokemon', 'bulbasaur', 'https://pokeapi.co/api/v2/pokemon/bulbasaur'],
    ['/en/moves', 'tackle', 'https://pokeapi.co/api/v2/move/tackle'],
    ['/en/abilities', 'overgrow', 'https://pokeapi.co/api/v2/ability/overgrow'],
    ['/en/items', 'potion', 'https://pokeapi.co/api/v2/item/potion'],
    ['/en/tcg/cards', 'base1-4', 'https://api.tcgdex.net/v2/en/cards/base1-4'],
    ['/en/tcg/sets', 'base1', 'https://api.tcgdex.net/v2/en/sets/base1'],
  ])('continues probing normal resource IDs at %s', async (path, id, upstreamUrl) => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));

    const response = await proxy(new NextRequest(`https://lunidex.test${path}/${id}`, {
      headers: { accept: 'text/html' },
    }));

    expect(response.status).toBe(200);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([upstreamUrl]);
  });

  it.each([
    ['/en/items/not-a-real-item-lunidex-audit-2026', 'https://pokeapi.co/api/v2/item/not-a-real-item-lunidex-audit-2026'],
    ['/ko/tcg/sets/2024sv-2', 'https://api.tcgdex.net/v2/en/sets/2024sv-2'],
  ])('returns a hard 404 when the upstream confirms %s is missing', async (path, upstreamUrl) => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }));

    const response = await proxy(new NextRequest(`https://lunidex.test${path}`, {
      headers: { 'user-agent': 'Googlebot/2.1' },
    }));

    expect(response.status).toBe(404);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([upstreamUrl]);
  });

  it.each([
    '/en/pokemon',
    '/en/moves',
    '/en/abilities',
    '/en/items',
    '/en/tcg/cards',
    '/en/tcg/sets',
  ])('rejects resource IDs longer than 128 decoded characters at %s before probing', async (path) => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const oversizedId = 'x'.repeat(129);

    const response = await proxy(new NextRequest(`https://lunidex.test${path}/${oversizedId}`, {
      headers: { accept: 'text/html' },
    }));

    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts a 128-character percent-encoded ID and rejects a 129-character one', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const encodedBoundaryId = encodeURIComponent('あ'.repeat(128));
    const encodedOversizedId = encodeURIComponent('あ'.repeat(129));

    const acceptedResponse = await proxy(new NextRequest(
      `https://lunidex.test/en/tcg/cards/${encodedBoundaryId}`,
      { headers: { accept: 'text/html' } },
    ));
    const rejectedResponse = await proxy(new NextRequest(
      `https://lunidex.test/en/tcg/cards/${encodedOversizedId}`,
      { headers: { accept: 'text/html' } },
    ));

    expect(acceptedResponse.status).toBe(200);
    expect(rejectedResponse.status).toBe(404);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `https://api.tcgdex.net/v2/en/cards/${encodedBoundaryId}`,
    );
  });

  it('rejects oversized Flight resource identifiers before page rendering', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const oversizedId = 'x'.repeat(129);

    const response = await proxy(new NextRequest(
      `https://lunidex.test/en/pokemon/${oversizedId}`,
      { headers: { accept: 'text/x-component', rsc: '1' } },
    ));

    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stops ClaudeBot card detail requests before TCGdex probes and page rendering', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    const response = await proxy(new NextRequest('https://lunidex.test/fr/tcg/cards/base1-4', {
      headers: { accept: 'text/html', 'user-agent': 'Mozilla/5.0 (compatible; ClaudeBot/1.0)' },
    }));

    expect(response.status).toBe(403);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('also stops ClaudeBot Flight requests to card details', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    const response = await proxy(new NextRequest('https://lunidex.test/ja/tcg/cards/sv10-001', {
      headers: {
        accept: 'text/x-component',
        rsc: '1',
        'user-agent': 'claudebot/1.1',
      },
    }));

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps Claude search and user-directed bots able to open card details', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));

    const response = await proxy(new NextRequest('https://lunidex.test/fr/tcg/cards/cost-audit-searchbot-001', {
      headers: { accept: 'text/html', 'user-agent': 'Claude-SearchBot/1.0' },
    }));

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not block ClaudeBot from non-card public pages', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));

    const response = await proxy(new NextRequest('https://lunidex.test/fr/pokemon/pikachu', {
      headers: { accept: 'text/html', 'user-agent': 'ClaudeBot/1.0' },
    }));

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://pokeapi.co/api/v2/pokemon/pikachu');
  });

  it('does not treat Flight requests as document probes', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    const response = await proxy(new NextRequest('https://lunidex.test/fr/tcg/sets/sv10', {
      headers: {
        accept: '*/*',
        rsc: '1',
        'user-agent': 'Mozilla/5.0',
      },
    }));

    expect(response.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reuses a confirmed English TCG card across localized document probes', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const cardId = 'cost-audit-shared-001';

    for (const locale of ['en', 'fr', 'ja']) {
      const response = await proxy(new NextRequest(`https://lunidex.test/${locale}/tcg/cards/${cardId}`, {
        headers: { accept: 'text/html' },
      }));
      expect(response.status).toBe(200);
    }

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`https://api.tcgdex.net/v2/en/cards/${cardId}`);
  });

  it('probes TCG cards and sets in the requested data language, independent of the UI locale', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const cardId = 'cost-audit-ja-card-001';
    const setId = 'cost-audit-ja-set-001';

    const cardResponse = await proxy(new NextRequest(
      `https://lunidex.test/es/tcg/cards/${cardId}?tcgLang=ja`,
      { headers: { accept: 'text/html' } },
    ));
    const setResponse = await proxy(new NextRequest(
      `https://lunidex.test/fr/tcg/sets/${setId}?tcgLang=ja`,
      { headers: { accept: 'text/html' } },
    ));

    expect([cardResponse.status, setResponse.status]).toEqual([200, 200]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `https://api.tcgdex.net/v2/ja/cards/${cardId}`,
      `https://api.tcgdex.net/v2/ja/sets/${setId}`,
    ]);
  });

  it('defaults invalid TCG data-language queries to English', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const cardId = 'cost-audit-invalid-language-001';

    await proxy(new NextRequest(
      `https://lunidex.test/fr/tcg/cards/${cardId}?tcgLang=fr-FR`,
      { headers: { accept: 'text/html' } },
    ));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`https://api.tcgdex.net/v2/en/cards/${cardId}`);
  });

  it('learns an English fallback without concealing a regional-only Japanese card', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const fallbackId = 'cost-audit-fallback-001';
    const regionalId = 'cost-audit-regional-001';

    const french = await proxy(new NextRequest(`https://lunidex.test/fr/tcg/cards/${fallbackId}?tcgLang=fr`, {
      headers: { accept: 'text/html' },
    }));
    const german = await proxy(new NextRequest(`https://lunidex.test/de/tcg/cards/${fallbackId}`, {
      headers: { accept: 'text/html' },
    }));
    const englishMissing = await proxy(new NextRequest(`https://lunidex.test/en/tcg/cards/${regionalId}`, {
      headers: { accept: 'text/html' },
    }));
    const japanese = await proxy(new NextRequest(`https://lunidex.test/ja/tcg/cards/${regionalId}?tcgLang=ja`, {
      headers: { accept: 'text/html' },
    }));

    expect([french.status, german.status, englishMissing.status, japanese.status]).toEqual([200, 200, 404, 200]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('does not treat an upstream error as proof that a card exists in English', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const cardId = 'cost-audit-upstream-001';

    await proxy(new NextRequest(`https://lunidex.test/en/tcg/cards/${cardId}`, {
      headers: { accept: 'text/html' },
    }));
    const japanese = await proxy(new NextRequest(`https://lunidex.test/ja/tcg/cards/${cardId}?tcgLang=ja`, {
      headers: { accept: 'text/html' },
    }));

    expect(japanese.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`https://api.tcgdex.net/v2/ja/cards/${cardId}`);
  });

  it('keeps confirmed resources for 24 hours and rechecks them after that TTL', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const setId = 'cost-audit-set-001';

    await proxy(new NextRequest(`https://lunidex.test/en/tcg/sets/${setId}`, {
      headers: { accept: 'text/html' },
    }));
    await proxy(new NextRequest(`https://lunidex.test/ko/tcg/sets/${setId}`, {
      headers: { accept: 'text/html' },
    }));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    now += 24 * 60 * 60 * 1000 + 1;
    await proxy(new NextRequest(`https://lunidex.test/fr/tcg/sets/${setId}`, {
      headers: { accept: 'text/html' },
    }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retains more than 512 recent resource probes during a broad crawl', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    for (let index = 0; index < 513; index += 1) {
      await proxy(new NextRequest(`https://lunidex.test/en/items/cost-audit-item-${index}`, {
        headers: { accept: 'text/html' },
      }));
    }
    await proxy(new NextRequest('https://lunidex.test/en/items/cost-audit-item-0', {
      headers: { accept: 'text/html' },
    }));

    expect(fetchMock).toHaveBeenCalledTimes(513);
  });

  it.each([
    '/tcg-showcase/responsive/sv06-214-256.webp',
    '/tcg-showcase/sv03.5-198.webp',
    '/humans.txt',
  ])('excludes %s from the proxy matcher', (pathname) => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);
    expect(matcher.test(pathname)).toBe(false);
    expect(matcher.test('/en/pokedex')).toBe(true);
  });
});
