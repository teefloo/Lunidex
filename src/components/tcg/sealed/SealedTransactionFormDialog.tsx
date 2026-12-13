'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Ban, Check, Loader2, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  formatSealedEuroInput,
  parseSealedEuroInput,
  SEALED_MONEY_FIELDS,
  sealedEuroPlaceholder,
  type SealedMoneyField,
} from '@/lib/tcg-sealed-input';
import { formatSealedExchangeSummary } from '@/lib/tcg-sealed-display';
import {
  type SealedExchangeProductCandidate,
  type SealedSaleProductCandidate,
} from '@/lib/tcg-sealed-sale-products';
import {
  fetchSealedCatalogue,
  type SealedCatalogueResponse,
  type SealedOverviewResponse,
} from '@/lib/api/tcg-sealed';
import {
  dateLabel,
  quantityLabel,
  todayDay,
  type SealedTranslateFn,
} from '@/lib/tcg-sealed-presentation';
import { ProductThumb } from './SealedSharedPrimitives';
import type {
  SealedExchangeLeg,
  SealedProduct,
  SealedProductLanguage,
  SealedTransaction,
  SealedTransactionDraft,
} from '@primedex/core';

export interface SealedFormState {
  transaction?: SealedTransaction;
  product?: SealedProduct;
  giveProduct?: SealedProduct;
  giveProducts?: SealedProduct[];
  kind?: 'buy' | 'sell' | 'exchange';
}

const SEALED_FORM_FOCUS_CLASS =
  'sealed-form-control focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:outline-1 focus-visible:outline-offset-0 focus-visible:outline-primary/60';

