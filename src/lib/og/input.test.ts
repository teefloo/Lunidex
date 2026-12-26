import { describe, expect, it } from 'vitest';

import {
  computeVisualLength,
  fitOgFontSize,
  sanitizeOgText,
  truncateOgText,
} from './input';

describe('OG text sanitization', () => {
  it('keeps TCG rarity markers renderable without Satori dynamic symbol fonts', () => {
    expect(sanitizeOgText('◇ ☆ ✦', 'fallback', 32)).toBe('* * *');
  });

  it('preserves ordinary localized text while removing control characters', () => {
    expect(sanitizeOgText('  Évoli\n日本語  ', 'fallback', 32)).toBe('Évoli 日本語');
  });
});

describe('OG text truncation', () => {
  it('returns the trimmed text unchanged when within the limit', () => {
    expect(truncateOgText('  Lunidex Guide  ', 20)).toBe('Lunidex Guide');
  });

  it('truncates Latin text at a word boundary with an ellipsis', () => {
    const result = truncateOgText('Complete guide to building balanced teams in Lunidex', 25);
    expect(result).toBe('Complete guide to…');
    expect(Array.from(result).length).toBeLessThanOrEqual(25);
  });

  it('slices CJK text cleanly by Unicode character with an ellipsis', () => {
    const result = truncateOgText('ポケモンの図鑑とカードコレクションを管理するツール', 10);
    expect(result).toBe('ポケモンの図鑑とカ…');
    expect(Array.from(result).length).toBe(10);
  });
});

describe('OG visual length calculation', () => {
  it('weights ASCII glyphs as 1.0 and returns 0 for empty strings', () => {
    expect(computeVisualLength('')).toBe(0);
    expect(computeVisualLength('Pikachu')).toBe(7);
  });

  it('weights CJK and fullwidth glyphs as 1.85', () => {
    expect(computeVisualLength('ポケモンカードコレクション')).toBeCloseTo(13 * 1.85);
    expect(computeVisualLength('ＡＢＣ')).toBeCloseTo(3 * 1.85);
  });

  it('sums mixed ASCII and CJK glyph weights accurately', () => {
    expect(computeVisualLength('TCG図鑑')).toBeCloseTo(3 + 2 * 1.85);
  });
});

describe('OG font size fitting', () => {
  const presets = [
    { maxLen: 20, size: 56 },
    { maxLen: 40, size: 44 },
  ] as const;

  it('matches the first preset that fits the text length', () => {
    expect(fitOgFontSize('Pikachu', presets, 34)).toBe(56);
    expect(fitOgFontSize('A'.repeat(30), presets, 34)).toBe(44);
  });

  it('scales down CJK titles by visual length to avoid mid-word wrap', () => {
    // 13 CJK glyphs => 13 * 1.85 = 24.05 (> 20, <= 40)
    expect(fitOgFontSize('ポケモンカードコレクション', presets, 34)).toBe(44);
  });

  it('falls back when text exceeds all presets', () => {
    expect(fitOgFontSize('A'.repeat(60), presets, 34)).toBe(34);
  });
});
