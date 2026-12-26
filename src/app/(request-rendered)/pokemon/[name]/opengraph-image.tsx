import { ImageResponse } from 'next/og';

import { getPokemonDetailCached as getPokemonDetail } from '@/lib/api/server-cache';
import { loadDefaultOgImage } from '@/lib/og/default-image';
import { renderPokemonOgImageResponse } from '@/lib/og/render-pokemon';
import { OG_SIZE } from '@/lib/og/theme';

export const runtime = 'nodejs';
export const alt = 'Pokémon Details — Lunidex';
export const size = OG_SIZE;
export const contentType = 'image/png';

export default async function Image({ params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;

  try {
    const pokemon = await getPokemonDetail(name);
    return await renderPokemonOgImageResponse({
      pokemon,
      requestedName: name,
      lang: 'en',
      includeCacheHeaders: false,
    });
  } catch {
    const image = await loadDefaultOgImage();
    return new ImageResponse(
      // eslint-disable-next-line @next/next/no-img-element -- satori requires a raw img element.
      <img src={image} alt={alt} width={size.width} height={size.height} style={{ objectFit: 'cover' }} />,
      { ...size },
    );
  }
}
