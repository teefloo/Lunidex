import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXPANSION_DATALIST_ID,
  readPublicExpansionOptions,
  resolvePublicExpansionIdFromDatalist,
  type ExpansionDatalistLike,
} from './PublicExpansionFilter';

function createDatalist(entries: ReadonlyArray<{ id: string | null; value?: string; attrValue?: string | null }>): ExpansionDatalistLike {
  return {
    querySelectorAll(selector: string) {
      expect(selector).toBe('option[data-expansion-id]');
      return entries
        .filter((entry) => entry.id !== null)
        .map((entry) => ({
          value: entry.value,
          getAttribute(name: string) {
            if (name === 'data-expansion-id') return entry.id;
            if (name === 'value') return entry.attrValue ?? entry.value ?? null;
            return null;
          },
        }));
    },
  };
}

describe('PublicExpansionFilter datalist resolution', () => {
  it('uses the default sealed market datalist id', () => {
    expect(DEFAULT_EXPANSION_DATALIST_ID).toBe('sealed-market-expansion-options');
  });

  it('reads valid option entries and ignores malformed attributes', () => {
    const datalist = createDatalist([
      { id: '0', value: 'Base Set · #0' },
      { id: '5402', value: 'Écarlate et Violet – 151 · #5402' },
      { id: '6569', attrValue: 'Nuit Noire · #6569' },
      { id: '-5', value: 'Invalid negative' },
      { id: '0123', value: 'Leading zero' },
      { id: '99999999999', value: 'Out of bounds' },
      { id: '123', value: '' },
      { id: null, value: 'Missing id' },
    ]);

    expect(readPublicExpansionOptions(datalist)).toEqual([
      { id: 0, label: 'Base Set · #0' },
      { id: 5402, label: 'Écarlate et Violet – 151 · #5402' },
      { id: 6569, label: 'Nuit Noire · #6569' },
    ]);
    expect(readPublicExpansionOptions(null)).toEqual([]);
  });

  it('resolves exact labels, unique names, case/accent variations, and #<id> numeric matches', () => {
    const datalist = createDatalist([
      { id: '0', value: 'Base Set · #0' },
      { id: '5402', value: 'Écarlate et Violet – 151 · #5402' },
      { id: '6569', value: 'Nuit Noire · #6569' },
      { id: '9001', value: 'Promo · #9001' },
      { id: '9002', value: 'Promo · #9002' },
    ]);

    expect(resolvePublicExpansionIdFromDatalist('  nuit noire · #6569  ', datalist)).toBe(6569);
    expect(resolvePublicExpansionIdFromDatalist('Nuit Noire', datalist)).toBe(6569);
    expect(resolvePublicExpansionIdFromDatalist('ecarlate et violet 151', datalist)).toBe(5402);
    expect(resolvePublicExpansionIdFromDatalist('#6569', datalist)).toBe(6569);
    expect(resolvePublicExpansionIdFromDatalist('  #0 ', datalist)).toBe(0);
    expect(resolvePublicExpansionIdFromDatalist('#9002', datalist)).toBe(9002);
    expect(resolvePublicExpansionIdFromDatalist('Promo · #9002', datalist)).toBe(9002);
  });

  it('rejects ambiguous names, unknown #<id> values, free text, and missing datalists', () => {
    const datalist = createDatalist([
      { id: '9001', value: 'Promo · #9001' },
      { id: '9002', value: 'Promo · #9002' },
    ]);

    expect(resolvePublicExpansionIdFromDatalist('Promo', datalist)).toBeUndefined();
    expect(resolvePublicExpansionIdFromDatalist('#9999', datalist)).toBeUndefined();
    expect(resolvePublicExpansionIdFromDatalist('#09001', datalist)).toBeUndefined();
    expect(resolvePublicExpansionIdFromDatalist('invented set', datalist)).toBeUndefined();
    expect(resolvePublicExpansionIdFromDatalist('', datalist)).toBeUndefined();
    expect(resolvePublicExpansionIdFromDatalist('#9001', null)).toBeUndefined();
  });
});
