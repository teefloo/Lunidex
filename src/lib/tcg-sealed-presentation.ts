import type { TFunction } from 'i18next';
import { classifyRecoverableError } from '@/lib/error-feedback';
import type { SealedExchangeLeg, SealedProduct, SealedTransaction } from '@primedex/core';

export type SealedTranslateFn =
  | TFunction
  | ((key: string, options?: Record<string, unknown>) => string);

export interface SealedErrorPresentation {
  title: string;
  message: string;
  unavailable: boolean;
}

export function money(cents: number | null | undefined, language: string): string {
  if (cents === null || cents === undefined) return '—';
  return new Intl.NumberFormat(language, { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(cents / 100);
}

export function percent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;
}

export function dateLabel(value: string | null | undefined, language: string): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(`${value.slice(0, 10)}T12:00:00Z`));
}

export function transactionGiveLegs(
  transaction: Pick<SealedTransaction, 'exchangeGive' | 'exchangeGives'>,
): SealedExchangeLeg[] {
  return transaction.exchangeGives ?? (transaction.exchangeGive ? [transaction.exchangeGive] : []);
}

export function transactionGiveProducts(
  transaction: SealedTransaction,
  products: ReadonlyMap<number, SealedProduct>,
): SealedProduct[] {
  return transactionGiveLegs(transaction).flatMap((give) => {
    const product = products.get(give.cardmarketProductId);
    return product ? [product] : [];
  });
}

export function dayShift(day: string, offset: number): string {
  return new Date(`${day}T00:00:00Z`).getTime() + offset * 86_400_000 > 0
    ? new Date(new Date(`${day}T00:00:00Z`).getTime() + offset * 86_400_000).toISOString().slice(0, 10)
    : day;
}

export function todayDay(): string {
  return new Date().toISOString().slice(0, 10);
}

export function quantityLabel(quantity: number, t: SealedTranslateFn): string {
  const unitKey = quantity === 1 ? 'tcg.sealed.unit_singular' : 'tcg.sealed.unit_plural';
  return `${quantity} ${t(unitKey)}`;
}

export function productImagePath(product: Pick<SealedProduct, 'cardmarketProductId'>): string {
  return `/api/tcg/sealed/products/${product.cardmarketProductId}/image`;
}

export function presentSealedError(error: unknown, t: SealedTranslateFn): SealedErrorPresentation {
  const category = classifyRecoverableError(error);
  if (category === 'session') {
    return {
      title: t('tcg.sealed.auth_error_title'),
      message: t('tcg.sealed.auth_error_description'),
      unavailable: false,
    };
  }

  if (category === 'limit') {
    return {
      title: t('tcg.sealed.rate_limit_title'),
      message: t('tcg.sealed.rate_limit_description'),
      unavailable: false,
    };
  }

  if (category === 'missing') {
    return {
      title: t('tcg.sealed.error_title'),
      message: t('tcg.sealed.no_catalogue'),
      unavailable: false,
    };
  }

  if (category === 'conflict') {
    return { title: t('tcg.sealed.error_title'), message: t('tcg.sealed.revision_conflict'), unavailable: false };
  }

  if (category === 'forbidden' || category === 'validation') {
    return { title: t('tcg.sealed.error_title'), message: t(`common.error_${category}`), unavailable: false };
  }

  const unavailable = category === 'network' || category === 'timeout' || category === 'server';

  if (unavailable) {
    return {
      title: t('tcg.sealed.unavailable_title'),
      message: t(`common.error_${category}`),
      unavailable: true,
    };
  }

  return {
    title: t('tcg.sealed.error_title'),
    message: t('tcg.sealed.error_description'),
    unavailable: false,
  };
}
