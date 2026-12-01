import { describe, expect, it } from 'vitest';
import type { TCGSet } from '@/types/tcg';
import {
  getTCGSearchSetId,
  getTCGSearchSetIds,
  getTCGSetIdsForCollectorNumberFraction,
  parseTCGCollectorNumberFraction,
  shouldClearTCGSetFilter,
} from './tcg-collection-add-search';

const sets: TCGSet[] = [
  {
    id: 'ADV1',
    name: '拡張パック',
    cardCount: { official: 55, total: 55 },
    totalCards: 55,
  },
  {
    id: 'SM9a',
    name: 'ナイトユニゾン',
    cardCount: { official: 55, total: 70 },
    totalCards: 70,
  },
  {
    id: 'SV3',
    name: '黒炎の支配者',
    cardCount: { official: 108, total: 141 },
    totalCards: 141,
  },
];

describe('TCG collection add search', () => {
  it('parses a printed collector number and its set denominator', () => {
    expect(parseTCGCollectorNumberFraction(' 025 / 055 ')).toEqual({ localId: '025', setCardCount: 55 });
    expect(parseTCGCollectorNumberFraction('25')).toBeNull();
  });

  it('resolves a collector fraction to sets whose official or total count matches', () => {
    expect(getTCGSetIdsForCollectorNumberFraction('025/055', sets)).toEqual(['ADV1', 'SM9a']);
    expect(getTCGSetIdsForCollectorNumberFraction('025/056', sets)).toEqual([]);
  });

  it('extracts the set ID from a full card ID or a compact set code', () => {
    expect(getTCGSearchSetId('SM9a-025')).toBe('SM9a');
    expect(getTCGSearchSetId('sm9a')).toBe('sm9a');
    expect(getTCGSearchSetId('25')).toBeNull();
  });

  it('clears only a selected set that conflicts with the explicit search scope', () => {
    expect(shouldClearTCGSetFilter('sm9a', [], 'SV3')).toBe(true);
    expect(shouldClearTCGSetFilter('SM9a-025', [], 'sv3')).toBe(true);
    expect(shouldClearTCGSetFilter('025/055', ['SM9a', 'ADV1'], 'SV3')).toBe(true);
    expect(shouldClearTCGSetFilter('025/055', ['SM9a', 'ADV1'], 'sm9a')).toBe(true);
    expect(shouldClearTCGSetFilter('25', [], 'SM9a')).toBe(false);
  });

  it('searches every set matching a collector fraction instead of narrowing to a selected set', () => {
    expect(getTCGSearchSetIds('025/055', ['ADV1', 'SM9a'], 'ADV1')).toEqual(['ADV1', 'SM9a']);
    expect(shouldClearTCGSetFilter('025/055', ['ADV1', 'SM9a'], 'ADV1')).toBe(true);
    expect(getTCGSearchSetIds('025/055', ['SM9a'], 'SM9a')).toEqual(['SM9a']);
    expect(shouldClearTCGSetFilter('025/055', ['SM9a'], 'SM9a')).toBe(false);
  });

  it('retains the selected set for a simple collector number', () => {
    expect(shouldClearTCGSetFilter('25', ['ADV1', 'SM9a'], 'SM9a')).toBe(false);
  });
});
