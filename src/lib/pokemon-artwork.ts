import { getPokemonThumbFilename } from './pokemon-thumb-manifest';

const OFFICIAL_ARTWORK_SPECIES_ID_BY_FORM_ID: Readonly<Record<number, number>> = {
  10268: 1008,
  10269: 1008,
  10270: 1008,
  10271: 1008,
};

const STATIC_POKEMON_THUMB_PREFIX = '/images/pokemon-thumbs/';
const POKEAPI_SPRITES_PREFIX = 'https://raw.githubusercontent.com/PokeAPI/sprites/';

export function getOfficialArtworkSpeciesId(pokemonId: number): number {
  return OFFICIAL_ARTWORK_SPECIES_ID_BY_FORM_ID[pokemonId] ?? pokemonId;
}

export function getOfficialArtworkUrl(speciesId: number): string {
  return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${speciesId}.png`;
}

export function getStaticPokemonThumbUrl(speciesId: number): string | null {
  const filename = getPokemonThumbFilename(speciesId);
  return filename ? `${STATIC_POKEMON_THUMB_PREFIX}${filename}` : null;
}

export function getPokemonStaticThumbOrFallback(pokemonId: number): string {
  const speciesId = getOfficialArtworkSpeciesId(pokemonId);
  return getStaticPokemonThumbUrl(speciesId) ?? getOfficialArtworkUrl(speciesId);
}

export function isStaticPokemonThumbUrl(source: string): boolean {
  return source.startsWith(STATIC_POKEMON_THUMB_PREFIX);
}

export function isPokeApiSpriteUrl(source: string): boolean {
  return source.startsWith(POKEAPI_SPRITES_PREFIX);
}

export function getNextPokemonArtworkSource(
  candidates: readonly (string | null | undefined)[],
  failedSources: readonly string[],
): string | undefined {
  const failed = new Set(failedSources);
  return candidates.find((source): source is string => (
    typeof source === 'string' && source.trim().length > 0 && !failed.has(source)
  ));
}

export function shouldOptimizePokemonArtwork(
  source: string,
  animatedSource: string,
  animatedSprites: boolean,
): boolean {
  if (isStaticPokemonThumbUrl(source) || isPokeApiSpriteUrl(source)) return false;
  return !(animatedSprites && source === animatedSource);
}
