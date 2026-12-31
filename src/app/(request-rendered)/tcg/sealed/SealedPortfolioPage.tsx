'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownRight,
  ArrowUpRight,
  Ban,
  BarChart3,
  Boxes,
  CalendarDays,
  CloudOff,
  Database,
  Download,
  Loader2,
  LockKeyhole,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShoppingCart,
  TrendingUp,
  WalletCards,
} from 'lucide-react';
import Header from '@/components/layout/Header';
import { SyncRequiredPanel } from '@/components/auth/SyncRequiredPanel';
import { SyncStatusPanel } from '@/components/auth/SyncStatusPanel';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useSyncAccessStatus } from '@/hooks/useSyncAccessStatus';
import { useMounted } from '@/hooks/useMounted';
import { useClientLanguage, useLocaleHref } from '@/hooks/useLocaleHref';
import { useTranslation } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { Button, buttonVariants } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  getSealedExchangeProducts,
  getSealedSaleProducts,
} from '@/lib/tcg-sealed-sale-products';
import {
  createSealedTransaction,
  downloadSealedExport,
  fetchPublicSealedCatalogue,
  fetchSealedCatalogue,
  fetchSealedOverview,
  fetchSealedProduct,
  fetchSealedSources,
  fetchSealedTransactions,
  updateSealedTransaction,
  voidSealedTransaction,
  type SealedCatalogueResponse,
  type SealedOverviewResponse,
  type SealedProductDetailResponse,
  type SealedSourcesResponse,
} from '@/lib/api/tcg-sealed';
import { SealedWorkspaceNavigation } from '@/components/tcg/SealedWorkspaceNavigation';
import {
  dateLabel,
  dayShift,
  money,
  percent,
  presentSealedError,
  quantityLabel,
  todayDay,
  transactionGiveLegs,
  transactionGiveProducts,
  type SealedTranslateFn,
} from '@/lib/tcg-sealed-presentation';
import {
  ErrorPanel,
  LoadingState,
  MetricLine,
  PriceStatus,
  ProductThumb,
  SealedCollectionProductIdentity,
  StatCard,
  TransactionRow,
  type VoidFeedbackProps,
} from '@/components/tcg/sealed/SealedSharedPrimitives';
import {
  SealedTransactionFormDialog,
  type SealedFormState,
} from '@/components/tcg/sealed/SealedTransactionFormDialog';
import {
  ProductView,
  PublicMarketCatalogueView,
} from '@/components/tcg/sealed/SealedMarketAndProductViews';
import type {
  SealedProduct,
  SealedTransaction,
  SealedTransactionDraft,
} from '@primedex/core';

type SealedView = 'dashboard' | 'collection' | 'journal' | 'sales' | 'cashflow' | 'analytics' | 'catalogue' | 'market' | 'sources' | 'product';
type PeriodPreset = 'all' | '1' | '7' | '30' | 'year' | 'custom';

function PortfolioChart({
  history,
  language,
  label,
  chartLabel,
}: {
  history: SealedOverviewResponse['history'];
  language: string;
  label: string;
  chartLabel: string;
}) {
  const points = history.filter((point) => point.valueCents !== null);
  if (points.length < 2) {
    return (
      <div className="flex min-h-56 items-center justify-center rounded-sm border border-dashed border-border/70 text-sm text-muted-foreground">
        {label}
      </div>
    );
  }
  const values = points.map((point) => point.valueCents as number);
  const min = Math.min(...values, 0);
  const max = Math.max(...values, 1);
  const range = Math.max(1, max - min);
  const coordinates = points
    .map((point, index) => `${(index / (points.length - 1)) * 100},${100 - (((point.valueCents as number) - min) / range) * 82 - 9}`)
    .join(' ');
  return (
    <div className="rounded-sm border border-border/60 bg-background/20 p-3">
      <div className="mb-3 flex items-center justify-between gap-3 text-[10px] font-black uppercase tracking-[0.12em] text-muted-foreground">
        <span className="inline-flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-primary" aria-hidden="true" />
          {chartLabel}
        </span>
        <span>EUR</span>
      </div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-56 w-full overflow-visible" role="img" aria-label={chartLabel}>
        <defs>
          <linearGradient id="sealed-portfolio-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--primary)" stopOpacity=".26" />
            <stop offset="1" stopColor="var(--primary)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <polyline points={`0,100 ${coordinates} 100,100`} fill="url(#sealed-portfolio-fill)" stroke="none" />
        <polyline points={coordinates} fill="none" stroke="var(--primary)" strokeWidth="1.3" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mt-2 flex justify-between text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
        <span>{dateLabel(points[0]?.day, language)}</span>
        <span>{money(points.at(-1)?.valueCents, language)}</span>
        <span>{dateLabel(points.at(-1)?.day, language)}</span>
      </div>
      <p className="sr-only">{label}: {money(points.at(-1)?.valueCents, language)} au {dateLabel(points.at(-1)?.day, language)}.</p>
    </div>
  );
}

function PeriodBar({
  view,
  preset,
  from,
  to,
  t,
  onPreset,
  onFrom,
  onTo,
}: {
  view: SealedView;
  preset: PeriodPreset;
  from: string;
  to: string;
  t: SealedTranslateFn;
  onPreset: (preset: PeriodPreset) => void;
  onFrom: (value: string) => void;
  onTo: (value: string) => void;
}) {
  if (!['dashboard', 'journal', 'sales', 'cashflow', 'analytics'].includes(view)) return null;
  return (
    <div className="mb-6 flex flex-col gap-3 rounded-xl border border-border/60 bg-card/55 p-3 shadow-[var(--shadow-pixel-sm)] sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-primary/30 bg-primary/10 text-primary">
          <CalendarDays className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.14em] text-foreground/50">{t('tcg.sealed.period')}</p>
          <p className="mt-0.5 text-xs text-foreground/55">{t(`tcg.sealed.${preset === 'all' ? 'period_since_start' : preset === '1' ? 'today' : preset === '7' ? 'last_7_days' : preset === '30' ? 'last_30_days' : preset === 'year' ? 'current_year' : 'custom'}`)}</p>
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <label className="space-y-1 text-[10px] font-black uppercase tracking-[0.12em] text-foreground/50">
          <span className="sr-only">{t('tcg.sealed.period')}</span>
          <select className="glass-control min-h-11 min-w-52 px-3 text-sm normal-case tracking-normal" value={preset} onChange={(event) => onPreset(event.target.value as PeriodPreset)}>
            <option value="all">{t('tcg.sealed.period_since_start')}</option>
            <option value="1">{t('tcg.sealed.today')}</option>
            <option value="7">{t('tcg.sealed.last_7_days')}</option>
            <option value="30">{t('tcg.sealed.last_30_days')}</option>
            <option value="year">{t('tcg.sealed.current_year')}</option>
            <option value="custom">{t('tcg.sealed.custom')}</option>
          </select>
        </label>
        {preset === 'custom' ? (
          <>
            <label className="space-y-1 text-[10px] font-black uppercase tracking-[0.12em] text-foreground/50">
              <span>{t('tcg.sealed.from')}</span>
              <Input type="date" value={from} max={to || todayDay()} onChange={(event) => onFrom(event.target.value)} />
            </label>
            <label className="space-y-1 text-[10px] font-black uppercase tracking-[0.12em] text-foreground/50">
              <span>{t('tcg.sealed.to')}</span>
              <Input type="date" value={to} max={todayDay()} min={from || undefined} onChange={(event) => onTo(event.target.value)} />
            </label>
          </>
        ) : null}
      </div>
    </div>
  );
}

