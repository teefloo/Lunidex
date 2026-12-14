'use client';

import { useQuery } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useLocaleHref } from '@/hooks/useLocaleHref';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useMounted } from '@/hooks/useMounted';
import { fetchCollectionSetCatalog } from '@/lib/api/tcg';
import { TCGCollectionOverview } from '@/components/tcg/TCGCollectionOverview';
import Header from '@/components/layout/Header';
import { TCGPageTabs } from '@/components/tcg/TCGPageTabs';
import { useTranslation } from '@/lib/i18n';
import { usePrimeDexStore } from '@/store/primedex';
import { useAuth } from '@/lib/auth/AuthProvider';
import { SyncRequiredPanel } from '@/components/auth/SyncRequiredPanel';
import { SyncStatusPanel } from '@/components/auth/SyncStatusPanel';
import { useSyncAccessStatus } from '@/hooks/useSyncAccessStatus';
import { RefreshCw } from 'lucide-react';
import { resolveRequestedTCGCardLanguage, type TCGCardLanguage } from '@/lib/tcg-language';
import type { TCGCollectionSetSummary } from '@/types/tcg';
import { buildTCGCollectionOverviewEntries } from '@/lib/tcg-collection-overview';

const TCGCustomCollectionOverview = dynamic(
  () => import('@/components/tcg/TCGCustomCollectionOverview').then((mod) => mod.TCGCustomCollectionOverview),
  { ssr: false },
);

const TCGCustomCollectionFormDialog = dynamic(
  () => import('@/components/tcg/TCGCustomCollectionFormDialog').then((mod) => mod.TCGCustomCollectionFormDialog),
  { ssr: false },
);

interface TCGCollectionPageProps {
  initialCatalog?: TCGCollectionSetSummary[];
  initialCatalogLanguage?: TCGCardLanguage;
}

