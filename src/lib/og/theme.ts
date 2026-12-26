/**
 * Field-Guide design tokens resolved to plain sRGB hex for use inside
 * `next/og` (satori). Satori does not understand the OKLCH custom properties
 * declared in `src/app/globals.css`, so the OG surfaces mirror the same
 * "Field guide for collectors" palette from `DESIGN.md`: warm paper canvas,
 * crisp ink, hairline borders, and Lunidex violet.
 */

export const OG_SIZE = { width: 1200, height: 630 } as const;

export const OG_THEME = {
  // Field-Guide tokens
  canvas: '#F7F5EF',
  surface: '#FFFFFF',
  surfaceMuted: '#EEECE6',
  border: '#DDD9CE',
  borderStrong: '#C5C0B3',
  primary: '#5140AD',
  primarySoft: '#EEEBF8',
  primaryInk: '#352B6C',
  text: '#252831',
  textSecondary: '#4E5260',
  textMuted: '#66666F',
  positive: '#157347',
  positiveSoft: '#E8F5EE',
  negative: '#B63348',
  negativeSoft: '#FCECEF',
  warning: '#A66310',
  warningSoft: '#FDF3E3',

  // Legacy compatibility aliases for OG routes pending Step 3 redesign
  background: '#F7F5EF',
  backgroundAccent: '#EEECE6',
  shadow: '#DDD9CE',
  accent: '#5140AD',
  textDim: '#66666F',
} as const;

/** Canonical Pokémon type colours (sRGB) — recognisable in social previews. */
export const OG_TYPE_COLORS: Record<string, string> = {
  normal: '#A8A77A',
  fire: '#EE8130',
  water: '#6390F0',
  electric: '#F7D02C',
  grass: '#7AC74C',
  ice: '#96D9D6',
  fighting: '#C22E28',
  poison: '#A33EA1',
  ground: '#E2BF65',
  flying: '#A98FF3',
  psychic: '#F95587',
  bug: '#A6B91A',
  rock: '#B6A136',
  ghost: '#735797',
  dragon: '#6F35FC',
  dark: '#705746',
  steel: '#B7B7CE',
  fairy: '#D685AD',
};

const LIGHT_TYPE_BADGES = new Set([
  'electric',
  'ice',
  'ground',
  'normal',
  'steel',
  'fairy',
  'grass',
  'bug',
  'flying',
]);

/** Choose high-contrast ink colour for a Pokémon type badge background. */
export function getTypeBadgeTextColor(typeName: string): string {
  return LIGHT_TYPE_BADGES.has(typeName.trim().toLowerCase()) ? '#1E2028' : '#FFFFFF';
}

/** Synergy score → status colour, matching the Team Builder thresholds. */
export function synergyColor(score: number): string {
  if (score > 70) return OG_THEME.positive;
  if (score > 40) return OG_THEME.warning;
  return OG_THEME.negative;
}
