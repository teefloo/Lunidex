import type { TFunction } from 'i18next';
import { getCanonicalTcgRarity } from './tcg-rarity';

export type TCGLabelTranslator =
  | TFunction
  | ((key: string, options?: { defaultValue?: string }) => string);

const TCG_RARITY_ABBREVIATIONS: Readonly<Record<string, string>> = {
  common: 'C',
  uncommon: 'U',
  rare: 'R',
  doublerare: 'RR',
  ultrarare: 'UR',
  illustrationrare: 'IR',
  specialillustrationrare: 'SIR',
  hyperrare: 'HR',
  megahyperrare: 'MHR',
  secretrare: 'SR',
  promo: 'P',
  trainergallery: 'TG',
  amazingrare: 'AR',
  radiantrare: 'RAD',
  rareholo: 'RH',
  rarehologx: 'GX',
  rareholov: 'V',
  rareholovmax: 'VMAX',
  rareholovstar: 'VSTAR',
  rarerainbow: 'RB',
  raresecret: 'RS',
  reverseholo: 'RVH',
};

export function getTCGCategoryLabel(
  category: string | null | undefined,
  t: TCGLabelTranslator,
): string {
  const key = category === 'Pokemon'
    ? 'tcg.card_category_pokemon'
    : category === 'Trainer'
      ? 'tcg.card_category_trainer'
      : category === 'Energy'
        ? 'tcg.card_category_energy'
        : null;

  return key
    ? t(key, { defaultValue: category ?? 'Unknown' })
    : t('tcg.unknown', { defaultValue: category || 'Unknown' });
}

export function getTCGRarityLabel(
  rarity: string | null | undefined,
  t: TCGLabelTranslator,
): string {
  const raw = rarity?.trim();
  if (!raw) return t('tcg.unknown', { defaultValue: 'Unknown' });

  const canonical = getCanonicalTcgRarity(raw);
  const key = canonical ? `tcg.${canonical}` : 'tcg.unknown';
  return t(key, { defaultValue: raw });
}

export function getTCGRarityAbbreviation(rarity: string | null | undefined): string {
  const raw = rarity?.trim();
  if (!raw) return '';

  const canonical = getCanonicalTcgRarity(raw);
  const knownAbbreviation = TCG_RARITY_ABBREVIATIONS[canonical];
  if (knownAbbreviation) return knownAbbreviation;

  const initials = raw.match(/[\p{L}\p{N}]+/gu)
    ?.map((word) => Array.from(word)[0] ?? '')
    .join('')
    .toUpperCase()
    .slice(0, 4);

  return initials || Array.from(raw).slice(0, 3).join('').toUpperCase();
}