export function SealedTransactionFormDialog({
  state,
  products,
  ownedProducts,
  exchangeProducts,
  lots,
  language,
  t,
  onClose,
  onSave,
  busy,
  error,
}: {
  state: SealedFormState;
  products: SealedProduct[];
  ownedProducts: SealedSaleProductCandidate[];
  exchangeProducts: SealedExchangeProductCandidate[];
  lots: SealedOverviewResponse['lots'];
  language: string;
  t: SealedTranslateFn;
  onClose: () => void;
  onSave: (draft: SealedTransactionDraft, existing?: SealedTransaction) => void;
  busy: boolean;
  error?: string;
}) {
  const existing = state.transaction;
  const initial: SealedTransactionDraft = existing
    ? {
        ...existing,
        exchangeGives: existing.exchangeGives ?? (existing.exchangeGive ? [{
          ...existing.exchangeGive,
          selections: existing.exchangeGive.selections ?? existing.selections,
        }] : undefined),
      }
    : {
        kind: state.kind ?? 'buy',
        cardmarketProductId: state.product?.cardmarketProductId ?? 0,
        language: 'unknown',
        ...(state.giveProduct ? { exchangeGives: [{ cardmarketProductId: state.giveProduct.cardmarketProductId, language: 'unknown' as const, quantity: 1 }] } : {}),
        date: new Date().toISOString().slice(0, 10),
        quantity: 1,
        unitPriceCents: 0,
        feesCents: 0,
        shippingCents: 0,
        discountCents: 0,
        paymentFeesCents: 0,
        otherCostsCents: 0,
        platform: '',
        counterparty: '',
        notes: '',
        storage: '',
        allocationMethod: 'fifo',
        selections: [],
      };
  const [form, setForm] = useState<SealedTransactionDraft>(initial);
  const initialGives = initial.exchangeGives ?? (initial.exchangeGive ? [initial.exchangeGive] : []);
  const initialSelections = initialGives.length
    ? initialGives.flatMap((give) => give.selections ?? [])
    : initial.selections;
  const [giveRowKeys, setGiveRowKeys] = useState(() => initialGives.map((_, index) => String(index)));
  const [productSearch, setProductSearch] = useState(state.product?.name ?? '');
  const [giveProductSearch, setGiveProductSearch] = useState<Record<string, string>>(() => Object.fromEntries(initialGives.map((give, index) => {
    const product = state.giveProducts?.[index] ?? (index === 0 ? state.giveProduct : undefined)
      ?? exchangeProducts.find((candidate) => candidate.product.cardmarketProductId === give.cardmarketProductId && candidate.language === give.language)?.product;
    return [String(index), product?.name ?? ''];
  })));
  const [selectedProduct, setSelectedProduct] = useState<SealedProduct | undefined>(state.product ?? products.find((product) => product.cardmarketProductId === initial.cardmarketProductId));
  const [selectedGiveProducts, setSelectedGiveProducts] = useState<Record<string, SealedProduct>>(() => Object.fromEntries(initialGives.flatMap((give, index) => {
    const product = state.giveProducts?.[index] ?? (index === 0 ? state.giveProduct : undefined)
      ?? exchangeProducts.find((candidate) => candidate.product.cardmarketProductId === give.cardmarketProductId && candidate.language === give.language)?.product;
    return product ? [[String(index), product]] : [];
  })));
  const [manualLots, setManualLots] = useState<Record<string, number>>(() => Object.fromEntries(initialSelections.map((selection) => [selection.lotId, selection.quantity])));
  const [moneyInputs, setMoneyInputs] = useState<Record<SealedMoneyField, string>>(() => Object.fromEntries(SEALED_MONEY_FIELDS.map((key) => [key, formatSealedEuroInput(initial[key], language)])) as Record<SealedMoneyField, string>);
  const [moneyError, setMoneyError] = useState<SealedMoneyField | null>(null);
  const [catalogueOpen, setCatalogueOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState<Record<string, boolean>>({});
  const catalogue = useQuery<SealedCatalogueResponse>({
    queryKey: ['tcg-sealed', 'form-catalogue', productSearch],
    queryFn: ({ signal }) => fetchSealedCatalogue(productSearch, 0, signal),
    enabled: (form.kind !== 'sell' || Boolean(existing)) && catalogueOpen && productSearch.trim().length > 1,
    networkMode: 'always',
  });
  const giveLegs = form.exchangeGives ?? (form.exchangeGive ? [form.exchangeGive] : []);
  const availableLots = lots.filter((lot) => (lot.remaining > 0 || manualLots[lot.transaction.id] > 0) && lot.transaction.cardmarketProductId === form.cardmarketProductId && lot.transaction.language === form.language);
  const saleProductOptions = ownedProducts.filter(({ product }) => {
    const query = productSearch.trim().toLocaleLowerCase();
    return !query || `${product.name} ${product.alias ?? ''}`.toLocaleLowerCase().includes(query);
  });
  const productNames = useMemo(() => new Map<number, string>([
    ...products.map((product) => [product.cardmarketProductId, product.alias ?? product.name] as const),
    ...exchangeProducts.map(({ product }) => [product.cardmarketProductId, product.alias ?? product.name] as const),
    ...(selectedProduct ? [[selectedProduct.cardmarketProductId, selectedProduct.alias ?? selectedProduct.name] as const] : []),
    ...Object.values(selectedGiveProducts).map((product) => [product.cardmarketProductId, product.alias ?? product.name] as const),
  ]), [exchangeProducts, products, selectedGiveProducts, selectedProduct]);
  const setField = <K extends keyof SealedTransactionDraft>(key: K, value: SealedTransactionDraft[K]) => setForm((current) => ({ ...current, [key]: value }));
  const selectProduct = (product: SealedProduct) => {
    setSelectedProduct(product);
    setProductSearch(product.name);
    setField('cardmarketProductId', product.cardmarketProductId);
    setCatalogueOpen(false);
  };
  const selectGiveProduct = (index: number, rowKey: string, candidate: SealedExchangeProductCandidate) => {
    setSelectedGiveProducts((current) => ({ ...current, [rowKey]: candidate.product }));
    setGiveProductSearch((current) => ({ ...current, [rowKey]: candidate.product.name }));
    setForm((current) => {
      const currentGives = current.exchangeGives ?? (current.exchangeGive ? [current.exchangeGive] : []);
      const nextGives = [...currentGives];
      nextGives[index] = {
        ...(nextGives[index] ?? { quantity: 1, selections: [] }),
        cardmarketProductId: candidate.product.cardmarketProductId,
        language: candidate.language,
        quantity: Math.min(nextGives[index]?.quantity ?? 1, candidate.availableQuantity),
      };
      return { ...current, exchangeGive: undefined, exchangeGives: nextGives };
    });
    setSourceOpen((current) => ({ ...current, [rowKey]: false }));
  };
  const updateGive = (index: number, patch: Partial<SealedExchangeLeg>) => {
    setForm((current) => {
      const currentGives = current.exchangeGives ?? (current.exchangeGive ? [current.exchangeGive] : []);
      const nextGives = [...currentGives];
      nextGives[index] = { ...nextGives[index], ...patch };
      return { ...current, exchangeGive: undefined, exchangeGives: nextGives };
    });
  };
  const addGiveLeg = () => {
    const nextKey = String(Math.max(-1, ...giveRowKeys.map(Number).filter(Number.isFinite)) + 1);
    setGiveRowKeys((current) => [...current, nextKey]);
    setForm((current) => ({
      ...current,
      exchangeGive: undefined,
      exchangeGives: [
        ...(current.exchangeGives ?? (current.exchangeGive ? [current.exchangeGive] : [])),
        { cardmarketProductId: 0, language: 'unknown', quantity: 1, selections: [] },
      ],
    }));
  };
  const removeGiveLeg = (index: number, rowKey: string) => {
    setGiveRowKeys((current) => current.filter((key) => key !== rowKey));
    setSelectedGiveProducts((current) => { const next = { ...current }; delete next[rowKey]; return next; });
    setGiveProductSearch((current) => { const next = { ...current }; delete next[rowKey]; return next; });
    setSourceOpen((current) => { const next = { ...current }; delete next[rowKey]; return next; });
    setForm((current) => ({
      ...current,
      exchangeGive: undefined,
      exchangeGives: (current.exchangeGives ?? (current.exchangeGive ? [current.exchangeGive] : [])).filter((_, giveIndex) => giveIndex !== index),
    }));
  };
  const handleKindChange = (kind: 'buy' | 'sell' | 'exchange') => {
    setForm((current) => ({
      ...current,
      kind,
      cardmarketProductId: 0,
      language: 'unknown',
      exchangeGive: undefined,
      exchangeGives: kind === 'exchange' ? [{ cardmarketProductId: 0, language: 'unknown', quantity: 1, selections: [] }] : undefined,
      quantity: 1,
      unitPriceCents: 0,
      feesCents: 0,
      shippingCents: 0,
      discountCents: 0,
      paymentFeesCents: 0,
      otherCostsCents: 0,
      selections: [],
    }));
    setSelectedProduct(undefined);
    setSelectedGiveProducts({});
    setProductSearch('');
    const sourceKey = '0';
    setGiveRowKeys(kind === 'exchange' ? [sourceKey] : []);
    setGiveProductSearch({});
    setCatalogueOpen(false);
    setSourceOpen({});
    setManualLots({});
    setMoneyInputs(Object.fromEntries(SEALED_MONEY_FIELDS.map((key) => [key, formatSealedEuroInput(0, language)])) as Record<SealedMoneyField, string>);
    setMoneyError(null);
  };
  const handleMoneyChange = (key: SealedMoneyField, value: string) => {
    setMoneyInputs((current) => ({ ...current, [key]: value }));
    const cents = parseSealedEuroInput(value);
    if (cents !== null) setField(key, cents);
    if (moneyError === key && cents !== null) setMoneyError(null);
  };
  const handleMoneyBlur = (key: SealedMoneyField) => {
    if (parseSealedEuroInput(moneyInputs[key]) === null) setMoneyError(key);
  };
  const selections = form.allocationMethod === 'manual'
    ? Object.entries(manualLots).filter(([, quantity]) => quantity > 0).map(([lotId, quantity]) => ({ lotId, quantity }))
    : [];
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (form.kind === 'exchange') {
      if (!giveLegs.length || giveLegs.some((give) => give.cardmarketProductId <= 0 || give.quantity <= 0) || form.cardmarketProductId <= 0 || form.quantity <= 0) return;
      const exchangeDraft = { ...form };
      delete exchangeDraft.exchangeGive;
      const exchangeGives = giveLegs.map((give) => ({
        ...give,
        selections: form.allocationMethod === 'manual'
          ? lots.filter((lot) => lot.transaction.cardmarketProductId === give.cardmarketProductId && lot.transaction.language === give.language)
            .map((lot) => ({ lotId: lot.transaction.id, quantity: manualLots[lot.transaction.id] ?? 0 }))
            .filter((selection) => selection.quantity > 0)
          : [],
      }));
      onSave({ ...exchangeDraft, exchangeGives, unitPriceCents: 0, feesCents: 0, shippingCents: 0, discountCents: 0, paymentFeesCents: 0, otherCostsCents: 0, selections: [] }, existing);
      return;
    }
    const moneyValues = {} as Pick<SealedTransactionDraft, SealedMoneyField>;
    for (const key of SEALED_MONEY_FIELDS) {
      const cents = parseSealedEuroInput(moneyInputs[key]);
      if (cents === null) {
        setMoneyError(key);
        return;
      }
      moneyValues[key] = cents;
    }
    onSave({ ...form, ...moneyValues, selections }, existing);
  };
  const quantityField = () => (
    <label className="space-y-1.5 text-xs font-bold text-foreground/65">
      <span>{form.kind === 'exchange' ? `${t('tcg.sealed.receive')} · ` : ''}{t('tcg.sealed.quantity')}</span>
      <Input className={SEALED_FORM_FOCUS_CLASS} type="number" inputMode="numeric" min={1} step={1} value={form.quantity} onChange={(event) => setField('quantity', Math.max(1, Math.floor(Number(event.target.value) || 1)))} />
    </label>
  );
  const giveQuantityField = (index: number) => (
    <label className="space-y-1.5 text-xs font-bold text-foreground/65">
      <span>{t('tcg.sealed.give')} · {t('tcg.sealed.quantity')}</span>
      <Input className={SEALED_FORM_FOCUS_CLASS} type="number" inputMode="numeric" min={1} step={1} value={giveLegs[index]?.quantity ?? 1} onChange={(event) => updateGive(index, { quantity: Math.max(1, Math.floor(Number(event.target.value) || 1)) })} />
    </label>
  );
  const moneyField = (label: string, key: SealedMoneyField) => {
    const errorId = `sealed-${key}-error`;
    return (
      <label className="space-y-1.5 text-xs font-bold text-foreground/65">
        <span className="flex items-center justify-between gap-2">
          <span>{label}</span>
          <span className="text-[10px] font-black uppercase tracking-[0.12em] text-foreground/35">EUR</span>
        </span>
        <Input
          id={`sealed-${key}`}
          className={SEALED_FORM_FOCUS_CLASS}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={moneyInputs[key]}
          placeholder={sealedEuroPlaceholder(language)}
          aria-invalid={moneyError === key || undefined}
          aria-describedby={moneyError === key ? errorId : undefined}
          onChange={(event) => handleMoneyChange(key, event.target.value)}
          onBlur={() => handleMoneyBlur(key)}
        />
        {moneyError === key ? (
          <span id={errorId} className="block text-[11px] font-medium leading-4 text-rose-300" role="alert">
            {t('tcg.sealed.invalid_amount', { defaultValue: 'Enter a valid amount, for example 12 or 12,50.' })}
          </span>
        ) : null}
      </label>
    );
  };
  const textField = (label: string, key: 'platform' | 'counterparty' | 'storage') => (
    <label className="space-y-1.5 text-xs font-bold text-foreground/65">
      <span>{label}</span>
      <Input className={SEALED_FORM_FOCUS_CLASS} type="text" value={form[key]} onChange={(event) => setField(key, event.target.value)} />
    </label>
  );
  const catalogueProducts = catalogue.data?.products ?? [];
  const productListOpen = catalogueOpen && !selectedProduct && (form.kind === 'sell' || productSearch.trim().length > 1);
  const canSave = Boolean(
    form.cardmarketProductId > 0
    && selectedProduct
    && (
      form.kind !== 'exchange'
      || (
        giveLegs.length > 0
        && giveLegs.every((give, index) => give.cardmarketProductId > 0 && give.quantity > 0 && (selectedGiveProducts[giveRowKeys[index] ?? String(index)] || existing))
        && new Set(giveLegs.map((give) => `${give.cardmarketProductId}:${give.language}`)).size === giveLegs.length
      )
    ),
  );
  const giveLegFields = () => giveLegs.map((give, index) => {
    const rowKey = giveRowKeys[index] ?? String(index);
    const inputId = `sealed-give-product-search-${rowKey}`;
    const selected = selectedGiveProducts[rowKey] ?? exchangeProducts.find((candidate) => candidate.product.cardmarketProductId === give.cardmarketProductId && candidate.language === give.language)?.product;
    const query = (giveProductSearch[rowKey] ?? '').trim().toLocaleLowerCase();
    const options = exchangeProducts.filter((candidate) => {
      const signature = `${candidate.product.cardmarketProductId}:${candidate.language}`;
      return (!query || `${candidate.product.name} ${candidate.product.alias ?? ''}`.toLocaleLowerCase().includes(query))
        && (give.language === 'unknown' || candidate.language === give.language)
        && !giveLegs.some((other, otherIndex) => otherIndex !== index && `${other.cardmarketProductId}:${other.language}` === signature);
    });
    const sourceListOpen = Boolean(sourceOpen[rowKey] && !selected);
    const legLots = lots.filter((lot) => (lot.remaining > 0 || manualLots[lot.transaction.id] > 0)
      && lot.transaction.cardmarketProductId === give.cardmarketProductId && lot.transaction.language === give.language);
    return (
      <div key={rowKey} className="space-y-3 rounded-sm border border-border/50 p-3">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-black uppercase tracking-wide text-foreground/65">{t('tcg.sealed.give')} · {index + 1}</p>
          {!existing && giveLegs.length > 1 ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => removeGiveLeg(index, rowKey)} aria-label={t('tcg.sealed.remove_exchange_leg')} title={t('tcg.sealed.remove_exchange_leg')}>
              <Ban aria-hidden="true" />
              {t('tcg.sealed.remove_exchange_leg')}
            </Button>
          ) : null}
        </div>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_120px_120px]">
          <div className="space-y-2">
            <label className="text-xs font-bold text-foreground/65" htmlFor={inputId}>{t('tcg.sealed.exchange_source_label')}</label>
            <div className="relative">
              <Input
                id={inputId}
                className={`pr-10 ${SEALED_FORM_FOCUS_CLASS}`}
                value={selected?.name ?? giveProductSearch[rowKey] ?? (give.cardmarketProductId > 0 ? `#${give.cardmarketProductId}` : '')}
                placeholder={t('tcg.sealed.exchange_source_placeholder')}
                autoComplete="off"
                onFocus={() => setSourceOpen((current) => ({ ...current, [rowKey]: true }))}
                onChange={(event) => {
                  setSelectedGiveProducts((current) => { const next = { ...current }; delete next[rowKey]; return next; });
                  setGiveProductSearch((current) => ({ ...current, [rowKey]: event.target.value }));
                  setSourceOpen((current) => ({ ...current, [rowKey]: true }));
                }}
                disabled={Boolean(existing)}
              />
              <Search className="pointer-events-none absolute right-3 top-3 h-5 w-5 text-foreground/35" aria-hidden="true" />
            </div>
            {sourceListOpen ? (
              <div role="listbox" aria-label={`${t('tcg.sealed.exchange_source_label')} ${index + 1}`} className="max-h-64 overflow-y-auto rounded-sm border border-border bg-card shadow-[var(--shadow-pixel-sm)]">
                {options.length ? options.slice(0, 8).map((candidate) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={false}
                    key={`${candidate.product.cardmarketProductId}-${candidate.language}`}
                    className="group flex min-h-[4.75rem] w-full items-center gap-3 border-b border-border/40 p-2 text-left last:border-0 hover:bg-muted/40 focus-visible:bg-muted/40"
                    onClick={() => selectGiveProduct(index, rowKey, candidate)}
                  >
                    <ProductThumb product={candidate.product} size="sm" />
                    <span className="min-w-0">
                      <span className="line-clamp-2 text-sm font-bold group-hover:text-primary">{candidate.product.name}</span>
                      <span className="mt-1 block text-xs text-foreground/45">{candidate.language.toUpperCase()} · {t('tcg.sealed.available_units', { count: candidate.availableQuantity })}</span>
                    </span>
                  </button>
                )) : <p className="p-3 text-sm text-foreground/50">{t('tcg.sealed.exchange_no_owned_source')}</p>}
              </div>
            ) : null}
          </div>
          {giveQuantityField(index)}
          <label className="space-y-1.5 text-xs font-bold text-foreground/65">
            <span>{t('tcg.sealed.give')} · {t('tcg.sealed.language')}</span>
            <select className={`glass-control h-11 w-full px-3 text-sm ${SEALED_FORM_FOCUS_CLASS}`} value={give.language} onChange={(event) => updateGive(index, { language: event.target.value as SealedProductLanguage })}>
              <option value="unknown">—</option>
              {(['en', 'fr', 'es', 'de', 'it', 'ja'] as const).map((value) => <option key={value} value={value}>{value.toUpperCase()}</option>)}
            </select>
          </label>
        </div>
        {form.allocationMethod === 'manual' ? (
          <div className="rounded-sm bg-primary/5 p-3">
            <p className="text-xs text-foreground/60">{t('tcg.sealed.manual_hint')}</p>
            <div className="mt-3 space-y-2">
              {legLots.length ? legLots.map((lot) => {
                const capacity = lot.remaining + (manualLots[lot.transaction.id] ?? 0);
                return (
                  <label key={lot.transaction.id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate">{dateLabel(lot.transaction.date, language)} · {quantityLabel(capacity, t)}</span>
                    <Input className={`h-9 w-24 ${SEALED_FORM_FOCUS_CLASS}`} type="number" min="0" max={capacity} value={manualLots[lot.transaction.id] ?? 0} onChange={(event) => setManualLots((current) => ({ ...current, [lot.transaction.id]: Math.min(capacity, Math.max(0, Math.floor(Number(event.target.value) || 0))) }))} />
                  </label>
                );
              }) : <p className="text-sm text-foreground/50">{t('tcg.sealed.no_transactions')}</p>}
            </div>
          </div>
        ) : null}
      </div>
    );
  });

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="!overflow-hidden sm:max-w-2xl" aria-busy={busy}>
        <DialogHeader>
          <DialogTitle>{existing ? t('tcg.sealed.edit_transaction') : t('tcg.sealed.add_transaction')}</DialogTitle>
          <DialogDescription>{t('tcg.sealed.private_note')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex min-h-0 flex-col gap-5">
          <div className="min-h-0 max-h-[calc(100dvh-13rem)] overflow-y-auto overscroll-contain pr-1 sm:max-h-[calc(100dvh-15rem)]">
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs font-bold text-foreground/65">
                  <span>{t('tcg.sealed.buy')} / {t('tcg.sealed.sell')} / {t('tcg.sealed.exchange')}</span>
                  <select className={`glass-control h-11 w-full px-3 text-sm ${SEALED_FORM_FOCUS_CLASS}`} value={form.kind} onChange={(event) => handleKindChange(event.target.value as 'buy' | 'sell' | 'exchange')} disabled={Boolean(existing)}>
                    <option value="buy">{t('tcg.sealed.buy')}</option>
                    <option value="sell">{t('tcg.sealed.sell')}</option>
                    <option value="exchange">{t('tcg.sealed.exchange')}</option>
                  </select>
                </label>
                <label className="space-y-1.5 text-xs font-bold text-foreground/65">
                  <span>{t('tcg.sealed.date')}</span>
                  <Input className={SEALED_FORM_FOCUS_CLASS} type="date" max={todayDay()} value={form.date} onChange={(event) => setField('date', event.target.value)} />
                </label>
              </div>
              {form.kind === 'exchange' ? (
                <div className="space-y-4">
                  <div className="space-y-4">
                    {giveLegFields()}
                    {!existing && giveLegs.length < 100 ? (
                      <Button type="button" size="sm" variant="outline" onClick={addGiveLeg}>
                        <Plus aria-hidden="true" />
                        {t('tcg.sealed.add_exchange_leg')}
                      </Button>
                    ) : null}
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-foreground/65" htmlFor="sealed-received-product-search">{t('tcg.sealed.exchange_received_label')}</label>
                    <div className="relative">
                      <Input
                        id="sealed-received-product-search"
                        className={`pr-10 ${SEALED_FORM_FOCUS_CLASS}`}
                        value={selectedProduct?.name ?? (existing && productSearch.trim().length === 0 ? `#${form.cardmarketProductId}` : productSearch)}
                        placeholder={t('tcg.sealed.exchange_received_placeholder')}
                        autoComplete="off"
                        onFocus={() => setCatalogueOpen(true)}
                        onChange={(event) => { setSelectedProduct(undefined); setProductSearch(event.target.value); setCatalogueOpen(true); }}
                        disabled={Boolean(existing && selectedProduct?.cardmarketProductId === existing.cardmarketProductId)}
                      />
                      <Search className="pointer-events-none absolute right-3 top-3 h-5 w-5 text-foreground/35" aria-hidden="true" />
                    </div>
                    {existing && !selectedProduct ? <p className="-mt-1 text-[11px] leading-4 text-foreground/50">{t('tcg.sealed.product_mapping_hint')}</p> : null}
                    {productListOpen ? (
                      <div role="listbox" aria-label={t('tcg.sealed.exchange_received_label')} aria-busy={catalogue.isPending} className="max-h-64 overflow-y-auto rounded-sm border border-border bg-card shadow-[var(--shadow-pixel-sm)]">
                        {catalogue.isPending ? (
                          <p className="p-3 text-sm text-foreground/50">{t('tcg.sealed.loading')}</p>
                        ) : catalogueProducts.length ? catalogueProducts.slice(0, 8).map((product) => (
                          <button type="button" role="option" aria-selected={false} key={product.cardmarketProductId} className="group flex min-h-[4.75rem] w-full items-center gap-3 border-b border-border/40 p-2 text-left last:border-0 hover:bg-muted/40 focus-visible:bg-muted/40" onClick={() => selectProduct(product)}>
                            <ProductThumb product={product} size="sm" />
                            <span className="min-w-0">
                              <span className="line-clamp-2 text-sm font-bold group-hover:text-primary">{product.name}</span>
                              <span className="mt-1 block text-xs text-foreground/45">{product.categoryName} · #{product.cardmarketProductId}</span>
                            </span>
                          </button>
                        )) : <p className="p-3 text-sm text-foreground/50">{t('tcg.sealed.no_catalogue')}</p>}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <label className="text-xs font-bold text-foreground/65" htmlFor="sealed-product-search">{t('tcg.sealed.product')}</label>
                  <div className="relative">
                    <Input
                      id="sealed-product-search"
                      className={`pr-10 ${SEALED_FORM_FOCUS_CLASS}`}
                      value={selectedProduct?.name ?? (existing && productSearch.trim().length === 0 ? `#${form.cardmarketProductId}` : productSearch)}
                      placeholder={form.kind === 'sell' ? t('tcg.sealed.sell_product_placeholder') : t('tcg.sealed.search')}
                      autoComplete="off"
                      onFocus={() => setCatalogueOpen(true)}
                      onChange={(event) => { setSelectedProduct(undefined); setProductSearch(event.target.value); setCatalogueOpen(true); }}
                      disabled={Boolean(existing && selectedProduct?.cardmarketProductId === existing.cardmarketProductId)}
                    />
                    <Search className="pointer-events-none absolute right-3 top-3 h-5 w-5 text-foreground/35" aria-hidden="true" />
                  </div>
                  {existing && !selectedProduct ? <p className="-mt-1 text-[11px] leading-4 text-foreground/50">{t('tcg.sealed.product_mapping_hint')}</p> : null}
                  {productListOpen ? (
                    <div role="listbox" aria-label={t('tcg.sealed.search')} aria-busy={(form.kind === 'buy' || Boolean(existing)) && catalogue.isPending} className="max-h-64 overflow-y-auto rounded-sm border border-border bg-card shadow-[var(--shadow-pixel-sm)]">
                      {form.kind === 'buy' || Boolean(existing) ? (
                        catalogue.isPending ? (
                          <p className="p-3 text-sm text-foreground/50">{t('tcg.sealed.loading')}</p>
                        ) : catalogueProducts.length ? catalogueProducts.slice(0, 8).map((product) => (
                          <button type="button" role="option" aria-selected={false} key={product.cardmarketProductId} className="group flex min-h-[4.75rem] w-full items-center gap-3 border-b border-border/40 p-2 text-left last:border-0 hover:bg-muted/40 focus-visible:bg-muted/40" onClick={() => selectProduct(product)}>
                            <ProductThumb product={product} size="sm" />
                            <span className="min-w-0">
                              <span className="line-clamp-2 text-sm font-bold group-hover:text-primary">{product.name}</span>
                              <span className="mt-1 block text-xs text-foreground/45">{product.categoryName} · #{product.cardmarketProductId}</span>
                            </span>
                          </button>
                        )) : <p className="p-3 text-sm text-foreground/50">{t('tcg.sealed.no_catalogue')}</p>
                      ) : saleProductOptions.length ? saleProductOptions.slice(0, 8).map(({ product, availableQuantity }) => (
                        <button type="button" role="option" aria-selected={false} key={product.cardmarketProductId} className="group flex min-h-[4.75rem] w-full items-center gap-3 border-b border-border/40 p-2 text-left last:border-0 hover:bg-muted/40 focus-visible:bg-muted/40" onClick={() => selectProduct(product)}>
                          <ProductThumb product={product} size="sm" />
                          <span className="min-w-0">
                            <span className="line-clamp-2 text-sm font-bold group-hover:text-primary">{product.name}</span>
                            <span className="mt-1 block text-xs text-foreground/45">{product.categoryName} · {t('tcg.sealed.available_units', { count: availableQuantity })}</span>
                          </span>
                        </button>
                      )) : <p className="p-3 text-sm text-foreground/50">{t('tcg.sealed.no_owned_products')}</p>}
                    </div>
                  ) : null}
                </div>
              )}
              {form.kind === 'exchange' ? (
                <div className="grid gap-3 sm:grid-cols-2">{quantityField()}</div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-3">
                  {quantityField()}
                  {moneyField(t('tcg.sealed.unit_price'), 'unitPriceCents')}
                  {moneyField(t('tcg.sealed.fees'), 'feesCents')}
                </div>
              )}
              {form.kind === 'exchange' ? (
                <div role="status" className="rounded-sm border border-primary/25 bg-primary/5 p-3 text-sm">
                  <p className="font-bold text-primary">{t('tcg.sealed.exchange_cost_basis_hint')}</p>
                  <p className="mt-2 font-black">{formatSealedExchangeSummary(form, productNames) ?? t('tcg.sealed.exchange_summary')}</p>
                </div>
              ) : (
                <>
                  <p className="-mt-2 text-[11px] leading-4 text-foreground/45">
                    {t('tcg.sealed.currency_hint', { defaultValue: 'EUR · enter 12 or 12,50 — the decimal separator is optional.' })}
                  </p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {moneyField(t('tcg.sealed.shipping'), 'shippingCents')}
                    {form.kind === 'buy' ? moneyField(t('tcg.sealed.discount'), 'discountCents') : moneyField(t('tcg.sealed.payment_fees'), 'paymentFeesCents')}
                    {form.kind === 'sell' ? moneyField(t('tcg.sealed.other_costs'), 'otherCostsCents') : <span />}
                  </div>
                </>
              )}
              <div className={`grid gap-3 ${form.kind === 'exchange' ? 'sm:grid-cols-2' : 'sm:grid-cols-2'}`}>
                <label className="space-y-1.5 text-xs font-bold text-foreground/65">
                  <span>{form.kind === 'exchange' ? `${t('tcg.sealed.receive')} · ` : ''}{t('tcg.sealed.language')}</span>
                  <select className={`glass-control h-11 w-full px-3 text-sm ${SEALED_FORM_FOCUS_CLASS}`} value={form.language} onChange={(event) => setField('language', event.target.value as SealedProductLanguage)}>
                    <option value="unknown">—</option>
                    {(['en', 'fr', 'es', 'de', 'it', 'ja'] as const).map((value) => <option key={value} value={value}>{value.toUpperCase()}</option>)}
                  </select>
                </label>
                <label className="space-y-1.5 text-xs font-bold text-foreground/65">
                  <span>{t('tcg.sealed.allocation')}</span>
                  <select className={`glass-control h-11 w-full px-3 text-sm ${SEALED_FORM_FOCUS_CLASS}`} value={form.allocationMethod} onChange={(event) => setField('allocationMethod', event.target.value as 'fifo' | 'manual')} disabled={form.kind === 'buy'}>
                    <option value="fifo">{t('tcg.sealed.fifo')}</option>
                    <option value="manual">{t('tcg.sealed.manual')}</option>
                  </select>
                </label>
              </div>
              {form.kind === 'sell' && form.allocationMethod === 'manual' ? (
                <div className="rounded-sm border border-primary/25 bg-primary/5 p-3">
                  <p className="text-xs text-foreground/60">{t('tcg.sealed.manual_hint')}</p>
                  <div className="mt-3 space-y-2">
                    {availableLots.length ? availableLots.map((lot) => {
                      const capacity = lot.remaining + (manualLots[lot.transaction.id] ?? 0);
                      return (
                        <label key={lot.transaction.id} className="flex items-center justify-between gap-3 text-sm">
                          <span className="min-w-0 truncate">{dateLabel(lot.transaction.date, language)} · {quantityLabel(capacity, t)}</span>
                          <Input className={`h-9 w-24 ${SEALED_FORM_FOCUS_CLASS}`} type="number" min="0" max={capacity} value={manualLots[lot.transaction.id] ?? 0} onChange={(event) => setManualLots((current) => ({ ...current, [lot.transaction.id]: Math.min(capacity, Math.max(0, Math.floor(Number(event.target.value) || 0))) }))} />
                        </label>
                      );
                    }) : <p className="text-sm text-foreground/50">{t('tcg.sealed.no_transactions')}</p>}
                  </div>
                </div>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2">
                {textField(t('tcg.sealed.platform'), 'platform')}
                {textField(t('tcg.sealed.counterparty'), 'counterparty')}
                {textField(t('tcg.sealed.storage'), 'storage')}
              </div>
              <label className="space-y-1.5 text-xs font-bold text-foreground/65">
                <span>{t('tcg.sealed.notes')}</span>
                <Textarea className={SEALED_FORM_FOCUS_CLASS} value={form.notes} onChange={(event) => setField('notes', event.target.value)} maxLength={4000} />
              </label>
            </div>
          </div>
          {error ? <p role="alert" className="rounded-sm border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</p> : null}
          <DialogFooter className="shrink-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{t('tcg.sealed.cancel')}</Button>
            <Button type="submit" disabled={busy || !canSave} aria-busy={busy}>
              {busy ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Check aria-hidden="true" />}
              {busy ? t('common.saving_changes') : t('tcg.sealed.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
