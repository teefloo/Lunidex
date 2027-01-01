import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getNextPokemonArtworkSource,
  getOfficialArtworkSpeciesId,
  getOfficialArtworkUrl,
  getPokemonStaticThumbOrFallback,
  getStaticPokemonThumbUrl,
  isPokeApiSpriteUrl,
  isStaticPokemonThumbUrl,
  shouldOptimizePokemonArtwork,
} from './pokemon-artwork';
import {
  POKEMON_THUMB_FILENAMES,
  POKEMON_THUMB_HASH_BY_ID,
  POKEMON_THUMB_SIZE,
  getPokemonThumbFilename,
} from './pokemon-thumb-manifest';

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

  it('resolves content-hashed static WebP thumbnails for species 1..1025 only', () => {
    for (const id of [1, 25, 48, 49, 150, 1025]) {
      const hash = POKEMON_THUMB_HASH_BY_ID[id];
      expect(hash).toMatch(/^[0-9a-f]{8}$/);
      const expected = `/images/pokemon-thumbs/${id}-${POKEMON_THUMB_SIZE}.${hash}.webp`;
      expect(getStaticPokemonThumbUrl(id)).toBe(expected);
      expect(isStaticPokemonThumbUrl(expected)).toBe(true);
    }

    expect(getStaticPokemonThumbUrl(0)).toBeNull();
    expect(getStaticPokemonThumbUrl(1026)).toBeNull();
    expect(getStaticPokemonThumbUrl(10034)).toBeNull();
    expect(isStaticPokemonThumbUrl('/images/pokemon-thumbs/25-224.webp')).toBe(true);
    expect(isStaticPokemonThumbUrl('/official-artwork/25.png')).toBe(false);
  });

  it('skips Next.js image optimization for static WebP thumbnails and PokéAPI sprite fallbacks', () => {
    const thumb = getStaticPokemonThumbUrl(25);
    const official = getOfficialArtworkUrl(25);
    const animated = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/25.gif';

    expect(thumb).not.toBeNull();
    expect(isPokeApiSpriteUrl(official)).toBe(true);
    expect(isPokeApiSpriteUrl(animated)).toBe(true);
    expect(isPokeApiSpriteUrl(thumb!)).toBe(false);
    expect(isPokeApiSpriteUrl('/official-artwork/25.png')).toBe(false);
    expect(shouldOptimizePokemonArtwork(thumb!, animated, false)).toBe(false);
    expect(shouldOptimizePokemonArtwork(official, animated, false)).toBe(false);
    expect(shouldOptimizePokemonArtwork('/official-artwork/25.png', animated, false)).toBe(true);
    expect(getNextPokemonArtworkSource([thumb, official], [thumb!])).toBe(official);
    expect(getNextPokemonArtworkSource([animated, thumb, official], [])).toBe(animated);
  });

  it('resolves static WebP thumbs or falls back directly to PokéAPI official artwork for forms', () => {
    expect(getPokemonStaticThumbOrFallback(25)).toBe(getStaticPokemonThumbUrl(25));
    expect(getPokemonStaticThumbOrFallback(10268)).toBe(getStaticPokemonThumbUrl(1008));
    expect(getPokemonStaticThumbOrFallback(10271)).toBe(getStaticPokemonThumbUrl(1008));
    expect(getPokemonStaticThumbOrFallback(10034)).toBe(getOfficialArtworkUrl(10034));
    expect(getPokemonStaticThumbOrFallback(1026)).toBe(getOfficialArtworkUrl(1026));
  });

  it('maintains manifest integrity across all 1025 species assets', async () => {
    const keys = Object.keys(POKEMON_THUMB_HASH_BY_ID).map(Number).sort((a, b) => a - b);
    expect(keys).toHaveLength(1025);
    expect(keys[0]).toBe(1);
    expect(keys[keys.length - 1]).toBe(1025);
    expect(POKEMON_THUMB_FILENAMES.size).toBe(1025);

    const thumbsDir = path.join(process.cwd(), 'assets', 'pokemon-thumbs');
    for (let id = 1; id <= 1025; id += 1) {
      const filename = getPokemonThumbFilename(id);
      expect(filename).not.toBeNull();
      const expectedHash = POKEMON_THUMB_HASH_BY_ID[id];
      const bytes = await readFile(path.join(thumbsDir, filename!));
      const actualHash = createHash('sha256').update(bytes).digest('hex').slice(0, 8);
      expect(actualHash).toBe(expectedHash);
    }
  });
});
