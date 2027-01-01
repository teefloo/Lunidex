const OFFICIAL_ARTWORK_SPECIES_ID_BY_FORM_ID: Readonly<Record<number, number>> = {
  10268: 1008,
  10269: 1008,
  10270: 1008,
  10271: 1008,
};

const STATIC_POKEMON_THUMB_PREFIX = '/images/pokemon-thumbs/';
const STATIC_POKEMON_THUMB_SIZE = 224;
const STATIC_POKEMON_THUMB_MAX_ID = 48;
/** SHA-256 prefix (8 hex chars) over the sorted 48 sampled thumbnail names and contents. */
export const STATIC_POKEMON_THUMB_VERSION = '7ad684f7';

export function getOfficialArtworkSpeciesId(pokemonId: number): number {
  return OFFICIAL_ARTWORK_SPECIES_ID_BY_FORM_ID[pokemonId] ?? pokemonId;
}

export function getStaticPokemonThumbUrl(speciesId: number): string | null {
  if (!Number.isInteger(speciesId) || speciesId < 1 || speciesId > STATIC_POKEMON_THUMB_MAX_ID) {
    return null;
  }
  return `${STATIC_POKEMON_THUMB_PREFIX}${speciesId}-${STATIC_POKEMON_THUMB_SIZE}.webp?v=${STATIC_POKEMON_THUMB_VERSION}`;
}

export function isStaticPokemonThumbUrl(source: string): boolean {
  return source.startsWith(STATIC_POKEMON_THUMB_PREFIX);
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
  if (isStaticPokemonThumbUrl(source)) return false;
  return !(animatedSprites && source === animatedSource);
}
