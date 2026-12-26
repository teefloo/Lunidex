import { isValidElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getTCGSet: vi.fn(),
  getServerTForLanguage: vi.fn(),
  getImageCandidates: vi.fn(),
  loadImage: vi.fn(),
  loadOgFonts: vi.fn(),
  optimizeOgImageResponse: vi.fn((image: unknown) => Promise.resolve(image)),
}));

vi.mock('@/lib/api/server-cache', () => ({ getTCGSetCached: mocks.getTCGSet }));
vi.mock('@/lib/server-i18n', () => ({ getServerTForLanguage: mocks.getServerTForLanguage }));
vi.mock('@/lib/tcg-images', () => ({ getTCGSetImageCandidates: mocks.getImageCandidates }));
vi.mock('@/lib/og/assets', () => ({ loadFirstTrustedOgImageDataUrl: mocks.loadImage }));
vi.mock('@/lib/og/fonts', () => ({ loadOgFonts: mocks.loadOgFonts }));
vi.mock('@/lib/og/optimize-png', () => ({
  optimizeOgImageResponse: mocks.optimizeOgImageResponse,
}));
vi.mock('next/og', () => ({
  ImageResponse: class MockImageResponse {
    status = 200;
    constructor(public readonly body: unknown, public readonly init: unknown) {}
  },
}));

import { GET } from './route';
import { SITE_URL } from '@/lib/site';

function requestFor(search: string): Parameters<typeof GET>[0] {
  return {
    nextUrl: new URL(`https://lunidex.app/api/og/tcg-set?${search}`),
  } as unknown as Parameters<typeof GET>[0];
}

function findImageSource(node: ReactNode): string | undefined {
  if (Array.isArray(node)) {
    return node.map(findImageSource).find((src) => src !== undefined);
  }
  if (!isValidElement<{ src?: string; children?: ReactNode }>(node)) return undefined;
  if (node.type === 'img') return node.props.src;
  return findImageSource(node.props.children);
}

describe('TCG set OG route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getTCGSet.mockResolvedValue({
      id: '30th',
      name: '30th Anniversary Celebration',
      releaseDate: '2026-10-30',
      totalCards: 18,
    });
    mocks.getServerTForLanguage.mockReturnValue((key: string) => key);
    mocks.getImageCandidates.mockReturnValue(['/images/tcg-set-logos/30th-celebration-en.webp']);
    mocks.loadImage.mockResolvedValue('/images/tcg-set-logos/30th-celebration-en.webp');
    mocks.loadOgFonts.mockResolvedValue([]);
  });

  it('passes an absolute URL for a local set logo to ImageResponse', async () => {
    const response = await GET(requestFor('set=30th&lang=en'));
    const imageSource = findImageSource((response as unknown as { body: ReactNode }).body);

    expect(imageSource).toBe(new URL('/images/tcg-set-logos/30th-celebration-en.webp', SITE_URL).toString());
  });
});
