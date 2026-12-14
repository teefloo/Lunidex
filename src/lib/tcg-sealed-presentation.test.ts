import { describe, expect, it } from 'vitest';
import type { SealedProduct, SealedTransaction } from '@primedex/core';
import {
  dateLabel,
  dayShift,
  money,
  percent,
  presentSealedError,
  productImagePath,
  quantityLabel,
  todayDay,
  transactionGiveLegs,
  transactionGiveProducts,
} from './tcg-sealed-presentation';

const t = (key: string) => key;

const makeProduct = (id: number, name = `Product ${id}`): SealedProduct => ({
  cardmarketProductId: id,
  name,
  categoryId: 1,
  categoryName: 'Booster Boxes',
  expansionId: 1,
  cardmarketUrl: `https://www.cardmarket.com/en/Pokemon/Products/${id}`,
  imageAvailable: true,
  sourceAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  active: true,
});

describe('tcg-sealed-presentation helpers', () => {
  it('formats money, percentages, dates, quantities, and image paths', () => {
    expect(money(null, 'en')).toBe('—');
    expect(money(undefined, 'en')).toBe('—');
    expect(money(1250, 'en')).toContain('12.50');

    expect(percent(null)).toBe('—');
    expect(percent(Number.NaN)).toBe('—');
    expect(percent(12.34)).toBe('+12.3%');
    expect(percent(-4.56)).toBe('-4.6%');

    expect(dateLabel(null, 'en')).toBe('—');
    expect(dateLabel('2026-03-15', 'en')).toContain('2026');

    expect(quantityLabel(1, t)).toBe('1 tcg.sealed.unit_singular');
    expect(quantityLabel(3, t)).toBe('3 tcg.sealed.unit_plural');
    expect(productImagePath(makeProduct(42))).toBe('/api/tcg/sealed/products/42/image');
  });

  it('shifts ISO days and resolves todayDay in YYYY-MM-DD format', () => {
    expect(dayShift('2026-03-15', -6)).toBe('2026-03-09');
    expect(dayShift('2026-03-15', 0)).toBe('2026-03-15');
    expect(dayShift('1970-01-01', -1)).toBe('1970-01-01');
    expect(todayDay()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('normalizes legacy single exchangeGive and multi-leg exchangeGives and maps products', () => {
    const prod1 = makeProduct(101, 'Box A');
    const prod2 = makeProduct(102, 'Box B');
    const productMap = new Map([
      [101, prod1],
      [102, prod2],
    ]);

    const legacyTx = {
      exchangeGive: { cardmarketProductId: 101, language: 'fr', quantity: 1 },
    } as unknown as SealedTransaction;
    expect(transactionGiveLegs(legacyTx)).toEqual([
      { cardmarketProductId: 101, language: 'fr', quantity: 1 },
    ]);
    expect(transactionGiveProducts(legacyTx, productMap)).toEqual([prod1]);

    const multiLegTx = {
      exchangeGives: [
        { cardmarketProductId: 101, language: 'fr', quantity: 1 },
        { cardmarketProductId: 999, language: 'en', quantity: 2 },
        { cardmarketProductId: 102, language: 'en', quantity: 1 },
      ],
    } as unknown as SealedTransaction;
    expect(transactionGiveLegs(multiLegTx)).toHaveLength(3);
    expect(transactionGiveProducts(multiLegTx, productMap)).toEqual([prod1, prod2]);
  });

  it('classifies all sealed error presentation categories and fallback', () => {
    expect(presentSealedError({ status: 401 }, t)).toEqual({
      title: 'tcg.sealed.auth_error_title',
      message: 'tcg.sealed.auth_error_description',
      unavailable: false,
    });
    expect(presentSealedError({ status: 429 }, t)).toEqual({
      title: 'tcg.sealed.rate_limit_title',
      message: 'tcg.sealed.rate_limit_description',
      unavailable: false,
    });
    expect(presentSealedError({ status: 404 }, t)).toEqual({
      title: 'tcg.sealed.error_title',
      message: 'tcg.sealed.no_catalogue',
      unavailable: false,
    });
    expect(presentSealedError({ status: 409 }, t)).toEqual({
      title: 'tcg.sealed.error_title',
      message: 'tcg.sealed.revision_conflict',
      unavailable: false,
    });
    expect(presentSealedError({ status: 403 }, t)).toEqual({
      title: 'tcg.sealed.error_title',
      message: 'common.error_forbidden',
      unavailable: false,
    });
    expect(presentSealedError({ status: 400 }, t)).toEqual({
      title: 'tcg.sealed.error_title',
      message: 'common.error_validation',
      unavailable: false,
    });
    expect(presentSealedError(new TypeError('Failed to fetch'), t)).toEqual({
      title: 'tcg.sealed.unavailable_title',
      message: 'common.error_network',
      unavailable: true,
    });
    expect(presentSealedError({ status: 408 }, t)).toEqual({
      title: 'tcg.sealed.unavailable_title',
      message: 'common.error_timeout',
      unavailable: true,
    });
    expect(presentSealedError({ status: 503 }, t)).toEqual({
      title: 'tcg.sealed.unavailable_title',
      message: 'common.error_server',
      unavailable: true,
    });
    expect(presentSealedError(new Error('Unknown'), t)).toEqual({
      title: 'tcg.sealed.error_title',
      message: 'tcg.sealed.error_description',
      unavailable: false,
    });
  });
});
