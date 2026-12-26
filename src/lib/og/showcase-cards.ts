import { loadLocalPublicImageDataUrl } from '@/lib/og/assets';

export interface OgShowcaseCards {
  left: string;
  center: string;
  right: string;
}

let showcaseCardsPromise: Promise<OgShowcaseCards> | null = null;

async function readShowcaseCards(): Promise<OgShowcaseCards> {
  const [left, center, right] = await Promise.all([
    loadLocalPublicImageDataUrl('/tcg-showcase/sv03.5-199.webp'),
    loadLocalPublicImageDataUrl('/tcg-showcase/swsh7-215.webp'),
    loadLocalPublicImageDataUrl('/tcg-showcase/sv03.5-200.webp'),
  ]);

  return { left, center, right };
}

/**
 * Loads and caches the three featured TCG showcase card artworks as Satori-safe
 * data URIs for reuse inside Dark Cosmic OG compositions.
 */
export function loadOgShowcaseCards(): Promise<OgShowcaseCards> {
  if (!showcaseCardsPromise) {
    showcaseCardsPromise = readShowcaseCards();
  }
  return showcaseCardsPromise;
}
