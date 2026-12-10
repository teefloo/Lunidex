import { describe, expect, it } from 'vitest';

import { getTCGCategoryLabel, getTCGRarityAbbreviation, getTCGRarityLabel } from './tcg-labels';

const translate = (key: string, options?: { defaultValue?: string }) => ({
  'tcg.card_category_pokemon': 'Pokémon traduit',
  'tcg.unknown': 'Inconnu',
}[key] ?? options?.defaultValue ?? key);

describe('TCG visible labels', () => {
  it('localizes categories instead of exposing provider values', () => {
    expect(getTCGCategoryLabel('Pokemon', translate)).toBe('Pokémon traduit');
  });

  it('maps unknown provider rarity values to the translated unknown label', () => {
    expect(getTCGRarityLabel('UNKNOWN', translate)).toBe('Inconnu');
  });

  it.each([
    ['Illustration Rare', 'IR'],
    ['Special Illustration Rare', 'SIR'],
    ['Mega Hyper Rare', 'MHR'],
    ['Ultra Rare', 'UR'],
    ['Double Rare', 'RR'],
    ['Rare Holo VMAX', 'VMAX'],
    ['Ace Spec Rare', 'ASR'],
  ])('uses a compact rarity code for %s', (rarity, abbreviation) => {
    expect(getTCGRarityAbbreviation(rarity)).toBe(abbreviation);
  });

  it('handles localized accents and missing rarity values', () => {
    expect(getTCGRarityAbbreviation('Rare illustration spéciale')).toBe('SIR');
    expect(getTCGRarityAbbreviation('Illustration spéciale rare')).toBe('SIR');
    expect(getTCGRarityAbbreviation(null)).toBe('');
  });

  it('limits unknown rarity codes to four characters', () => {
    expect(getTCGRarityAbbreviation('Long Provider Rarity With Extra Words')).toBe('LPRW');
  });
});
