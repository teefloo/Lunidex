// @vitest-environment jsdom

import fs from 'node:fs';
import path from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

import { DEFAULT_RARITY_TONE, RARITY_TONES, TCGRarityBadge, type RarityTone } from './TCGRarityBadge';

type RGB = readonly [number, number, number];

const TAILWIND_THEME_PATH = path.join(process.cwd(), 'node_modules/tailwindcss/theme.css');

function loadTailwindOklchTokens(): Map<string, readonly [number, number, number]> {
  const css = fs.readFileSync(TAILWIND_THEME_PATH, 'utf8');
  const tokens = new Map<string, readonly [number, number, number]>();
  const pattern = /--color-([a-z]+-\d+):\s*oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)/g;
  for (const match of css.matchAll(pattern)) {
    tokens.set(match[1], [Number(match[2]) / 100, Number(match[3]), Number(match[4])]);
  }
  return tokens;
}

const TAILWIND_TOKENS = loadTailwindOklchTokens();

function oklchToSrgb(L: number, C: number, Hdeg: number): RGB {
  const H = (Hdeg * Math.PI) / 180;
  const a = C * Math.cos(H);
  const b = C * Math.sin(H);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
  const toChannel = (x: number) => {
    const clamped = Math.max(0, Math.min(1, x));
    const gamma = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * (clamped ** (1 / 2.4)) - 0.055;
    return Math.round(gamma * 255);
  };
  return [toChannel(lr), toChannel(lg), toChannel(lb)];
}

function parseColorToken(token: string, theme: 'light' | 'dark'): { rgb: RGB; alpha: number } {
  const [base, alphaPart] = token.split('/');
  const alpha = alphaPart ? Number(alphaPart) / 100 : 1;

  if (base === 'muted') return { rgb: theme === 'light' ? [0xee, 0xec, 0xe6] : [0x29, 0x2d, 0x38], alpha };
  if (base === 'card') return { rgb: theme === 'light' ? [0xff, 0xff, 0xff] : [0x20, 0x24, 0x2e], alpha };
  if (base === 'foreground') return { rgb: theme === 'light' ? [0x25, 0x28, 0x31] : [0xf1, 0xf0, 0xed], alpha };

  const oklch = TAILWIND_TOKENS.get(base);
  if (!oklch) {
    throw new Error(`Unknown color token: ${token}`);
  }
  return { rgb: oklchToSrgb(...oklch), alpha };
}

function composite(fg: RGB, bg: RGB, alpha: number): RGB {
  return [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
  ];
}

function relativeLuminance([r, g, b]: RGB): number {
  const lin = (channel: number) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(fg: RGB, bg: RGB): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function pickThemeClass(classList: string, prefix: 'bg-' | 'text-', theme: 'light' | 'dark'): string {
  const classes = classList.split(/\s+/).filter(Boolean);
  const darkMatch = theme === 'dark'
    ? classes.find((cls) => cls.startsWith(`dark:${prefix}`))?.slice('dark:'.length)
    : undefined;
  const target = darkMatch ?? classes.find((cls) => cls.startsWith(prefix));
  if (!target) {
    throw new Error(`Missing ${theme} ${prefix}* class in "${classList}"`);
  }
  return target.slice(prefix.length);
}

function assertToneContrast(label: string, tone: RarityTone) {
  const surfaces: Record<'light' | 'dark', readonly RGB[]> = {
    light: [
      [255, 255, 255], // --card
      [0xf7, 0xf5, 0xef], // --background
      [0, 0, 0], // worst-case dark artwork behind album badge
    ],
    dark: [
      [0x20, 0x24, 0x2e], // --card
      [0x15, 0x18, 0x20], // --background
      [255, 255, 255], // worst-case bright artwork behind album badge
    ],
  };

  for (const theme of ['light', 'dark'] as const) {
    const bgToken = pickThemeClass(tone.bg, 'bg-', theme);
    const textToken = pickThemeClass(tone.text, 'text-', theme);
    const bgParsed = parseColorToken(bgToken, theme);
    const textParsed = parseColorToken(textToken, theme);

    for (const backdrop of surfaces[theme]) {
      const effectiveBg = composite(bgParsed.rgb, backdrop, bgParsed.alpha);
      const effectiveFg = composite(textParsed.rgb, effectiveBg, textParsed.alpha);
      const ratio = contrastRatio(effectiveFg, effectiveBg);
      expect(ratio, `${label} (${theme} over rgb(${backdrop.join(',')}))`).toBeGreaterThanOrEqual(4.5);
    }
  }
}

describe('TCGRarityBadge', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('keeps all 21 rarity tones and default fallback at >= 4.5:1 WCAG AA contrast in both light and dark themes', () => {
    expect(Object.keys(RARITY_TONES)).toHaveLength(21);

    for (const [rarityKey, tone] of Object.entries(RARITY_TONES)) {
      assertToneContrast(rarityKey, tone);
    }
    assertToneContrast('fallback', DEFAULT_RARITY_TONE);
  });

  it('renders every rarity tone and fallback with theme-aware classes in full and compact modes', () => {
    for (const rarityKey of Object.keys(RARITY_TONES)) {
      act(() => {
        root.render(createElement(TCGRarityBadge, { rarity: rarityKey }));
      });
      const badge = container.querySelector('span');
      expect(badge).not.toBeNull();
      expect(badge?.className).toContain('dark:');

      act(() => {
        root.render(createElement(TCGRarityBadge, { rarity: rarityKey, compact: true }));
      });
      const compactBadge = container.querySelector('span');
      expect(compactBadge?.getAttribute('role')).toBe('img');
      expect(compactBadge?.getAttribute('aria-label')).toBeTruthy();
    }

    act(() => {
      root.render(createElement(TCGRarityBadge, { rarity: 'Custom Mythic' }));
    });
    const fallbackBadge = container.querySelector('span');
    expect(fallbackBadge?.textContent).toBe('Custom Mythic');
    expect(fallbackBadge?.className).toContain(DEFAULT_RARITY_TONE.text);

    act(() => {
      root.render(createElement(TCGRarityBadge, { rarity: null }));
    });
    expect(container.querySelector('span')).toBeNull();
  });
});