export function TCGCollectionPage({
  initialCatalog,
  initialCatalogLanguage,
}: TCGCollectionPageProps = {}) {
  const { t } = useTranslation();
  const mounted = useMounted();
  const localeHref = useLocaleHref();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const activeView = searchParams.get('view') === 'custom' ? 'custom' : 'series';
  const { enabled: authEnabled, loading: authLoading, sessionStatus, user } = useAuth();
  const syncStatus = useSyncAccessStatus();
  const [guestCreateDialogOpen, setGuestCreateDialogOpen] = useState(false);
  const browseLanguage = usePrimeDexStore((state) => state.tcgBrowseLanguage);
  const hasHydrated = usePrimeDexStore((state) => state._hasHydrated);
  const legacyOwnedCards = usePrimeDexStore((state) => state.tcgLegacyOwnedCards);
  const requestedLanguage = searchParams.get('tcgLang');
  const collectionLanguage = requestedLanguage === null
    ? (hasHydrated ? browseLanguage : (initialCatalogLanguage ?? browseLanguage))
    : resolveRequestedTCGCardLanguage(requestedLanguage) ?? 'en';
  const catalogQuery = useQuery({
    queryKey: ['tcg', 'collection-sets', collectionLanguage],
    queryFn: ({ signal }) => fetchCollectionSetCatalog(collectionLanguage, signal),
    initialData: collectionLanguage === initialCatalogLanguage && initialCatalog && initialCatalog.length > 0
      ? initialCatalog
      : undefined,
    staleTime: 60 * 60 * 1000,
    retry: false,
    enabled: activeView === 'series',
  });
  const sets = useMemo(
    () => buildTCGCollectionOverviewEntries(catalogQuery.data ?? [], collectionLanguage),
    [catalogQuery.data, collectionLanguage],
  );
  const setsLoading = catalogQuery.isPending;
  const setsError = catalogQuery.isError;
  const canStartCustomCollectionDraft = activeView === 'custom'
    && authEnabled
    && !authLoading
    && sessionStatus === 'resolved'
    && !user
    && syncStatus === 'unauthenticated';
  const canChooseCustomCollectionView = authEnabled
    && !authLoading
    && sessionStatus === 'resolved'
    && !user
    && syncStatus === 'unauthenticated';
  const refetchSets = () => catalogQuery.refetch();
  const changeView = (view: 'series' | 'custom') => {
    const params = new URLSearchParams(searchParams.toString());
    if (view === 'custom') params.set('view', 'custom');
    else params.delete('view');
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  const viewTabs = (
    <div className="mb-6 inline-flex rounded-sm border border-border/60 bg-card/50 p-1" role="group" aria-label={t('tcg.custom_collections.title')}>
      <button
        type="button"
        onClick={() => changeView('series')}
        aria-pressed={activeView === 'series'}
        className={`min-h-11 rounded-sm px-4 text-sm font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${activeView === 'series' ? 'bg-primary text-primary-foreground shadow-[var(--shadow-pixel-sm)]' : 'text-foreground/65 hover:bg-muted/60 hover:text-foreground'}`}
      >
        {t('tcg.custom_collections.tab_series')}
      </button>
      <button
        type="button"
        onClick={() => changeView('custom')}
        aria-pressed={activeView === 'custom'}
        className={`min-h-11 rounded-sm px-4 text-sm font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${activeView === 'custom' ? 'bg-primary text-primary-foreground shadow-[var(--shadow-pixel-sm)]' : 'text-foreground/65 hover:bg-muted/60 hover:text-foreground'}`}
      >
        {t('tcg.custom_collections.tab_custom')}
      </button>
    </div>
  );

  return (
    <div className="app-page">
      <Header />
      <main
        className="page-shell page-shell--header-offset tcg-collection-page relative pb-40"
        aria-labelledby="tcg-collection-title"
      >
        <TCGPageTabs context="collection" />
        <div className="tcg-page-intro mb-6">
          <h1 id="tcg-collection-title" className="text-2xl font-black tracking-tight sm:text-3xl">
            {t('tcg.collection_title')}
          </h1>
          <p className="mt-1 max-w-2xl text-sm font-bold uppercase leading-relaxed tracking-[0.08em] text-foreground/60">
            {t('tcg.collection_subtitle')}
          </p>
        </div>
        {authLoading || !mounted || !hasHydrated ? (
          <div className="flex min-h-[50vh] items-center justify-center" aria-busy="true">
            <div role="status" aria-label={t('tcg.collection_loading')} className="h-8 w-8 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
          </div>
        ) : !user && !authEnabled ? (
          <section
            data-testid="tcg-collection-local-mode"
            className="mx-auto max-w-2xl page-surface px-5 py-8 text-center sm:px-8"
            aria-labelledby="tcg-collection-local-mode-title"
          >
            <h2 id="tcg-collection-local-mode-title" className="text-2xl font-black tracking-tight">
              {t('tcg.collection_guest_title')}
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-base leading-7 text-foreground/65">
              {t('tcg.collection_guest_description')}
            </p>
            <Link
              href={localeHref(`/tcg/start?tcgLang=${collectionLanguage}`)}
              className="mt-6 inline-flex min-h-11 items-center justify-center rounded-sm border border-primary/45 bg-primary/10 px-5 py-2 text-sm font-bold text-primary hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
            >
              {t('tcg.collection_guest_cta')}
            </Link>
          </section>
        ) : !user || syncStatus === 'unauthenticated' ? (
          <>
            {canChooseCustomCollectionView && viewTabs}
            {canStartCustomCollectionDraft ? (
              <section
                data-testid="tcg-custom-collection-guest-entry"
                className="mx-auto max-w-2xl page-surface px-5 py-8 text-center sm:px-8"
                aria-labelledby="tcg-custom-collection-guest-title"
              >
                <h2 id="tcg-custom-collection-guest-title" className="text-xl font-black uppercase tracking-tight sm:text-2xl">
                  {t('tcg.custom_collections.title')}
                </h2>
                <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-foreground/65">
                  {t('tcg.custom_collections.description')}
                </p>
                <button
                  type="button"
                  onClick={() => setGuestCreateDialogOpen(true)}
                  className="mt-5 inline-flex min-h-11 items-center justify-center rounded-sm bg-primary px-4 text-sm font-black text-primary-foreground shadow-[var(--shadow-pixel-sm)] hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                >
                  {t('tcg.custom_collections.create')}
                </button>
              </section>
            ) : (
              <>
                {!user && <Link
                  href={localeHref(`/tcg/start?tcgLang=${collectionLanguage}`)}
                  className="mb-6 inline-flex min-h-12 items-center rounded-sm border border-primary/40 bg-primary/10 px-4 py-3 text-sm font-bold text-primary hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                >
                  {t('tcg.demo.try_checklist')}
                </Link>}
                <SyncRequiredPanel headingLevel={2} />
              </>
            )}
          </>
        ) : syncStatus !== 'ready' && !(Boolean(user) && syncStatus === 'checking' && activeView === 'series') ? (
          <SyncStatusPanel status={syncStatus} headingLevel={2} />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              {viewTabs}
              {Boolean(user) && syncStatus === 'checking' && (
                <span
                  className="mb-6 inline-flex items-center gap-2 rounded-sm border border-primary/25 bg-primary/5 px-3 py-1.5 text-xs font-bold text-foreground/70"
                  aria-live="polite"
                >
                  <span className="h-2 w-2 animate-pulse rounded-full bg-primary" aria-hidden="true" />
                  {t('auth.sync_checking')}
                </span>
              )}
            </div>
            {activeView === 'custom' ? <TCGCustomCollectionOverview /> : setsError && sets.length === 0 ? (
              <div className="rounded-sm border border-destructive/30 bg-destructive/10 p-5" role="alert">
                <p className="text-sm text-foreground/75">
                  {t('tcg.activation.sets_load_error', { defaultValue: 'Unable to load sets right now.' })}
                </p>
                <button
                  type="button"
                  onClick={() => void refetchSets()}
                  className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-sm border border-primary/40 px-4 text-sm font-bold text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  {t('common.retry', { defaultValue: 'Retry' })}
                </button>
              </div>
            ) : setsLoading ? (
              <div className="space-y-8" aria-busy="true" aria-live="polite">
                <span className="sr-only">{t('tcg.collection_loading')}</span>
                <div className="min-h-[220px] rounded-sm border border-primary/20 bg-gradient-to-br from-primary/10 via-card/40 to-card/20 p-5 shadow-[var(--shadow-pixel)]">
                  <div className="h-3 w-32 animate-pulse rounded-sm bg-primary/20" />
                  <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {Array.from({ length: 4 }, (_, index) => (
                      <div key={index} className="space-y-2">
                        <div className="h-2 w-20 animate-pulse rounded-sm bg-foreground/10" />
                        <div className="h-8 w-16 animate-pulse rounded-sm bg-foreground/10" />
                      </div>
                    ))}
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {Array.from({ length: 4 }, (_, index) => (
                    <div key={index} className="h-24 animate-pulse rounded-sm border border-border/20 bg-card/30" />
                  ))}
                </div>
              </div>
            ) : (
              <>
                {setsError && (
                  <div className="mb-6 rounded-sm border border-amber-500/30 bg-amber-500/10 p-5" role="alert">
                    <p className="text-sm text-foreground/75">
                      {t('tcg.activation.sets_load_error', { defaultValue: 'Some collections could not be loaded.' })}
                    </p>
                    <button
                      type="button"
                      onClick={() => void refetchSets()}
                      className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-sm border border-primary/40 px-4 text-sm font-bold text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                    >
                      <RefreshCw className="h-4 w-4" aria-hidden="true" />
                      {t('common.retry', { defaultValue: 'Retry' })}
                    </button>
                  </div>
                )}
                <TCGCollectionOverview collections={sets} legacyOwnedCards={legacyOwnedCards} />
              </>
            )}
          </>
        )}
        {guestCreateDialogOpen && (
          <TCGCustomCollectionFormDialog
            open={guestCreateDialogOpen}
            onOpenChange={setGuestCreateDialogOpen}
          />
        )}
      </main>
    </div>
  );
}
