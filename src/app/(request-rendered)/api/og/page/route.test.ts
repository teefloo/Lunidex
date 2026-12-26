import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  loadOgFonts: vi.fn(),
  optimizeOgImageResponse: vi.fn((image: unknown) => Promise.resolve(image)),
  getOgBrandMarkDataUrl: vi.fn(),
  getServerTForLanguage: vi.fn(),
}));

vi.mock('@/lib/og/fonts', () => ({ loadOgFonts: mocks.loadOgFonts }));
vi.mock('@/lib/og/optimize-png', () => ({
  optimizeOgImageResponse: mocks.optimizeOgImageResponse,
}));
vi.mock('@/lib/og/brand-mark', () => ({
  getOgBrandMarkDataUrl: mocks.getOgBrandMarkDataUrl,
}));
vi.mock('@/lib/server-i18n', () => ({
  getServerTForLanguage: mocks.getServerTForLanguage,
}));
vi.mock('next/og', () => ({
  ImageResponse: class MockImageResponse {
    status = 200;
    headers: Headers;
    constructor(
      public readonly body: unknown,
      public readonly init: { width?: number; height?: number; headers?: Record<string, string> },
    ) {
      this.headers = new Headers(init?.headers);
    }
  },
}));

import { PUBLIC_OG_CACHE_HEADERS } from '@/lib/og/cache';
import { GET } from './route';

function requestFor(search: string): Parameters<typeof GET>[0] {
  return {
    nextUrl: new URL(`https://lunidex.app/api/og/page?${search}`),
  } as unknown as Parameters<typeof GET>[0];
}

describe('Page OG route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadOgFonts.mockResolvedValue([]);
    mocks.getOgBrandMarkDataUrl.mockResolvedValue('data:image/png;base64,AA==');
    mocks.optimizeOgImageResponse.mockImplementation((image: unknown) => Promise.resolve(image));
    mocks.getServerTForLanguage.mockReturnValue(
      (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? '',
    );
  });

  it.each(['brand', 'guide', 'tool', 'collection'] as const)(
    'returns HTTP 200 with public cache headers for variant %s',
    async (variant) => {
      const response = await GET(requestFor(`variant=${variant}&title=Test+Title&lang=fr`));

      expect(response.status).toBe(200);
      for (const [header, value] of Object.entries(PUBLIC_OG_CACHE_HEADERS)) {
        expect(response.headers.get(header)).toBe(value);
      }
      expect(mocks.getServerTForLanguage).toHaveBeenCalledWith('fr');
      expect(mocks.loadOgFonts).toHaveBeenCalledTimes(1);
    },
  );

  it('falls back gracefully on an invalid variant', async () => {
    const response = await GET(requestFor('variant=unknown&title=Fallback&lang=en'));

    expect(response.status).toBe(200);
    for (const [header, value] of Object.entries(PUBLIC_OG_CACHE_HEADERS)) {
      expect(response.headers.get(header)).toBe(value);
    }
  });
});
