/**
 * Dark Cosmic / Lunar design tokens resolved to plain sRGB hex/rgba for use
 * inside `next/og` (satori). Inspired by `public/og/lunidex-og.jpg` and kept
 * self-contained because Satori does not understand OKLCH custom properties.
 */

export const OG_SIZE = { width: 1200, height: 630 } as const;

export const OG_THEME = {
  // Dark Cosmic / Lunar tokens
  bgDeep: '#060A1B',
  bgMid: '#0A1332',
  bgEdge: '#0E1B47',
  surface: 'rgba(15, 25, 62, 0.76)',
  surfaceStrong: 'rgba(20, 34, 82, 0.90)',
  surfacePedestal: 'rgba(255, 255, 255, 0.08)',
  border: 'rgba(165, 190, 255, 0.18)',
  borderStrong: 'rgba(196, 212, 255, 0.30)',
  primary: '#A5B4FC',
  primaryBright: '#C4B5FD',
  primarySolid: '#6366F1',
  primarySoft: 'rgba(129, 140, 248, 0.20)',
  primaryBorder: 'rgba(165, 180, 252, 0.34)',
  text: '#F8FAFF',
  textSecondary: '#B8C7E8',
  textMuted: '#8397C2',
  positive: '#34D399',
  positiveSoft: 'rgba(52, 211, 153, 0.16)',
  positiveBorder: 'rgba(52, 211, 153, 0.38)',
  negative: '#FB7185',
  negativeSoft: 'rgba(251, 113, 133, 0.16)',
  negativeBorder: 'rgba(251, 113, 133, 0.38)',
  warning: '#FBBF24',
  warningSoft: 'rgba(251, 191, 36, 0.16)',
  warningBorder: 'rgba(251, 191, 36, 0.38)',

  // Compatibility tokens mapped to Dark Cosmic for routes pending Step 3 redesign
  canvas: '#060A1B',
  surfaceMuted: 'rgba(15, 25, 62, 0.60)',
  primaryInk: '#EDE9FE',

  // Legacy compatibility aliases
  background: '#060A1B',
  backgroundAccent: '#0E1B47',
  shadow: 'rgba(0, 0, 0, 0.45)',
  accent: '#6366F1',
  textDim: '#8397C2',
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
  if (score > 70) return '#34D399';
  if (score > 40) return '#FBBF24';
  return '#FB7185';
}

/** Convert a 3- or 6-digit hex colour into an `rgba()` string for dynamic glows. */
export function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.trim().replace(/^#/, '');
  const expanded = cleaned.length === 3
    ? cleaned.split('').map((ch) => ch + ch).join('')
    : cleaned;

  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    const safeAlpha = Math.max(0, Math.min(1, alpha));
    return `rgba(99, 102, 241, ${safeAlpha})`;
  }

  const r = Number.parseInt(expanded.slice(0, 2), 16);
  const g = Number.parseInt(expanded.slice(2, 4), 16);
  const b = Number.parseInt(expanded.slice(4, 6), 16);
  const safeAlpha = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
}