function EmptyPortfolio({
  t,
  localizedHref,
  onAdd,
}: {
  t: SealedTranslateFn;
  localizedHref: (path: string) => string;
  onAdd?: () => void;
}) {
  return (
    <Card className="border-primary/25 bg-primary/[0.04] p-0">
      <CardContent className="p-0">
        <div className="grid md:grid-cols-[minmax(0,1.15fr)_minmax(18rem,0.85fr)]">
          <div className="p-6 sm:p-8">
            <div className="flex h-12 w-12 items-center justify-center rounded-sm border border-primary/35 bg-primary/10 text-primary">
              <Boxes className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="mt-5 text-2xl font-black tracking-tight">{t('tcg.sealed.empty')}</h2>
            <p className="mt-3 max-w-xl text-sm leading-6 text-foreground/60">{t('tcg.sealed.empty_description')}</p>
            <div className="mt-6 flex flex-wrap gap-2">
              {onAdd ? <Button type="button" onClick={onAdd}><Plus aria-hidden="true" />{t('tcg.sealed.add_transaction')}</Button> : null}
              <Link href={localizedHref('/tcg/sealed/catalogue')} className={buttonVariants({ variant: 'outline' })}>{t('tcg.sealed.catalogue')}</Link>
            </div>
          </div>
          <div className="border-t border-border/60 bg-background/15 p-6 md:border-l md:border-t-0 sm:p-8">
            <p className="text-[10px] font-black uppercase tracking-[0.14em] text-foreground/45">{t('tcg.sealed.empty_steps')}</p>
            <ol className="mt-4 space-y-4">
              {[t('tcg.sealed.empty_step_one'), t('tcg.sealed.empty_step_two'), t('tcg.sealed.empty_step_three')].map((step, index) => (
                <li key={step} className="flex gap-3 text-sm leading-5 text-foreground/65">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-primary/30 bg-primary/10 text-xs font-black text-primary">{index + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function SealedPortfolioPage({ view: rawView, productId }: { view: string; productId?: number }) {
  const { t } = useTranslation();
  const mounted = useMounted();
  const language = useClientLanguage();
  const localizedHref = useLocaleHref();
  const { loading: authLoading, user } = useAuth();
  const syncStatus = useSyncAccessStatus();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<SealedFormState | null>(null);
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('all');
  const [periodFrom, setPeriodFrom] = useState('');
  const [periodTo, setPeriodTo] = useState(todayDay);
  const [rangeGroup, setRangeGroup] = useState<'day' | 'month' | 'year'>('month');
  const [catalogueQuery, setCatalogueQuery] = useState('');
  const [cataloguePage, setCataloguePage] = useState(0);
  const [marketQuery, setMarketQuery] = useState('');
  const [marketPage, setMarketPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>(null);
  const [voidFailure, setVoidFailure] = useState<SealedTransaction | null>(null);
  const saveGuard = useRef(false);
  const voidGuard = useRef(false);
  const view: SealedView = rawView === 'product' || (rawView === 'products' && productId)
    ? 'product'
    : (['dashboard', 'collection', 'journal', 'sales', 'cashflow', 'analytics', 'catalogue', 'market', 'sources'].includes(rawView) ? rawView as SealedView : 'dashboard');
  const hasProductId = productId !== undefined && Number.isFinite(productId);
  const ready = mounted && !authLoading && Boolean(user);
  const overview = useQuery<SealedOverviewResponse>({
    queryKey: ['tcg-sealed', 'overview', rangeGroup, periodFrom, periodTo],
    queryFn: ({ signal }) => fetchSealedOverview({ from: periodFrom || undefined, to: periodTo, group: rangeGroup, signal }),
    enabled: ready && view !== 'market',
    networkMode: 'always',
  });
  const transactions = useQuery({
    queryKey: ['tcg-sealed', 'transactions'],
    queryFn: ({ signal }) => fetchSealedTransactions(true, signal),
    enabled: ready && ['journal', 'sales'].includes(view),
    networkMode: 'always',
  });
  const catalogue = useQuery<SealedCatalogueResponse>({
    queryKey: ['tcg-sealed', 'catalogue', catalogueQuery, cataloguePage],
    queryFn: ({ signal }) => fetchSealedCatalogue(catalogueQuery, cataloguePage, signal),
    enabled: ready && view === 'catalogue',
    networkMode: 'always',
  });
  const publicMarket = useQuery<SealedCatalogueResponse>({
    queryKey: ['tcg-sealed', 'public-market', marketQuery, marketPage],
    queryFn: ({ signal }) => fetchPublicSealedCatalogue(marketQuery, marketPage, signal),
    enabled: view === 'market',
    networkMode: 'always',
  });
  const sources = useQuery<SealedSourcesResponse>({
    queryKey: ['tcg-sealed', 'sources'],
    queryFn: ({ signal }) => fetchSealedSources(signal),
    enabled: ready && view === 'sources',
    networkMode: 'always',
  });
  const productDetail = useQuery<SealedProductDetailResponse>({
    queryKey: ['tcg-sealed', 'product', productId],
    queryFn: ({ signal }) => fetchSealedProduct(productId as number, signal),
    enabled: ready && view === 'product' && hasProductId,
    networkMode: 'always',
  });
  const invalidate = () => { void queryClient.invalidateQueries({ queryKey: ['tcg-sealed'] }); };
  const saveMutation = useMutation({
    mutationFn: ({ draft, existing }: { draft: SealedTransactionDraft; existing?: SealedTransaction }) =>
      existing ? updateSealedTransaction({ ...existing, ...draft }, overview.data?.revision) : createSealedTransaction(draft, overview.data?.revision),
    onSuccess: () => { setForm(null); invalidate(); toast.success(t('tcg.sealed.transaction_saved')); },
    onSettled: () => { saveGuard.current = false; },
  });
  const voidMutation = useMutation({
    mutationFn: (transaction: SealedTransaction) => voidSealedTransaction(transaction, overview.data?.revision),
    onSuccess: () => { setVoidFailure(null); invalidate(); toast.success(t('tcg.sealed.transaction_voided')); },
    onError: (_error, transaction) => { setVoidFailure(transaction); invalidate(); },
    onSettled: () => { voidGuard.current = false; },
  });
  const saleProducts = useMemo(() => getSealedSaleProducts(overview.data?.positions ?? []), [overview.data?.positions]);
  const exchangeProducts = useMemo(() => getSealedExchangeProducts(overview.data?.positions ?? []), [overview.data?.positions]);
  const transactionProducts = useMemo(() => new Map([
    ...(overview.data?.positions ?? []).map((position) => [position.product.cardmarketProductId, position.product] as const),
    ...exchangeProducts.map(({ product }) => [product.cardmarketProductId, product] as const),
    ...(catalogue.data?.products ?? []).map((product) => [product.cardmarketProductId, product] as const),
  ]), [catalogue.data?.products, exchangeProducts, overview.data?.positions]);
  const openForm = (state: SealedFormState = {}) => { saveMutation.reset(); setForm(state); };
  const changePeriod = (preset: PeriodPreset) => {
    const today = todayDay();
    setPeriodPreset(preset);
    setPeriodTo(today);
    if (preset === 'all') setPeriodFrom('');
    else if (preset === 'year') setPeriodFrom(`${today.slice(0, 4)}-01-01`);
    else if (preset === 'custom') setPeriodFrom('');
    else setPeriodFrom(dayShift(today, -(Number(preset) - 1)));
  };
  const saveTransaction = (draft: SealedTransactionDraft, existing?: SealedTransaction) => {
    if (saveGuard.current) return;
    saveGuard.current = true;
    saveMutation.mutate({ draft, existing });
  };
  const startVoid = (transaction: SealedTransaction) => {
    if (voidGuard.current) return;
    voidGuard.current = true;
    voidMutation.reset();
    setVoidFailure(null);
    voidMutation.mutate(transaction);
  };
  const onVoid = (transaction: SealedTransaction) => {
    if (voidGuard.current) return;
    if (window.confirm(t('tcg.sealed.cancel_confirm'))) startVoid(transaction);
  };
  const retryVoid = () => {
    if (!voidFailure || voidGuard.current) return;
    startVoid(voidFailure);
  };
  const exportFile = async (format: 'json' | 'csv') => {
    setExporting(true);
    setExportError(null);
    try {
      const blob = await downloadSealedExport(format);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `lunidex-sealed-portfolio.${format}`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(error);
    } finally {
      setExporting(false);
    }
  };

  if (view === 'market') {
    return (
      <PageFrame>
        <SealedWorkspaceNavigation view="market" />
        <PublicMarketCatalogueView
          data={publicMarket.data}
          error={publicMarket.error ?? (publicMarket.isPaused && !publicMarket.data ? new Error('Failed to fetch') : null)}
          query={marketQuery}
          page={marketPage}
          language={language}
          t={t}
          loading={publicMarket.isPending && !publicMarket.isPaused}
          onQuery={(value) => { setMarketQuery(value); setMarketPage(0); }}
          onPage={setMarketPage}
          onRetry={() => void publicMarket.refetch()}
        />
      </PageFrame>
    );
  }

  const navigationView = view === 'product' ? 'portfolio-product' : view;
  const privateTitleKey = view === 'product'
    ? 'tcg.sealed.product'
    : view === 'collection'
      ? 'tcg.sealed.my_products'
      : view === 'catalogue'
        ? 'tcg.sealed.reference_catalogue'
        : `tcg.sealed.${view}`;
  const privatePageContext = (
    <>
      <SealedWorkspaceNavigation view={navigationView} currentLabel={view === 'product' ? t('tcg.sealed.product') : undefined} />
      <section className="mb-5 max-w-3xl" aria-labelledby="sealed-page-title">
        <h1 id="sealed-page-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">
          {t(privateTitleKey)}
        </h1>
        <p className="mt-1.5 text-sm leading-6 text-foreground/60">{t('tcg.sealed.subtitle')}</p>
      </section>
    </>
  );

  if (authLoading || !mounted) return <PageFrame>{privatePageContext}<LoadingState label={t('tcg.sealed.loading')} /></PageFrame>;
  if (!user || syncStatus === 'unauthenticated') return <PageFrame>{privatePageContext}<SyncRequiredPanel headingLevel={2} /></PageFrame>;
  if (syncStatus !== 'ready') return <PageFrame>{privatePageContext}<SyncStatusPanel status={syncStatus} headingLevel={2} /></PageFrame>;

  const currentOverview = overview.data;
  const overviewError = overview.error;
  const overviewPaused = overview.isPaused && !currentOverview;
  const overviewLoading = overview.isPending && !overview.isPaused;
  const overviewErrorPresentation = overviewError ? presentSealedError(overviewError, t) : null;
  const overviewDependentView = ['dashboard', 'collection', 'journal', 'sales', 'cashflow', 'analytics'].includes(view);
  const transactionsLoading = transactions.isPending && !transactions.isPaused;
  const transactionsError = transactions.error ?? (transactions.isPaused && !transactions.data ? new Error('Failed to fetch') : null);
  const catalogueLoading = catalogue.isPending && !catalogue.isPaused;
  const catalogueError = catalogue.error ?? (catalogue.isPaused && !catalogue.data ? new Error('Failed to fetch') : null);
  const sourcesLoading = sources.isPending && !sources.isPaused;
  const sourcesError = sources.error ?? (sources.isPaused && !sources.data ? new Error('Failed to fetch') : null);
  const productLoading = hasProductId && productDetail.isPending && !productDetail.isPaused;
  const productError = productDetail.error ?? (productDetail.isPaused && !productDetail.data ? new Error('Failed to fetch') : null);

  return (
    <PageFrame>
      <SealedWorkspaceNavigation view={navigationView} currentLabel={view === 'product' ? t('tcg.sealed.product') : undefined} />
      <section className="page-header-surface relative mb-5 overflow-hidden p-4 sm:p-5">
        <div className="pointer-events-none absolute -right-24 -top-24 h-56 w-56 rounded-full bg-primary/10 blur-3xl" aria-hidden="true" />
        <div className="relative flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t(privateTitleKey)}</h1>
              <span aria-hidden="true" className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary/40 px-2.5 py-1 text-xs font-medium text-muted-foreground">
                <LockKeyhole className="h-3.5 w-3.5 text-primary" />
                {t('tcg.sealed.private_badge')}
              </span>
            </div>
            <p className="mt-1.5 max-w-2xl text-sm leading-6 text-foreground/60">{t('tcg.sealed.subtitle')}</p>
          </div>
          <div className="flex w-full flex-col gap-2 sm:flex-row sm:flex-wrap xl:w-auto xl:justify-end">
            <Button className="w-full sm:w-auto" type="button" onClick={() => openForm()} disabled={Boolean(overviewError && !currentOverview)}>
              <Plus aria-hidden="true" />
              {t('tcg.sealed.add_transaction')}
            </Button>
            <Button className="w-full sm:w-auto" type="button" variant="ghost" onClick={() => void exportFile('csv')} disabled={exporting || Boolean(overviewError && !currentOverview)}>
              <Download aria-hidden="true" />
              {exporting ? t('tcg.sealed.exporting') : t('tcg.sealed.export_csv')}
            </Button>
          </div>
        </div>
      </section>
      {!overviewError || currentOverview ? (
        <PeriodBar
          view={view}
          preset={periodPreset}
          from={periodFrom}
          to={periodTo}
          t={t}
          onPreset={changePeriod}
          onFrom={(value) => { setPeriodPreset('custom'); setPeriodFrom(value); }}
          onTo={(value) => { setPeriodPreset('custom'); setPeriodTo(value); }}
        />
      ) : null}
      {overviewError && (currentOverview || !overviewDependentView) ? <ErrorPanel error={overviewError} compact onRetry={() => void overview.refetch()} t={t} /> : null}
      {overviewDependentView && (overviewError || overviewPaused) && !currentOverview && (overviewPaused || overviewErrorPresentation?.unavailable) ? <UnavailablePortfolioState t={t} onRetry={() => void overview.refetch()} /> : null}
      {overviewDependentView && overviewError && !currentOverview && !overviewErrorPresentation?.unavailable ? <ErrorPanel error={overviewError} onRetry={() => void overview.refetch()} t={t} /> : null}
      {exportError ? <ErrorPanel error={exportError} onRetry={() => void exportFile('csv')} compact t={t} /> : null}
      {overviewDependentView ? (
        overviewLoading ? <LoadingState label={t('tcg.sealed.loading')} /> : currentOverview ? (
          <>
            {view === 'dashboard' ? <DashboardView data={currentOverview} language={language} t={t} localizedHref={localizedHref} onAdd={() => openForm()} /> : null}
            {view === 'collection' ? <CollectionView data={currentOverview} language={language} t={t} localizedHref={localizedHref} onAdd={(product) => openForm({ product, kind: 'buy' })} /> : null}
            {view === 'journal' ? (
              <JournalView
                data={currentOverview}
                transactions={transactions.data?.transactions ?? []}
                products={transactionProducts}
                loading={transactionsLoading}
                error={transactionsError}
                language={language}
                t={t}
                onAdd={() => openForm()}
                onEdit={(transaction) => openForm({
                  transaction,
                  product: transactionProducts.get(transaction.cardmarketProductId),
                  giveProducts: transactionGiveProducts(transaction, transactionProducts),
                })}
                onVoid={onVoid}
                onRetry={() => void transactions.refetch()}
                voidingTransactionId={voidMutation.isPending ? voidMutation.variables?.id ?? null : null}
                voidFailureTransactionId={voidFailure?.id ?? null}
                voidError={voidMutation.error ? presentSealedError(voidMutation.error, t).message : undefined}
                onRetryVoid={retryVoid}
              />
            ) : null}
            {view === 'sales' ? (
              <SalesView
                data={currentOverview}
                language={language}
                t={t}
                onEdit={(transaction) => openForm({ transaction, product: transactionProducts.get(transaction.cardmarketProductId) })}
                onVoid={onVoid}
                voidingTransactionId={voidMutation.isPending ? voidMutation.variables?.id ?? null : null}
                voidFailureTransactionId={voidFailure?.id ?? null}
                voidError={voidMutation.error ? presentSealedError(voidMutation.error, t).message : undefined}
                onRetryVoid={retryVoid}
              />
            ) : null}
            {view === 'cashflow' ? <CashflowView data={currentOverview} language={language} t={t} group={rangeGroup} onGroupChange={setRangeGroup} /> : null}
            {view === 'analytics' ? <AnalyticsView data={currentOverview} language={language} t={t} /> : null}
          </>
        ) : null
      ) : (
        <>
          {view === 'catalogue' ? (
            <CatalogueView
              data={catalogue.data}
              error={catalogueError}
              query={catalogueQuery}
              page={cataloguePage}
              language={language}
              t={t}
              onQuery={(value) => { setCatalogueQuery(value); setCataloguePage(0); }}
              onPage={setCataloguePage}
              onAdd={(product) => openForm({ product, kind: 'buy' })}
              onRetry={() => void catalogue.refetch()}
              loading={catalogueLoading}
            />
          ) : null}
          {view === 'sources' ? <SourcesView data={sources.data} loading={sourcesLoading} error={sourcesError} language={language} t={t} onRetry={() => void sources.refetch()} /> : null}
          {view === 'product' ? (
            <ProductView
              data={productDetail.data}
              loading={productLoading}
              error={productError}
              language={language}
              t={t}
              localizedHref={localizedHref}
              onAdd={(product) => openForm({ product, kind: 'buy' })}
              onEdit={(transaction) => {
                const products = new Map((productDetail.data?.products ?? []).map((product) => [product.cardmarketProductId, product]));
                return openForm({
                  transaction,
                  product: products.get(transaction.cardmarketProductId),
                  giveProducts: transactionGiveProducts(transaction, products),
                });
              }}
              onVoid={onVoid}
              onRetry={() => void (hasProductId ? productDetail.refetch() : overview.refetch())}
              voidingTransactionId={voidMutation.isPending ? voidMutation.variables?.id ?? null : null}
              voidFailureTransactionId={voidFailure?.id ?? null}
              voidError={voidMutation.error ? presentSealedError(voidMutation.error, t).message : undefined}
              onRetryVoid={retryVoid}
            />
          ) : null}
        </>
      )}
      {!(overviewDependentView && (overviewError || overviewPaused) && !currentOverview) ? <p className="mt-8 text-center text-xs text-foreground/40">{t('tcg.sealed.private_note')}</p> : null}
      {form ? (
        <SealedTransactionFormDialog
          state={form}
          products={catalogue.data?.products ?? []}
          ownedProducts={saleProducts}
          exchangeProducts={exchangeProducts}
          lots={currentOverview?.lots ?? []}
          language={language}
          t={t}
          onClose={() => setForm(null)}
          onSave={saveTransaction}
          error={saveMutation.error ? presentSealedError(saveMutation.error, t).message : undefined}
          busy={saveMutation.isPending}
        />
      ) : null}
    </PageFrame>
  );
}

function PageFrame({ children }: { children: React.ReactNode }) {
  return <div className="app-page"><Header /><main className="page-shell page-shell--header-offset relative pb-32 outline-none">{children}</main></div>;
}

function UnavailablePortfolioState({ t, onRetry }: { t: SealedTranslateFn; onRetry: () => void }) {
  return (
    <Card className="border-amber-300/30 bg-amber-300/[0.04] p-0">
      <CardContent className="p-0">
        <div className="grid md:grid-cols-[minmax(0,1.2fr)_minmax(17rem,0.8fr)]">
          <div className="p-6 sm:p-8">
            <div className="flex h-12 w-12 items-center justify-center rounded-sm border border-amber-300/35 bg-amber-300/10 text-amber-200"><CloudOff className="h-6 w-6" aria-hidden="true" /></div>
            <p className="mt-5 text-[10px] font-black uppercase tracking-[0.14em] text-amber-200/80">{t('tcg.sealed.service_status')}</p>
            <h2 className="mt-2 text-2xl font-black tracking-tight">{t('tcg.sealed.unavailable_title')}</h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-foreground/65">{process.env.NODE_ENV === 'development' ? t('tcg.sealed.local_unavailable_description') : t('tcg.sealed.unavailable_description')}</p>
            <Button type="button" variant="outline" className="mt-6" onClick={onRetry}><RefreshCw aria-hidden="true" />{t('tcg.sealed.retry')}</Button>
          </div>
          <div className="border-t border-border/60 bg-background/15 p-6 md:border-l md:border-t-0 sm:p-8">
            <div className="flex items-start gap-3"><Database className="mt-0.5 h-5 w-5 shrink-0 text-amber-200" aria-hidden="true" /><div><p className="text-sm font-bold">{t('tcg.sealed.connection_check')}</p><p className="mt-1 text-xs leading-5 text-foreground/55">{t('tcg.sealed.connection_check_pending')}</p></div></div>
            <div className="mt-5 flex items-start gap-3"><LockKeyhole className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" /><div><p className="text-sm font-bold">{t('tcg.sealed.private_badge')}</p><p className="mt-1 text-xs leading-5 text-foreground/55">{t('tcg.sealed.private_note')}</p></div></div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function DashboardView({ data, language, t, localizedHref, onAdd }: { data: SealedOverviewResponse; language: string; t: SealedTranslateFn; localizedHref: (path: string) => string; onAdd: () => void }) {
  const totalTone = data.totals.totalCents === null ? 'default' : data.totals.totalCents >= 0 ? 'positive' : 'negative';

  if (data.totals.bought === 0) {
    return <EmptyPortfolio t={t} localizedHref={localizedHref} onAdd={onAdd} />;
  }

  return (
    <div className="sealed-dashboard space-y-6">
      <section className="sealed-dashboard-metrics grid gap-3 sm:grid-cols-2 xl:grid-cols-5" aria-label={t('tcg.sealed.portfolio')}>
        <StatCard
          icon={WalletCards}
          label={t('tcg.sealed.value')}
          value={money(data.totals.valueCents, language)}
          hint={data.totals.missingPrices ? `${data.totals.missingPrices} ${t('tcg.sealed.missing_prices').toLowerCase()}` : undefined}
        />
        <StatCard icon={Boxes} label={t('tcg.sealed.cost')} value={money(data.totals.costCents, language)} />
        <StatCard icon={TrendingUp} label={t('tcg.sealed.total')} value={money(data.totals.totalCents, language)} tone={totalTone} />
        <StatCard
          icon={ShoppingCart}
          label={t('tcg.sealed.cash_flow')}
          value={money(data.totals.cashFlowCents, language)}
          tone={data.totals.cashFlowCents >= 0 ? 'positive' : 'negative'}
        />
        <StatCard
          icon={Package}
          label={t('tcg.sealed.units')}
          value={String(data.totals.units)}
          hint={`${data.totals.distinct} ${t('tcg.sealed.collection').toLowerCase()}`}
        />
      </section>

      <section className="grid gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(17rem,0.9fr)]" aria-label={t('tcg.sealed.analytics')}>
        <Card className="sealed-dashboard-history-card">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-primary" aria-hidden="true" />
              {t('tcg.sealed.portfolio')}
            </CardTitle>
          </CardHeader>
          <CardContent className="sealed-dashboard-chart">
            <PortfolioChart
              history={data.history}
              language={language}
              label={t('tcg.sealed.no_history')}
              chartLabel={t('tcg.sealed.portfolio')}
            />
          </CardContent>
        </Card>

        <Card className="sealed-dashboard-change-card">
          <CardHeader><CardTitle>{t('tcg.sealed.recent_change')}</CardTitle></CardHeader>
          <CardContent className="sealed-dashboard-change-list space-y-2">
            {data.recent.map((item) => {
              const isPositive = item.deltaCents !== null && item.deltaCents >= 0;
              const ChangeIcon = isPositive ? ArrowUpRight : ArrowDownRight;
              return (
                <div key={item.days} className="sealed-dashboard-change flex items-center justify-between gap-3 rounded-sm border border-border/50 bg-background/20 px-3 py-2.5">
                  <span className="text-sm font-bold">{item.days}d</span>
                  <span className={`flex items-center gap-1 text-sm font-semibold tabular-nums ${isPositive ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                    <ChangeIcon className="h-4 w-4" aria-hidden="true" />
                    {money(item.deltaCents, language)}
                  </span>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </section>

      <Card className="sealed-dashboard-period-card">
        <CardHeader><CardTitle>{t('tcg.sealed.period')}</CardTitle></CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MetricLine label={t('tcg.sealed.buy')} value={money(data.period.buysCents, language)} />
          <MetricLine label={t('tcg.sealed.net')} value={money(data.period.netSalesCents, language)} />
          <MetricLine label={t('tcg.sealed.realized')} value={money(data.period.realizedCents, language)} />
          <MetricLine label={t('tcg.sealed.cash_flow')} value={money(data.period.cashFlowCents, language)} />
        </CardContent>
      </Card>

      <PositionTable data={data} language={language} t={t} />
    </div>
  );
}

function PositionTable({ data, language, t }: { data: SealedOverviewResponse; language: string; t: SealedTranslateFn }) {
  const positions = data.positions.filter((position) => position.quantity > 0).slice(0, 12);

  return (
    <Card className="sealed-dashboard-position-table">
      <CardHeader><CardTitle>{t('tcg.sealed.collection')}</CardTitle></CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-sm">
            <caption className="sr-only">{t('tcg.sealed.collection')}</caption>
            <thead className="border-b border-border/50 text-[10px] font-black uppercase tracking-[0.12em] text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-3">{t('tcg.sealed.product')}</th>
                <th scope="col" className="px-4 py-3">{t('tcg.sealed.stock')}</th>
                <th scope="col" className="px-4 py-3">{t('tcg.sealed.cost')}</th>
                <th scope="col" className="px-4 py-3">{t('tcg.sealed.value')}</th>
                <th scope="col" className="px-4 py-3">{t('tcg.sealed.latent')}</th>
              </tr>
            </thead>
            <tbody>
              {positions.map((position) => (
                <tr key={`${position.cardmarketProductId}-${position.language}`} className="sealed-dashboard-position border-b border-border/35 last:border-0">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <ProductThumb product={position.product} size="sm" />
                      <span className="max-w-[260px] truncate font-bold">{position.product.alias ?? position.product.name}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 font-semibold tabular-nums">{position.quantity}</td>
                  <td className="px-4 py-3 tabular-nums">{money(position.costCents, language)}</td>
                  <td className="px-4 py-3 tabular-nums">
                    {money(position.valueCents, language)}
                    <PriceStatus valuation={position.valuation} t={t} />
                  </td>
                  <td className={`px-4 py-3 font-semibold tabular-nums ${position.latentCents !== null && position.latentCents >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                    {money(position.latentCents, language)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {positions.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">{t('tcg.sealed.no_transactions')}</p> : null}
      </CardContent>
    </Card>
  );
}

function CollectionView({ data, language, t, localizedHref, onAdd }: { data: SealedOverviewResponse; language: string; t: SealedTranslateFn; localizedHref: (path: string) => string; onAdd: (product: SealedProduct) => void }) {
  const [query, setQuery] = useState('');
  const [includeSold, setIncludeSold] = useState(false);
  const [sort, setSort] = useState<'cost' | 'value' | 'latent' | 'quantity'>('cost');
  const positions = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return data.positions
      .filter((position) => {
        if (!includeSold && position.quantity <= 0) return false;
        const haystack = [position.product.name, position.product.alias, position.product.categoryName, position.product.expansionId, position.cardmarketProductId, position.language].join(' ').toLocaleLowerCase();
        return haystack.includes(normalizedQuery);
      })
      .sort((left, right) => {
        const sortValue = (position: SealedOverviewResponse['positions'][number]) => sort === 'cost'
          ? position.costCents
          : sort === 'value'
            ? position.valueCents ?? -Infinity
            : sort === 'latent'
              ? position.latentCents ?? -Infinity
              : position.quantity;
        return sortValue(right) - sortValue(left) || left.product.name.localeCompare(right.product.name);
      });
  }, [data.positions, includeSold, query, sort]);
  return (
    <div>
      <div className="mb-5 flex flex-col gap-3 rounded-sm border border-border/50 bg-background/20 p-3 sm:flex-row sm:items-end">
        <label className="min-w-0 flex-1 space-y-1.5 text-xs font-bold text-foreground/65"><span>{t('tcg.sealed.filter_collection')}</span><Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('tcg.sealed.search')} /></label>
        <label className="space-y-1.5 text-xs font-bold text-foreground/65"><span>{t('tcg.sealed.sort_by')}</span><select className="glass-control h-11 w-full px-3 text-sm sm:w-44" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}><option value="cost">{t('tcg.sealed.cost')}</option><option value="value">{t('tcg.sealed.value')}</option><option value="latent">{t('tcg.sealed.latent')}</option><option value="quantity">{t('tcg.sealed.quantity')}</option></select></label>
        <label className="flex min-h-11 items-center gap-2 text-xs font-bold text-foreground/65"><input type="checkbox" checked={includeSold} onChange={(event) => setIncludeSold(event.target.checked)} />{t('tcg.sealed.include_sold')}</label>
      </div>
      {positions.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {positions.map((position) => (
            <Card key={`${position.cardmarketProductId}-${position.language}`} className={`p-0 ${position.quantity <= 0 ? 'opacity-60' : ''}`}>
              <CardContent className="flex flex-col gap-4 p-4">
                <SealedCollectionProductIdentity product={position.product} language={position.language} t={t} />
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <p className="text-[10px] font-black uppercase text-foreground/40">{t('tcg.sealed.stock')}</p>
                    <p className="font-semibold tabular-nums">{position.quantity}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-black uppercase text-foreground/40">{t('tcg.sealed.value')}</p>
                    <p className="font-semibold tabular-nums">{money(position.valueCents, language)}</p>
                    <PriceStatus valuation={position.valuation} t={t} />
                  </div>
                  <div>
                    <p className="text-[10px] font-black uppercase text-foreground/40">{t('tcg.sealed.cost')}</p>
                    <p className="tabular-nums">{money(position.costCents, language)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-black uppercase text-foreground/40">{t('tcg.sealed.latent')}</p>
                    <p className={`tabular-nums ${position.latentCents !== null && position.latentCents >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{money(position.latentCents, language)}</p>
                  </div>
                </div>
                <Button type="button" variant="outline" className="w-full" onClick={() => onAdd(position.product)}>
                  <Plus aria-hidden="true" />{t('tcg.sealed.buy')}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : data.positions.length ? (
        <Card className="border-dashed">
          <CardContent className="flex min-h-48 flex-col items-center justify-center p-8 text-center">
            <Search className="h-8 w-8 text-primary/60" aria-hidden="true" />
            <p className="mt-4 text-sm font-bold text-foreground/65">{t('tcg.sealed.no_matches')}</p>
            <p className="mt-2 text-sm text-foreground/50">{t('tcg.sealed.clear_filters_hint')}</p>
          </CardContent>
        </Card>
      ) : <EmptyPortfolio t={t} localizedHref={localizedHref} />}
    </div>
  );
}

function JournalView({ data, transactions, products, loading, error, language, t, onAdd, onEdit, onVoid, onRetry, voidingTransactionId, voidFailureTransactionId, voidError, onRetryVoid }: { data: SealedOverviewResponse; transactions: SealedTransaction[]; products: ReadonlyMap<number, SealedProduct>; loading: boolean; error: unknown; language: string; t: SealedTranslateFn; onAdd: () => void; onEdit: (transaction: SealedTransaction) => void; onVoid: (transaction: SealedTransaction) => void; onRetry: () => void } & VoidFeedbackProps) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const byId = useMemo(
    () => new Map(data.positions.map((position) => [position.cardmarketProductId, position.product])),
    [data.positions],
  );
  const visibleTransactions = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const filtered = transactions.filter((transaction) => {
      if (transaction.date < data.period.from || transaction.date > data.period.to) return false;
      const product = byId.get(transaction.cardmarketProductId);
      const giveDetails = transactionGiveLegs(transaction).flatMap((give) => {
        const giveProduct = products.get(give.cardmarketProductId) ?? byId.get(give.cardmarketProductId);
        return [giveProduct?.name, giveProduct?.alias, give.cardmarketProductId, give.language, give.quantity];
      });
      const haystack = [product?.name, product?.alias, ...giveDetails, transaction.platform, transaction.counterparty, transaction.notes, transaction.cardmarketProductId, transaction.language].join(' ').toLocaleLowerCase();
      return haystack.includes(normalizedQuery);
    });
    return filtered.sort((left, right) => {
      const dateOrder = left.date.localeCompare(right.date);
      return (sort === 'newest' ? -dateOrder : dateOrder) || left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
    });
  }, [byId, data.period.from, data.period.to, products, query, sort, transactions]);
  if (loading) return <LoadingState label={t('tcg.sealed.loading')} />;
  if (error) return <ErrorPanel error={error} onRetry={onRetry} t={t} />;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-3">
          <span>{t('tcg.sealed.journal')}</span>
          <Button type="button" size="sm" onClick={onAdd}><Plus aria-hidden="true" />{t('tcg.sealed.add_transaction')}</Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="flex flex-col gap-3 border-b border-border/50 p-3 sm:flex-row sm:items-center">
          <Input className="min-w-0 flex-1" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('tcg.sealed.search')} aria-label={t('tcg.sealed.search')} />
          <label className="flex items-center gap-2 text-xs font-bold text-foreground/65">
            {t('tcg.sealed.sort_by')}
            <select className="glass-control h-11 min-w-0 px-3 text-sm" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
              <option value="newest">{t('tcg.sealed.journal_sort_newest')}</option>
              <option value="oldest">{t('tcg.sealed.journal_sort_oldest')}</option>
            </select>
          </label>
        </div>
        {visibleTransactions.length
          ? visibleTransactions.map((transaction) => (
              <TransactionRow
                key={transaction.id}
                transaction={transaction}
                product={byId.get(transaction.cardmarketProductId) ?? products.get(transaction.cardmarketProductId)}
                giveProducts={transactionGiveProducts(transaction, products)}
                language={language}
                t={t}
                onEdit={() => onEdit(transaction)}
                onVoid={() => onVoid(transaction)}
                voiding={voidingTransactionId === transaction.id}
                voidError={voidFailureTransactionId === transaction.id ? voidError : undefined}
                onRetryVoid={onRetryVoid}
              />
            ))
          : <p className="p-10 text-center text-sm text-foreground/50">{t('tcg.sealed.no_transactions')}</p>}
      </CardContent>
    </Card>
  );
}

function SalesView({ data, language, t, onEdit, onVoid, voidingTransactionId, voidFailureTransactionId, voidError, onRetryVoid }: { data: SealedOverviewResponse; language: string; t: SealedTranslateFn; onEdit: (transaction: SealedTransaction) => void; onVoid: (transaction: SealedTransaction) => void } & VoidFeedbackProps) {
  const productById = useMemo(
    () => new Map(data.positions.map((position) => [position.cardmarketProductId, position.product])),
    [data.positions],
  );
  const sales = useMemo(
    () => data.sales.filter((sale) => sale.transaction.date >= data.period.from && sale.transaction.date <= data.period.to),
    [data.period.from, data.period.to, data.sales],
  );
  const soldUnits = useMemo(
    () => sales.reduce((total, sale) => total + sale.transaction.quantity, 0),
    [sales],
  );
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard icon={TrendingUp} label={t('tcg.sealed.realized')} value={money(data.period.realizedCents, language)} tone={data.period.realizedCents >= 0 ? 'positive' : 'negative'} />
        <StatCard icon={ShoppingCart} label={t('tcg.sealed.sold')} value={String(soldUnits)} />
        <StatCard icon={BarChart3} label={t('tcg.sealed.roi_portfolio')} value={percent(data.totals.roi)} />
      </div>
      <Card>
        <CardHeader><CardTitle>{t('tcg.sealed.sales')}</CardTitle></CardHeader>
        <CardContent className="p-0">
          {sales.length ? sales.map((sale) => {
            const product = productById.get(sale.transaction.cardmarketProductId);
            const busy = voidingTransactionId === sale.transaction.id;
            return (
              <div key={sale.transaction.id} className="grid gap-3 border-b border-border/50 px-4 py-4 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_120px_120px_120px_auto] sm:items-center">
                <div className="min-w-0">
                  <p className="truncate font-bold">{product?.alias ?? product?.name ?? `#${sale.transaction.cardmarketProductId}`}</p>
                  <p className="mt-1 text-xs text-foreground/45">{dateLabel(sale.transaction.date, language)} · {quantityLabel(sale.transaction.quantity, t)} · {sale.transaction.allocationMethod.toUpperCase()}</p>
                </div>
                <span className="text-sm tabular-nums text-foreground/65">{t('tcg.sealed.gross')} {money(sale.grossCents, language)}</span>
                <span className="text-sm tabular-nums text-foreground/65">{t('tcg.sealed.net')} {money(sale.netCents, language)}</span>
                <span className={`tabular-nums ${sale.profitCents >= 0 ? 'font-bold text-emerald-400' : 'font-bold text-rose-400'}`}>{money(sale.profitCents, language)}<span className="ml-1 text-xs">({percent(sale.roi)})</span></span>
                <div className="flex gap-2 sm:justify-end">
                  <Button variant="ghost" size="icon-sm" className="min-h-11 min-w-11" type="button" onClick={() => onEdit(sale.transaction)} aria-label={t('tcg.sealed.edit')} title={t('tcg.sealed.edit')}><Pencil aria-hidden="true" /></Button>
                  <Button variant="ghost" size="icon-sm" className="min-h-11 min-w-11" type="button" onClick={() => onVoid(sale.transaction)} disabled={busy} aria-busy={busy} aria-label={t('tcg.sealed.void')} title={t('tcg.sealed.void')}>{busy ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Ban aria-hidden="true" />}</Button>
                </div>
                {voidFailureTransactionId === sale.transaction.id && voidError ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-destructive/30 bg-destructive/10 p-3 sm:col-span-full" role="alert"><p className="text-sm text-destructive">{voidError}</p><Button type="button" size="sm" variant="outline" onClick={onRetryVoid}>{t('tcg.sealed.retry')}</Button></div> : null}
              </div>
            );
          }) : <p className="p-10 text-center text-sm text-foreground/50">{t('tcg.sealed.no_transactions')}</p>}
        </CardContent>
      </Card>
    </div>
  );
}

function CashflowView({ data, language, t, group, onGroupChange }: { data: SealedOverviewResponse; language: string; t: SealedTranslateFn; group: 'day' | 'month' | 'year'; onGroupChange: (group: 'day' | 'month' | 'year') => void }) {
  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <label className="flex items-center gap-2 text-xs font-bold text-foreground/55">
          {t('tcg.sealed.period')}
          <select className="glass-control min-h-11 px-3 text-sm" value={group} onChange={(event) => onGroupChange(event.target.value as typeof group)}>
            <option value="month">{t('tcg.sealed.month')}</option>
            <option value="day">{t('tcg.sealed.day')}</option>
            <option value="year">{t('tcg.sealed.year')}</option>
          </select>
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard icon={ArrowDownRight} label={t('tcg.sealed.invested')} value={money(data.period.buysCents, language)} tone="negative" />
        <StatCard icon={ArrowUpRight} label={t('tcg.sealed.recovered')} value={money(data.period.netSalesCents, language)} tone="positive" />
        <StatCard icon={WalletCards} label={t('tcg.sealed.cash_flow')} value={money(data.period.cashFlowCents, language)} tone={data.period.cashFlowCents >= 0 ? 'positive' : 'negative'} />
      </div>
      <Card>
        <CardHeader><CardTitle>{t('tcg.sealed.cashflow')}</CardTitle></CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-border/50 text-[10px] font-black uppercase tracking-[0.12em] text-foreground/45">
                <tr>
                  <th className="px-4 py-3">{t('tcg.sealed.period')}</th>
                  <th className="px-4 py-3">{t('tcg.sealed.buy')}</th>
                  <th className="px-4 py-3">{t('tcg.sealed.sell')}</th>
                  <th className="px-4 py-3">{t('tcg.sealed.cash_flow')}</th>
                  <th className="px-4 py-3">{t('tcg.sealed.stock_cost')}</th>
                </tr>
              </thead>
              <tbody>
                {data.cashflow.map((row) => (
                  <tr key={row.period} className="border-b border-border/35">
                    <td className="px-4 py-3 font-bold tabular-nums">{row.period}</td>
                    <td className="px-4 py-3 tabular-nums text-rose-300">{money(row.buysCents + row.buyFeesCents - row.discountCents, language)}</td>
                    <td className="px-4 py-3 tabular-nums text-emerald-300">{money(row.netSalesCents, language)}</td>
                    <td className={`px-4 py-3 font-bold tabular-nums ${row.netCents >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{money(row.netCents, language)}</td>
                    <td className="px-4 py-3 tabular-nums">{money(row.stockCostCents, language)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.cashflow.length ? <p className="p-10 text-center text-sm text-foreground/50">{t('tcg.sealed.no_transactions')}</p> : null}
        </CardContent>
      </Card>
    </div>
  );
}

function AnalyticsView({ data, language, t }: { data: SealedOverviewResponse; language: string; t: SealedTranslateFn }) {
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={TrendingUp} label={t('tcg.sealed.roi')} value={percent(data.totals.roi)} tone={data.totals.roi !== null && data.totals.roi >= 0 ? 'positive' : 'negative'} />
        <StatCard icon={CalendarDays} label={t('tcg.sealed.holding_days')} value={data.totals.holdingDays === null ? '—' : `${data.totals.holdingDays.toFixed(0)} d`} />
        <StatCard icon={BarChart3} label={t('tcg.sealed.winning_sales')} value={percent(data.totals.winningSales)} />
        <StatCard icon={Boxes} label={t('tcg.sealed.sell_through')} value={percent(data.totals.sellThrough)} />
      </div>
      <Card>
        <CardHeader><CardTitle>{t('tcg.sealed.analytics')}</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <MetricLine label={t('tcg.sealed.average_entry')} value={money(data.totals.averageEntryCents, language)} />
          <MetricLine label={t('tcg.sealed.average_exit')} value={money(data.totals.averageExitCents, language)} />
          <MetricLine label={t('tcg.sealed.profit')} value={money(data.totals.profitPerSoldUnitCents, language)} />
          <MetricLine label={t('tcg.sealed.buy_fees')} value={money(data.totals.buyFeesCents, language)} />
          <MetricLine label={t('tcg.sealed.sell_fees')} value={money(data.totals.sellFeesCents, language)} />
          <MetricLine label={t('tcg.sealed.missing_prices')} value={String(data.totals.missingPrices)} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>{t('tcg.sealed.recent_change')}</CardTitle></CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-3">
          {data.positions.filter((position) => position.quantity > 0).slice(0, 9).map((position) => (
            <div key={`${position.cardmarketProductId}-${position.language}`} className="flex items-center justify-between gap-3 rounded-sm border border-border/50 p-3">
              <span className="min-w-0 truncate text-sm font-bold">{position.product.name}</span>
              <span className={`tabular-nums ${position.changes['7']?.percent !== undefined && position.changes['7']!.percent >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{percent(position.changes['7']?.percent)}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function CatalogueView({ data, error, query, page, language, t, onQuery, onPage, onAdd, onRetry, loading }: { data?: SealedCatalogueResponse; error: unknown; query: string; page: number; language: string; t: SealedTranslateFn; onQuery: (value: string) => void; onPage: (page: number) => void; onAdd: (product: SealedProduct) => void; onRetry: () => void; loading: boolean }) {
  if (error) return <ErrorPanel error={error} onRetry={onRetry} t={t} />;
  return (
    <div className="space-y-5">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Input value={query} onChange={(event) => onQuery(event.target.value)} placeholder={t('tcg.sealed.search')} aria-label={t('tcg.sealed.search')} />
          <Search className="pointer-events-none absolute right-3 top-3 h-5 w-5 text-foreground/35" aria-hidden="true" />
        </div>
        {loading ? <Loader2 className="mt-3 h-5 w-5 animate-spin text-primary" aria-label={t('tcg.sealed.loading')} /> : null}
      </div>
      {data?.products.length ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {data.products.map((product) => (
              <Card key={product.cardmarketProductId} className="p-0">
                <CardContent className="flex gap-3 p-3">
                  <ProductThumb product={product} size="md" />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-sm font-black">{product.name}</p>
                    <p className="mt-1 text-xs text-foreground/45">{product.categoryName} · {product.expansionId}</p>
                    <div className="mt-3 text-sm font-semibold tabular-nums">{money(data.prices.find((price) => price.cardmarketProductId === product.cardmarketProductId)?.metrics.trendCents ?? null, language)}</div>
                    <Button type="button" size="sm" className="mt-3 w-full" onClick={() => onAdd(product)}><Plus aria-hidden="true" />{t('tcg.sealed.buy')}</Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
          <div className="flex items-center justify-between">
            <Button type="button" variant="outline" onClick={() => onPage(Math.max(0, page - 1))} disabled={page === 0}>←</Button>
            <span className="text-xs font-bold text-foreground/50">{page + 1} / {Math.max(1, Math.ceil(data.total / data.pageSize))}</span>
            <Button type="button" variant="outline" onClick={() => onPage(page + 1)} disabled={(page + 1) * data.pageSize >= data.total}>→</Button>
          </div>
        </>
      ) : (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center py-14 text-center">
            <Database className="h-10 w-10 text-primary/60" aria-hidden="true" />
            <p className="mt-4 text-sm text-foreground/55">{data ? t('tcg.sealed.no_catalogue') : t('tcg.sealed.catalogue_hint')}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button variant="outline" type="button" onClick={onRetry}><RefreshCw aria-hidden="true" />{t('tcg.sealed.retry')}</Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function SourcesView({ data, loading, error, language, t, onRetry }: { data?: SealedSourcesResponse; loading: boolean; error: unknown; language: string; t: SealedTranslateFn; onRetry: () => void }) {
  if (loading) return <LoadingState label={t('tcg.sealed.loading')} />;
  if (error) return <ErrorPanel error={error} onRetry={onRetry} t={t} />;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>{t('tcg.sealed.sources')}</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <SourceRow label={t('tcg.sealed.source_catalogue')} value={data?.sources.catalogue ?? '—'} />
          <SourceRow label={t('tcg.sealed.source_prices')} value={data?.sources.prices ?? '—'} />
          <SourceRow label={t('tcg.sealed.catalogue')} value={String(data?.catalogueCount ?? 0)} />
          <SourceRow label={t('tcg.sealed.market_price')} value={String(data?.priceCount ?? 0)} />
          <SourceRow label={t('tcg.sealed.last_sync')} value={dateLabel(data?.fetchedAt, language)} />
          <SourceRow label={t('tcg.sealed.official_source')} value={t('tcg.sealed.official_source')} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>{t('tcg.sealed.journal')}</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {data?.sync.length ? data.sync.map((run) => (
            <div key={run.id} className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-border/50 p-3 text-sm">
              <span>{dateLabel(run.startedAt, language)}</span>
              <Badge variant={run.status === 'success' ? 'default' : run.status === 'failed' ? 'destructive' : 'secondary'}>{run.status}</Badge>
            </div>
          )) : <p className="text-sm text-foreground/50">{t('tcg.sealed.not_synced')}</p>}
        </CardContent>
      </Card>
    </div>
  );
}

function SourceRow({ label, value }: { label: string; value: string }) {
  return <div className="rounded-sm border border-border/50 bg-background/20 p-4"><p className="text-[10px] font-black uppercase tracking-[0.12em] text-foreground/45">{label}</p><p className="mt-2 break-all text-sm font-bold">{value}</p></div>;
}
