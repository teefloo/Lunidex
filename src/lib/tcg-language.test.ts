import { describe, expect, it } from 'vitest';
import { supportedLanguages, type SupportedLanguage } from './languages';
import { resolveRequestedTCGCardLanguage, suggestTCGCardLanguage, type TCGCardLanguage } from './tcg-language';
import { parseTCGSearchState } from './tcg-research';

const expectedCardLanguage: Record<SupportedLanguage, TCGCardLanguage> = {
  en: 'en',
  fr: 'fr',
  es: 'es',
  de: 'de',
  it: 'it',
  ja: 'ja',
  ko: 'ko',
  zh: 'zh-cn',
};

describe('resolveRequestedTCGCardLanguage', () => {
  it.each([
    ['en', 'en'],
    ['ZH-CN', 'zh-cn'],
    ['zh-tw', 'zh-tw'],
    ['ja', 'ja'],
  ])('normalizes supported query language %s to %s', (requested, expected) => {
    expect(resolveRequestedTCGCardLanguage(requested)).toBe(expected);
  });

  it.each([null, undefined, '', 'zh', 'zh-hans', 'cn', 'xx'])(
    'uses deterministic English fallback for %s',
    (requested) => {
      expect(resolveRequestedTCGCardLanguage(requested)).toBe(requested == null ? null : 'en');
    },
  );

  it('keeps an explicit invalid query deterministic instead of falling back to persistence', () => {
    expect(parseTCGSearchState(new URLSearchParams('tcgLang=zh')).tcgLang).toBe('en');
    expect(parseTCGSearchState(new URLSearchParams()).tcgLang).toBeUndefined();
  });
});

describe('suggestTCGCardLanguage', () => {
  it.each(supportedLanguages)('maps the supported %s interface locale', (locale) => {
    expect(suggestTCGCardLanguage(locale)).toBe(expectedCardLanguage[locale]);
  });

  it('uses the matching card language for a supported interface locale', () => {
    expect(suggestTCGCardLanguage('fr-FR')).toBe('fr');
  });

  it('maps the Chinese interface locale to Simplified Chinese cards', () => {
    expect(suggestTCGCardLanguage('zh-CN')).toBe('zh-cn');
  });

  it('falls back to English when the interface has no matching card language', () => {
    expect(suggestTCGCardLanguage('pt-BR')).toBe('en');
  });
});
