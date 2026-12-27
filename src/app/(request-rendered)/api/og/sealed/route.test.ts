import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getPostgresClient: vi.fn(),
  getPublicSealedProductCached: vi.fn(),
  getSealedImageUrl: vi.fn(),
  loadFirstTrustedOgImageDataUrl: vi.fn(),
  loadOgFonts: vi.fn(),
  optimizeOgImageResponse: vi.fn((image: unknown) => Promise.resolve(image)),
  getOgBrandMarkDataUrl: vi.fn(),
  getServerTForLanguage: vi.fn(),
}));

vi.mock('@/lib/database/postgres', () => ({
  getPostgresClient: mocks.getPostgresClient,
}));
vi.mock('@/lib/tcg-sealed-public-cache', () => ({
  getPublicSealedProductCached: mocks.getPublicSealedProductCached,
}));
vi.mock('@/lib/tcg-sealed-server', () => ({
  getSealedImageUrl: mocks.getSealedImageUrl,
}));
vi.mock('@/lib/og/assets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/og/assets')>();
  return {
    ...actual,
    loadFirstTrustedOgImageDataUrl: mocks.loadFirstTrustedOgImageDataUrl,
  };
});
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
    nextUrl: new URL(`https://lunidex.app/api/og/sealed?${search}`),
  } as unknown as Parameters<typeof GET>[0];
}

describe('Sealed OG route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadOgFonts.mockResolvedValue([]);
    mocks.getOgBrandMarkDataUrl.mockResolvedValue('data:image/png;base64,AA==');
    mocks.optimizeOgImageResponse.mockImplementation((image: unknown) => Promise.resolve(image));
    mocks.getServerTForLanguage.mockReturnValue(
      (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? '',
    );
  });

  it('returns HTTP 200 fallback when DB is unavailable', async () => {
    mocks.getPostgresClient.mockReturnValue(null);

    const response = await GET(requestFor('id=42&lang=fr'));

    expect(response.status).toBe(200);
    for (const [header, value] of Object.entries(PUBLIC_OG_CACHE_HEADERS)) {
      expect(response.headers.get(header)).toBe(value);
    }
    expect(mocks.getPublicSealedProductCached).not.toHaveBeenCalled();
  });

  it('returns HTTP 200 fallback when product ID is invalid', async () => {
    const response = await GET(requestFor('id=invalid&lang=en'));

    expect(response.status).toBe(200);
    for (const [header, value] of Object.entries(PUBLIC_OG_CACHE_HEADERS)) {
      expect(response.headers.get(header)).toBe(value);
    }
    expect(mocks.getPostgresClient).not.toHaveBeenCalled();
  });

  it('returns HTTP 200 with public cache headers when product is found', async () => {
    const fakeSql = {};
    const tMock = vi.fn(
      (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? '',
    );
    const imageUrls = ['https://product-images.s3.cardmarket.com/52/123456/123456.png'];
    mocks.getServerTForLanguage.mockReturnValue(tMock);
    mocks.getPostgresClient.mockReturnValue(fakeSql);
    mocks.getSealedImageUrl.mockResolvedValue(imageUrls);
    mocks.loadFirstTrustedOgImageDataUrl.mockResolvedValue('data:image/png;base64,AA==');
    mocks.getPublicSealedProductCached.mockResolvedValue({
      product: {
        id: 42,
        name: 'Prismatic Evolutions Elite Trainer Box',
        categoryName: 'Elite Trainer Box',
        categoryId: 52,
        cardmarketProductId: 123456,
        expansionId: 'sv8pt5',
        imageAvailable: true,
      },
      prices: [
        { sourceAt: '2026-12-20T00:00:00.000Z', metrics: { trendCents: 6500 } },
        { sourceAt: '2026-12-25T00:00:00.000Z', metrics: { trendCents: 7200 } },
      ],
    });

    const response = await GET(requestFor('id=42&lang=fr'));

    expect(response.status).toBe(200);
    for (const [header, value] of Object.entries(PUBLIC_OG_CACHE_HEADERS)) {
      expect(response.headers.get(header)).toBe(value);
    }
    expect(mocks.getPublicSealedProductCached).toHaveBeenCalledWith(fakeSql, 42);
    expect(mocks.getSealedImageUrl).toHaveBeenCalledWith(fakeSql, 42);
    expect(mocks.loadFirstTrustedOgImageDataUrl).toHaveBeenCalledWith(imageUrls);
    expect(tMock).toHaveBeenCalledWith('tcg.sealed.public_market.latest_trend', {
      defaultValue: 'Latest trend',
    });
    expect(tMock).not.toHaveBeenCalledWith(
      'tcg.sealed.public_market.trend_price',
      expect.anything(),
    );
    expect(mocks.loadOgFonts).toHaveBeenCalledTimes(1);
  });
});
