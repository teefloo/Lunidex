import { describe, expect, it } from 'vitest';
import {
  STATIC_POKEMON_THUMB_VERSION,
  getNextPokemonArtworkSource,
  getOfficialArtworkSpeciesId,
  getStaticPokemonThumbUrl,
  isStaticPokemonThumbUrl,
  shouldOptimizePokemonArtwork,
} from './pokemon-artwork';

describe('Pokémon artwork fallback selection', () => {
  it('skips failed and absent sources and selects the next available artwork', () => {
    expect(getNextPokemonArtworkSource(
      ['/form-art.png', null, '/species-art.png'],
      ['/form-art.png'],
    )).toBe('/species-art.png');
  });

  it('returns no source when every candidate has failed', () => {
    expect(getNextPokemonArtworkSource(['/form-art.png'], ['/form-art.png'])).toBeUndefined();
  });

  it('keeps animation GIFs raw while optimizing static artwork', () => {
    const animatedSource = '/other/showdown/25.gif';

    expect(shouldOptimizePokemonArtwork('/official-artwork/25.png', animatedSource, true)).toBe(true);
    expect(shouldOptimizePokemonArtwork(animatedSource, animatedSource, true)).toBe(false);
    expect(shouldOptimizePokemonArtwork(animatedSource, animatedSource, false)).toBe(true);
  });

  it('uses Miraidon species artwork for form IDs without official artwork files', () => {
    for (const formId of [10268, 10269, 10270, 10271]) {
      expect(getOfficialArtworkSpeciesId(formId)).toBe(1008);
    }

    expect(getOfficialArtworkSpeciesId(10272)).toBe(10272);
  });

  it('resolves pre-generated static WebP thumbnails only for the sampled Pokédex range', () => {
    expect(getStaticPokemonThumbUrl(1)).toBe(`/images/pokemon-thumbs/1-224.webp?v=${STATIC_POKEMON_THUMB_VERSION}`);
    expect(getStaticPokemonThumbUrl(25)).toBe(`/images/pokemon-thumbs/25-224.webp?v=${STATIC_POKEMON_THUMB_VERSION}`);
    expect(getStaticPokemonThumbUrl(48)).toBe(`/images/pokemon-thumbs/48-224.webp?v=${STATIC_POKEMON_THUMB_VERSION}`);
    expect(getStaticPokemonThumbUrl(0)).toBeNull();
    expect(getStaticPokemonThumbUrl(49)).toBeNull();
    expect(getStaticPokemonThumbUrl(150)).toBeNull();
    expect(getStaticPokemonThumbUrl(10034)).toBeNull();
    expect(isStaticPokemonThumbUrl(`/images/pokemon-thumbs/25-224.webp?v=${STATIC_POKEMON_THUMB_VERSION}`)).toBe(true);
    expect(isStaticPokemonThumbUrl('/images/pokemon-thumbs/25-224.webp')).toBe(true);
    expect(isStaticPokemonThumbUrl('/official-artwork/25.png')).toBe(false);
  });

  it('skips Next.js image optimization for static WebP thumbnails and falls back to PokéAPI on error', () => {
    const thumb = getStaticPokemonThumbUrl(25);
    const official = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/25.png';
    const animated = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/25.gif';

    expect(thumb).not.toBeNull();
    expect(shouldOptimizePokemonArtwork(thumb!, animated, false)).toBe(false);
    expect(shouldOptimizePokemonArtwork(official, animated, false)).toBe(true);
    expect(getNextPokemonArtworkSource([thumb, official], [thumb!])).toBe(official);
    expect(getNextPokemonArtworkSource([animated, thumb, official], [])).toBe(animated);
  });
});
