import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const capturedImages: Array<{
  src: string;
  alt: string;
  sizes?: string;
  unoptimized?: boolean;
}> = [];

vi.mock('next/image', () => ({
  default: (props: { src: string; alt: string; sizes?: string; unoptimized?: boolean }) => {
    capturedImages.push(props);
    return createElement('img', {
      src: props.src,
      alt: props.alt,
      sizes: props.sizes,
      'data-unoptimized': String(Boolean(props.unoptimized)),
    });
  },
}));

vi.mock('next/link', () => ({
  default: ({ href, className, children }: { href: string; className?: string; children?: ReactNode }) =>
    createElement('a', { href, className }, children),
}));

vi.mock('@/lib/server-i18n', () => ({
  getServerTForLanguage: () => (key: string, options?: { name?: string }) => (
    options?.name ? `${key}:${options.name}` : key
  ),
}));

import HomePokedexPreview from './HomePokedexPreview';
import HomeTeamPreview from './HomeTeamPreview';

describe('Home preview images', () => {
  it('renders HomePokedexPreview with an unoptimized static WebP thumbnail', async () => {
    capturedImages.length = 0;
    const element = await HomePokedexPreview({ language: 'fr' });
    const html = renderToStaticMarkup(element);

    expect(html).not.toContain('/_next/image');
    expect(capturedImages).toHaveLength(1);
    expect(capturedImages[0]?.src).toMatch(/^\/images\/pokemon-thumbs\/25-224\.[0-9a-f]{8}\.webp$/);
    expect(capturedImages[0]?.unoptimized).toBe(true);
    expect(capturedImages[0]?.alt).toBe('pokemon.artwork:Pikachu');
    expect(capturedImages[0]?.sizes).toBe('(max-width: 767px) 60vw, 24rem');
  });

  it('renders HomeTeamPreview with unoptimized static WebP thumbnails for all 6 slots', async () => {
    capturedImages.length = 0;
    const element = await HomeTeamPreview({ language: 'en' });
    const html = renderToStaticMarkup(element);

    expect(html).not.toContain('/_next/image');
    expect(capturedImages).toHaveLength(6);
    for (const img of capturedImages) {
      expect(img.src).toMatch(/^\/images\/pokemon-thumbs\/\d+-224\.[0-9a-f]{8}\.webp$/);
      expect(img.unoptimized).toBe(true);
      expect(img.alt).toMatch(/^pokemon\.artwork:/);
      expect(img.sizes).toBe('(max-width: 767px) 24vw, 9rem');
    }
  });
});
