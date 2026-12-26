export const MAX_OG_POKEMON_NAME_LENGTH = 64;
export const MAX_OG_TCG_CARD_ID_LENGTH = 128;
export const MAX_OG_TCG_SET_ID_LENGTH = 128;
export const MAX_OG_TRAINER_NAME_LENGTH = 24;

const POKEMON_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TCG_CARD_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
// Satori's automatic fallback for these TCG rarity markers downloads a Google
// symbol font at render time. The subset endpoint rejects these standalone
// glyphs with HTTP 400, so keep the share image self-contained with an ASCII
// equivalent. This is deliberately limited to OG text; the application UI and
// the underlying rarity value retain the original symbol.
const OG_SYMBOL_REPLACEMENTS: Record<string, string> = {
  '◇': '*',
  '☆': '*',
  '✦': '*',
};

function normalizeSlug(
  value: string | null,
  maxLength: number,
  pattern: RegExp,
): string | null {
  if (typeof value !== 'string') return null;

  const normalized = value.normalize('NFKC').trim().toLowerCase();
  if (
    normalized.length === 0
    || normalized.length > maxLength
    || !pattern.test(normalized)
  ) {
    return null;
  }

  return normalized;
}

export function normalizeOgPokemonName(value: string | null): string | null {
  return normalizeSlug(value, MAX_OG_POKEMON_NAME_LENGTH, POKEMON_NAME_PATTERN);
}

export function normalizeOgTcgCardId(value: string | null): string | null {
  return normalizeSlug(value, MAX_OG_TCG_CARD_ID_LENGTH, TCG_CARD_ID_PATTERN);
}

export function normalizeOgTcgSetId(value: string | null): string | null {
  return normalizeSlug(value, MAX_OG_TCG_SET_ID_LENGTH, TCG_CARD_ID_PATTERN);
}

export function sanitizeOgText(
  value: string | null,
  fallback: string,
  maxLength: number,
): string {
  const sanitized = (value ?? '')
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/[◇☆✦]/g, (symbol) => OG_SYMBOL_REPLACEMENTS[symbol] ?? symbol)
    .trim();

  return sanitized ? Array.from(sanitized).slice(0, maxLength).join('') : fallback;
}

export function parseOgInteger(
  value: string | null,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!value?.trim()) return fallback;

  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export function normalizeOgEnum<const T extends string>(
  value: string | null,
  allowed: readonly T[],
  fallback: T,
): T {
  const normalized = value?.trim().toLowerCase();
  return allowed.includes(normalized as T) ? (normalized as T) : fallback;
}

const CJK_SCRIPT_PATTERN = /[\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff]/;

/**
 * Truncates text cleanly to at most `maxChars` Unicode code points, preferring
 * word boundaries for Latin/spaced strings and slicing cleanly for CJK or
 * unbroken tokens.
 */
export function truncateOgText(value: string, maxChars: number): string {
  const trimmed = value.trim();
  if (maxChars <= 0) return '';

  const chars = Array.from(trimmed);
  if (chars.length <= maxChars) return trimmed;
  if (maxChars === 1) return '…';

  const sliceLimit = maxChars - 1;
  const rawSlice = chars.slice(0, sliceLimit).join('');

  if (CJK_SCRIPT_PATTERN.test(rawSlice) || !rawSlice.includes(' ')) {
    return `${rawSlice.trimEnd()}…`;
  }

  const lastSpaceIndex = rawSlice.lastIndexOf(' ');
  if (lastSpaceIndex > 0 && lastSpaceIndex >= Math.floor(sliceLimit * 0.5)) {
    return `${rawSlice.slice(0, lastSpaceIndex).trimEnd()}…`;
  }

  return `${rawSlice.trimEnd()}…`;
}

const FULLWIDTH_GLYPH_PATTERN = /[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/;

/**
 * Estimates horizontal visual length in Latin-character equivalents so CJK and
 * fullwidth glyphs scale down cleanly instead of wrapping mid-word.
 */
export function computeVisualLength(text: string): number {
  let length = 0;
  for (const glyph of Array.from(text)) {
    length += FULLWIDTH_GLYPH_PATTERN.test(glyph) ? 1.85 : 1.0;
  }
  return length;
}

export function fitOgFontSize(
  text: string,
  presets: readonly { maxLen: number; size: number }[],
  fallback: number,
): number {
  const length = computeVisualLength(text);
  for (const preset of presets) {
    if (length <= preset.maxLen) return preset.size;
  }
  return fallback;
}
