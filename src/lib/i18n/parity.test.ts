import { describe, expect, it } from 'vitest';
import en from './en';
import fr from './fr';
import es from './es';
import de from './de';
import itLocale from './it';
import ja from './ja';
import ko from './ko';
import zh from './zh';

type NestedRecord = { [key: string]: unknown };

const LOCALES = {
  fr,
  es,
  de,
  it: itLocale,
  ja,
  ko,
  zh,
} as const;

/**
 * Namespaces intentionally scoped to EN/FR only or containing EN-only reference data.
 * Keep this list minimal and documented.
 */
const ALLOWED_MISSING_PREFIXES: readonly string[] = [
  'editorial.',
  'anniversary_30.',
  'abilities_page.',
];

/**
 * Pre-existing placeholder format differences kept out of this parity change
 * (tcg.set_meta_description receives both { name, releaseDate } in the route;
 * tcg.cards_loaded, tcg.image_protocol_version, and tcg.system_integrity_value
 * are legacy unused keys; tcg.active_filters omits {{count}} in existing translations).
 */
const ALLOWED_LEGACY_PLACEHOLDER_KEYS = new Set<string>([
  'tcg.active_filters',
  'tcg.cards_loaded',
  'tcg.set_meta_description',
  'tcg.image_protocol_version',
  'tcg.system_integrity_value',
]);

function flattenObject(value: unknown, prefix = '', result = new Map<string, unknown>()): Map<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value as NestedRecord);
    for (const [key, nested] of entries) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
        flattenObject(nested, path, result);
      } else {
        result.set(path, nested);
      }
    }
  }
  return result;
}

function isAllowedMissing(path: string): boolean {
  return ALLOWED_MISSING_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{\{\s*[^}]+\s*\}\}/g);
  if (!matches) return [];
  return [...new Set(matches.map((m) => m.replace(/\s+/g, '')))].sort();
}

const enFlat = flattenObject(en.translation);

describe('i18n locale parity', () => {
  for (const [locale, resource] of Object.entries(LOCALES)) {
    const localeFlat = flattenObject(resource.translation);

    it(`${locale} contains every required key from en`, () => {
      const missing: string[] = [];
      for (const key of enFlat.keys()) {
        if (isAllowedMissing(key)) continue;
        if (!localeFlat.has(key)) {
          missing.push(key);
        }
      }
      expect(missing, `Missing keys in ${locale} (${missing.length}):\n${missing.join('\n')}`).toEqual([]);
    });

    it(`${locale} preserves {{placeholder}} variables from en`, () => {
      const mismatches: string[] = [];
      for (const [key, enVal] of enFlat.entries()) {
        if (isAllowedMissing(key) || ALLOWED_LEGACY_PLACEHOLDER_KEYS.has(key)) continue;
        if (typeof enVal !== 'string') continue;
        const locVal = localeFlat.get(key);
        if (typeof locVal !== 'string') continue;
        const enPlaceholders = extractPlaceholders(enVal);
        if (enPlaceholders.length === 0) continue;
        const locPlaceholders = extractPlaceholders(locVal);
        if (enPlaceholders.join('|') !== locPlaceholders.join('|')) {
          mismatches.push(`${key}: expected [${enPlaceholders.join(', ')}], got [${locPlaceholders.join(', ')}]`);
        }
      }
      expect(mismatches, `Placeholder mismatches in ${locale}:\n${mismatches.join('\n')}`).toEqual([]);
    });
  }
});
