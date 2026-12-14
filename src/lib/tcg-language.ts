export {
  TCG_CARD_LANGUAGES,
  TCG_CARD_LANGUAGE_ENGLISH_NAMES,
  DEFAULT_TCG_CARD_LANGUAGE,
  getTCGCardLanguageName,
  isTCGCardLanguage,
  normalizeTCGCardLanguage,
  type TCGCardLanguage,
} from '@primedex/core/lib/tcg-language';

import {
  DEFAULT_TCG_CARD_LANGUAGE,
  normalizeTCGCardLanguage,
  type TCGCardLanguage,
} from '@primedex/core/lib/tcg-language';
import { supportedLanguages } from './languages';

export const TCG_BROWSE_LANGUAGE_COOKIE = 'primedex-tcg-lang';

/** Persists the user's preferred TCG card-catalog language in a cookie for SSR. */
export function persistTCGBrowseLanguageCookie(language: TCGCardLanguage): void {
  if (typeof document === 'undefined') return;
  const normalized = normalizeTCGCardLanguage(language);
  if (!normalized) return;
  document.cookie = `${TCG_BROWSE_LANGUAGE_COOKIE}=${encodeURIComponent(normalized)}; path=/; max-age=31536000; SameSite=Lax`;
}

/** Suggests a card-catalog language from the interface locale without changing a saved preference. */
export function suggestTCGCardLanguage(interfaceLanguage: string): TCGCardLanguage {
  const baseLanguage = interfaceLanguage.trim().toLowerCase().split(/[-_]/, 1)[0] ?? '';
  const supportedLocale = supportedLanguages.find((language) => language === baseLanguage);
  if (!supportedLocale) return DEFAULT_TCG_CARD_LANGUAGE;

  const requestedLanguage = supportedLocale === 'zh' ? 'zh-cn' : supportedLocale;
  return normalizeTCGCardLanguage(requestedLanguage, DEFAULT_TCG_CARD_LANGUAGE) ?? DEFAULT_TCG_CARD_LANGUAGE;
}

/**
 * Resolves an explicit `tcgLang` query value without consulting the persisted
 * preference. An absent query value is intentionally distinct from an invalid
 * one so callers can decide when the preference is allowed to apply.
 */
export function resolveRequestedTCGCardLanguage(
  value: string | null | undefined,
): import('@primedex/core/lib/tcg-language').TCGCardLanguage | null {
  if (value == null) return null;

  return normalizeTCGCardLanguage(value, DEFAULT_TCG_CARD_LANGUAGE);
}
