import type { SealedTransaction, SealedTransactionDraft } from '@primedex/core';

type SealedExchangeSummaryInput = Pick<
  SealedTransactionDraft,
  'kind' | 'quantity' | 'cardmarketProductId' | 'exchangeGive' | 'exchangeGives'
> & Partial<Pick<SealedTransactionDraft, 'language'>>;

export function formatSealedExchangeSummary(
  transaction: SealedExchangeSummaryInput,
  names: ReadonlyMap<number, string>,
): string | null {
  const gives = transaction.exchangeGives ?? (transaction.exchangeGive ? [transaction.exchangeGive] : []);
  if (transaction.kind !== 'exchange' || gives.length === 0) return null;
  const givenSummary = gives.map((give) => {
    const name = names.get(give.cardmarketProductId) ?? `#${give.cardmarketProductId}`;
    return `${give.quantity} × ${name} (${(give.language ?? 'unknown').toUpperCase()})`;
  }).join(' + ');
  const receivedName = names.get(transaction.cardmarketProductId) ?? `#${transaction.cardmarketProductId}`;
  return `${givenSummary} → ${transaction.quantity} × ${receivedName} (${(transaction.language ?? 'unknown').toUpperCase()})`;
}

export function getSealedTransactionProductIds(transaction: SealedTransaction): number[] {
  return [...new Set([
    transaction.cardmarketProductId,
    ...(transaction.exchangeGives ?? (transaction.exchangeGive ? [transaction.exchangeGive] : []))
      .map((give) => give.cardmarketProductId),
  ])];
}
