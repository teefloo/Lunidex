'use client';

import Header from '@/components/layout/Header';
import PageHeader from '@/components/layout/PageHeader';
import Link from 'next/link';
import DashboardSkeleton from '@/components/dashboard/DashboardSkeleton';
import AccountCard from '@/components/dashboard/AccountCard';
import ProfileAndBadges from '@/components/dashboard/ProfileAndBadges';
import QuizStatistics from '@/components/dashboard/QuizStatistics';
import PokedexProgress from '@/components/dashboard/PokedexProgress';
import ActivityHeatMap from '@/components/dashboard/ActivityHeatMap';
import GeneralActivity from '@/components/dashboard/GeneralActivity';
import ExtensibleSection from '@/components/dashboard/ExtensibleSection';
import { useDashboardData } from '@/hooks/useDashboardData';
import { BarChart3, AlertCircle, Users, Settings } from 'lucide-react';
import { useTranslation } from '@/lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { usePrimeDexStore } from '@/store/primedex';
import { useLocaleHref } from '@/hooks/useLocaleHref';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth/AuthProvider';

export default function DashboardClient() {
  const { t } = useTranslation();
  const localeHref = useLocaleHref();
  const incrementVisit = usePrimeDexStore((state) => state.incrementVisit);
  const toggleSettings = usePrimeDexStore((state) => state.toggleSettings);
  const { enabled } = useAuth();
  const [accountExpanded, setAccountExpanded] = useState(false);
  const progressionRef = useRef<HTMLDetailsElement>(null);
  const accountDetailsRef = useRef<HTMLDetailsElement>(null);
  const { data, isLoading, isFetching, isError, refetch } = useDashboardData();

  useEffect(() => {
    incrementVisit();
  }, [incrementVisit]);

  useEffect(() => {
    if (accountDetailsRef.current?.open) setAccountExpanded(true);
  }, []);

  return (
    <div className="app-page relative overflow-hidden">
      <Header />

      <main className="page-shell py-8 relative z-10 mt-16 md:mt-20">
        <PageHeader
          icon={BarChart3}
          title={t('dashboard.title')}
          subtitle={t('dashboard.subtitle')}
          eyebrow={null}
          variant="compact"
        />

        <div className="mb-6 flex flex-wrap gap-2">
          <Link href={localeHref('/friends')} className="dashboard-quick-link">
            <Users aria-hidden="true" className="h-4 w-4" />
            {t('friends.title', { defaultValue: 'Friends' })}
          </Link>
          <Button type="button" variant="outline" onClick={toggleSettings} className="dashboard-quick-link">
            <Settings aria-hidden="true" className="h-4 w-4" />
            {t('nav.settings', { defaultValue: 'Settings' })}
          </Button>
        </div>

        {isLoading || isFetching ? (
          <DashboardSkeleton />
        ) : isError || !data ? (
          <div className="flex flex-col items-center justify-center py-24 text-center">
            <div className="p-5 rounded-full bg-destructive/10 mb-4">
              <AlertCircle className="w-10 h-10 text-destructive" />
            </div>
            <p className="text-sm font-semibold text-foreground/60">{t('dashboard.errors.load_failed')}</p>
            <Button type="button" variant="outline" onClick={() => void refetch()} className="mt-5 min-h-11">
              {t('common.retry')}
            </Button>
          </div>
        ) : (
          <>
            <section className="dashboard-overview-card mb-6 border-border/70 shadow-none" aria-labelledby="dashboard-overview-title">
              <div className="dashboard-overview-heading">
                <h2 id="dashboard-overview-title" className="text-sm font-bold text-foreground">
                  {t('dashboard.overview_heading')}
                </h2>
              </div>
              <div className="dashboard-overview-grid">
                <Link href={localeHref('/pokedex')} className="dashboard-metric-card border-border/70 shadow-none">
                  <span>{t('dashboard.pokedex.title')}</span>
                  <strong className="tabular-nums">{data.pokedex.caughtPercent}%</strong>
                  <small className="tabular-nums">
                    {t('dashboard.pokedex.progress', {
                      count: data.pokedex.caughtCount,
                      total: data.pokedex.totalPokemon,
                    })}
                  </small>
                  <span className="dashboard-metric-progress" aria-hidden="true">
                    <span style={{ width: `${data.pokedex.caughtPercent}%` }} />
                  </span>
                </Link>
                <Link href={localeHref('/tcg/collection')} className="dashboard-metric-card border-border/70 shadow-none">
                  <span>{t('dashboard.extensible.tcg_owned')}</span>
                  <strong className="tabular-nums">{data.extensible.find((metric) => metric.id === 'tcg-owned')?.value ?? 0}</strong>
                  <small>{t('tcg.collection_title')}</small>
                </Link>
                <a
                  href="#dashboard-badges-title"
                  className="dashboard-metric-card border-border/70 shadow-none"
                  onClick={() => {
                    if (progressionRef.current) progressionRef.current.open = true;
                  }}
                >
                  <span>{t('dashboard.badges.title')}</span>
                  <strong className="tabular-nums">{data.badges.unlocked.length}<span> / {data.badges.all.length}</span></strong>
                </a>
              </div>
            </section>

            <div className="dashboard-sections">
              <details ref={progressionRef} className="dashboard-section" open>
                <summary>
                  <span>{t('dashboard.section_progression')}</span>
                </summary>
                <div className="dashboard-section-content">
                  <ProfileAndBadges data={data} />
                  <PokedexProgress data={data} />
                  <ExtensibleSection metrics={data.extensible} />
                </div>
              </details>

              <details className="dashboard-section">
                <summary>
                  <span>{t('dashboard.section_quiz')}</span>
                </summary>
                <div className="dashboard-section-content">
                  <QuizStatistics data={data} />
                </div>
              </details>

              <details className="dashboard-section">
                <summary>
                  <span>{t('dashboard.section_activity')}</span>
                </summary>
                <div className="dashboard-section-content">
                  <ActivityHeatMap />
                  <GeneralActivity data={data} />
                </div>
              </details>
            </div>
          </>
        )}

        {enabled && (
          <details
            ref={accountDetailsRef}
            className="dashboard-section mt-6"
            onToggle={(event) => setAccountExpanded(event.currentTarget.open)}
          >
            <summary>
              <span>{t('dashboard.account_section')}</span>
            </summary>
            {accountExpanded && (
              <div className="dashboard-section-content">
                <AccountCard />
              </div>
            )}
          </details>
        )}
      </main>
    </div>
  );
}
