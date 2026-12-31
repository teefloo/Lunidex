'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { hasSyncAccess, requestSyncAccess } from '@/store/sync-access';
import { parseSharedPokemonIds } from '@/lib/shared-pokemon-ids';
import Header from '@/components/layout/Header';
import PageHeader from '@/components/layout/PageHeader';
import GenerationPicker from '@/components/team/GenerationPicker';
import { TeamWorkspaceTabs } from '@/components/team/TeamWorkspaceTabs';
import { usePrimeDexStore } from '@/store/primedex';
import { useShallow } from 'zustand/react/shallow';
import { useQueries } from '@tanstack/react-query';
import { getPokemonDetail, getPokemonSpecies, getTypeRelations, getAllPokemonDetailed } from '@/lib/api';
import { getReadableTextColor } from '@/lib/color-contrast';
import { TYPE_COLORS } from '@/types/pokemon';
import { TypeRelations } from '@/lib/api/rest';
import {
  Users,
  ShieldCheck,
  Info,
  Sword,
  X,
  Plus,
  Zap,
  BarChart3,
  Loader2,
  Trash2,
  ChevronDown,
} from 'lucide-react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { ShareButton } from '@/components/share/ShareButton';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { analyzeTeam, calculateSynergyScore } from '@/lib/team-analysis';
import {
  rankAutoCompleteCandidates,
  TargetGeneration,
  DEFAULT_AUTO_COMPLETE_OPTIONS,
} from '@/lib/auto-complete';
import { cn } from '@/lib/utils';
import dynamic from 'next/dynamic';
import { TeamExportButton } from '@/components/team/TeamExportButton';
import { ShowdownImportDialog } from '@/components/team/ShowdownImportDialog';
import { useClientLanguage, useLocaleHref } from '@/hooks/useLocaleHref';

// Dynamic imports for heavy charting library
const ResponsiveContainer = dynamic(() => import('recharts').then(m => m.ResponsiveContainer), { ssr: false });
const RadarChart = dynamic(
  () => import('recharts').then(m => m.RadarChart),
  { ssr: false, loading: () => <div className="h-[250px] flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-primary/40" /></div> }
);
const PolarGrid = dynamic(() => import('recharts').then(m => m.PolarGrid), { ssr: false });
const PolarAngleAxis = dynamic(() => import('recharts').then(m => m.PolarAngleAxis), { ssr: false });
const Radar = dynamic(() => import('recharts').then(m => m.Radar), { ssr: false });
const RechartsTooltip = dynamic(() => import('recharts').then(m => m.Tooltip), { ssr: false });

import Image from 'next/image';

const MoveCoverageChecker = dynamic(
  () => import('@/components/pokemon/MoveCoverageChecker'),
  {
    ssr: false,
    loading: () => (
      <div className="glass-panel flex h-40 items-center justify-center rounded-sm">
        <Loader2 className="h-8 w-8 animate-spin text-primary/20" />
      </div>
    ),
  },
);

export default function TeamClient() {
  const actionsMenuRef = useRef<HTMLDetailsElement>(null);
  const actionsMenuFrameRef = useRef<number | null>(null);
  const { team: savedTeam, addToTeam, removeFromTeam, clearTeam } = usePrimeDexStore(useShallow((state) => ({
    team: state.team,
    addToTeam: state.addToTeam,
    removeFromTeam: state.removeFromTeam,
    clearTeam: state.clearTeam,
  })));
  const searchParams = useSearchParams();
  const router = useRouter();
  const isSharedTeam = searchParams.has('code') || searchParams.has('ids');
  const team = isSharedTeam
    ? parseSharedPokemonIds(searchParams.get('code') ?? searchParams.get('ids'), 6)
    : savedTeam;
  const [isAutoCompleting, setIsAutoCompleting] = useState(false);
  const [targetGeneration, setTargetGeneration] = useState<TargetGeneration>(
    DEFAULT_AUTO_COMPLETE_OPTIONS.targetGeneration
  );
  const { t } = useTranslation();
  const localeHref = useLocaleHref();

  const resolvedLang = useClientLanguage();

  const keepActionsMenuVisible = useCallback(() => {
    if (actionsMenuFrameRef.current !== null) {
      window.cancelAnimationFrame(actionsMenuFrameRef.current);
    }

    actionsMenuFrameRef.current = window.requestAnimationFrame(() => {
      actionsMenuFrameRef.current = window.requestAnimationFrame(() => {
        actionsMenuFrameRef.current = null;
        const menu = actionsMenuRef.current;
        const panel = menu?.querySelector<HTMLElement>('.team-actions-menu-panel');
        if (!menu?.open || !panel) return;

        const bottomNav = document.querySelector<HTMLElement>('.primary-bottom-nav');
        const visibleBottom = bottomNav?.getBoundingClientRect().top ?? window.innerHeight;
        const overflow = panel.getBoundingClientRect().bottom - visibleBottom;
        if (overflow > 0) window.scrollBy({ top: overflow + 12, behavior: 'auto' });
      });
    });
  }, []);

  useLayoutEffect(() => {
    const menu = actionsMenuRef.current;
    const panel = menu?.querySelector<HTMLElement>('.team-actions-menu-panel');
    if (!menu || !panel) return;

    const bottomNav = document.querySelector<HTMLElement>('.primary-bottom-nav');
    const pageHeader = menu.closest<HTMLElement>('.page-header-surface');
    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
        if (menu.open) keepActionsMenuVisible();
      });
    const mainContent = document.getElementById('main-content');
    const main = menu.closest<HTMLElement>('main');

    resizeObserver?.observe(panel);
    resizeObserver?.observe(menu);
    if (pageHeader) resizeObserver?.observe(pageHeader);
    if (main) resizeObserver?.observe(main);
    if (mainContent) resizeObserver?.observe(mainContent);
    resizeObserver?.observe(document.body);
    resizeObserver?.observe(document.documentElement);
    if (bottomNav) resizeObserver?.observe(bottomNav);

    const handleViewportResize = () => keepActionsMenuVisible();
    window.addEventListener('resize', handleViewportResize);

    // A native <details> can open before React hydrates and miss onToggle.
    // Reconcile its current state once the page's client layout is attached.
    if (menu.open) keepActionsMenuVisible();

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleViewportResize);
      if (actionsMenuFrameRef.current !== null) {
        window.cancelAnimationFrame(actionsMenuFrameRef.current);
        actionsMenuFrameRef.current = null;
      }
    };
  }, [isSharedTeam, keepActionsMenuVisible]);

  useEffect(() => {
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const menu = actionsMenuRef.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) {
        menu.open = false;
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      const menu = actionsMenuRef.current;
      if (event.key !== 'Escape' || !menu?.open) return;
      event.preventDefault();
      menu.open = false;
      menu.querySelector('summary')?.focus();
    };

    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  const pokemonQueries = useQueries({
    queries: team.map(id => ({
      queryKey: ['pokemon-team', id],
      queryFn: async () => {
        const [pokemon, species] = await Promise.all([
          getPokemonDetail(id.toString()),
          getPokemonSpecies(id.toString()).catch(() => null)
        ]);
        return { pokemon, species };
      },
      staleTime: 10 * 60 * 1000,
    }))
  });

  const pokemonData = pokemonQueries.map(q => q.data).filter((d): d is { pokemon: NonNullable<typeof d>['pokemon']; species: NonNullable<typeof d>['species'] } => !!d?.pokemon).map(d => d.pokemon);

  // Fetch relations for all 18 types so suggestion logic can recommend
  // types that resist the team's weaknesses but aren't yet on the team.
  const typeRelationsQueries = useQueries({
    queries: Object.keys(TYPE_COLORS).map(typeName => ({
      queryKey: ['typeRelations', typeName],
      queryFn: () => getTypeRelations(typeName),
      staleTime: 24 * 60 * 60 * 1000,
    }))
  });

  const analysis = useMemo(() => {
    if (pokemonData.length === 0 || typeRelationsQueries.some(q => q.isLoading)) return null;

    const relationsMap: Record<string, TypeRelations> = {};
    Object.keys(TYPE_COLORS).forEach((typeName, i) => {
      const data = typeRelationsQueries[i]?.data;
      if (data) relationsMap[typeName] = data;
    });

    return analyzeTeam(pokemonData, relationsMap);
  }, [pokemonData, typeRelationsQueries]);

  const radarData = useMemo(() => {
    if (!analysis) return [];
    return [
      { subject: t('stats.hp'), A: analysis.stats.avgHp, fullMark: 255 },
      { subject: t('stats.attack'), A: analysis.stats.avgAtk, fullMark: 255 },
      { subject: t('stats.defense'), A: analysis.stats.avgDef, fullMark: 255 },
      { subject: t('stats.sp_attack'), A: analysis.stats.avgSpAtk, fullMark: 255 },
      { subject: t('stats.sp_defense'), A: analysis.stats.avgSpDef, fullMark: 255 },
      { subject: t('stats.speed'), A: analysis.stats.avgSpe, fullMark: 255 },
    ];
  }, [analysis, t]);

  const handleAutoComplete = async () => {
    if (!analysis || team.length >= 6) return;

    setIsAutoCompleting(true);
    try {
      const allPokemon = await getAllPokemonDetailed();

      const relationsMap: Record<string, TypeRelations> = {};
      Object.keys(TYPE_COLORS).forEach((typeName, i) => {
        const data = typeRelationsQueries[i]?.data;
        if (data) relationsMap[typeName] = data;
      });

      const result = rankAutoCompleteCandidates(
        pokemonData,
        analysis,
        allPokemon,
        relationsMap,
        {
          ...DEFAULT_AUTO_COMPLETE_OPTIONS,
          targetGeneration,
        }
      );

      const toAdd = result.added;
      if (toAdd.length > 0) {
        toAdd.forEach(p => addToTeam(p.id));
        toast.success(
          t('team.added_suggestions', {
            count: toAdd.length,
            synergy: Math.round(result.finalSynergy),
          })
        );
      } else {
        toast.info(t('team.no_suggestions'));
      }
    } catch {
      toast.error(t('team.fetch_failed'));
    } finally {
      setIsAutoCompleting(false);
    }
  };

  const shareTeamPath = `/team/share?code=${team.join('-')}&lang=${resolvedLang}&utm_source=share&utm_medium=social`;

  const synergyScore = useMemo(() => {
    if (!analysis || pokemonData.length === 0) return 0;
    return calculateSynergyScore(pokemonData, analysis);
  }, [analysis, pokemonData]);

  const scoreColor = synergyScore > 70 ? 'bg-green-500' : synergyScore > 40 ? 'bg-orange-500' : 'bg-red-500';

  return (
    <div className="app-page text-foreground pb-20 overflow-x-hidden">
      <Header />
      
      <main className="page-shell page-shell--header-offset pb-8 relative z-10">
        <TeamWorkspaceTabs />
        <PageHeader
          icon={Users}
          title={t('team.title')}
          subtitle={`${t('team.subtitle')} (${pokemonData.length}/6)`}
          eyebrow={null}
          variant="compact"
          badge={isSharedTeam ? (
            <ShareButton
              url={shareTeamPath}
              title={t('team.title')}
              description={t('team.share_copied')}
              label={t('detail.share')}
              className="rounded-full font-black uppercase tracking-widest gap-2 bg-secondary/30 border-border/60"
            />
          ) : (
            <details ref={actionsMenuRef} className="team-actions-menu" onToggle={keepActionsMenuVisible}>
              <summary>{t('nav.more')}<ChevronDown aria-hidden="true" className="h-3.5 w-3.5" /></summary>
              <div className="team-actions-menu-panel" onClick={(event) => {
                if ((event.target as HTMLElement).closest('a, button')) {
                  if (actionsMenuRef.current) actionsMenuRef.current.open = false;
                }
              }}>
                {team.length > 0 && team.length < 6 ? (
                  <GenerationPicker
                    value={targetGeneration}
                    onChange={setTargetGeneration}
                    label={t('team.generation_label')}
                  />
                ) : null}
                {team.length > 0 && team.length < 6 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleAutoComplete}
                    disabled={isAutoCompleting}
                    className="rounded-full text-[11px] sm:text-[11px] font-black uppercase border-primary/20 text-primary hover:bg-primary/10"
                  >
                    {isAutoCompleting ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <Zap className="w-2.5 h-2.5" />}
                    {t('team.auto_complete')}
                  </Button>
                )}
                {pokemonData.length > 0 && (
                  <ShareButton
                    url={shareTeamPath}
                    title={t('team.title')}
                    description={t('team.share_copied')}
                    label={t('detail.share')}
                    className="rounded-full font-black uppercase tracking-widest gap-2 bg-secondary/30 border-border/60"
                  />
                )}
                {pokemonData.length > 0 && (
                  <TeamExportButton pokemonData={pokemonData} />
                )}
                <Button
                  variant="outline"
                  size="sm"
                  disabled={team.length === 0}
                  onClick={() => {
                    navigator.clipboard.writeText(team.join('-')).then(() => {
                      toast.success(t('detail.copied'));
                    }).catch(() => {
                      toast.error(t('common.copy_failed'));
                    });
                  }}
                  className="rounded-full font-black uppercase tracking-widest"
                >
                  {t('team.copy_code')}
                </Button>
                {team.length < 6 && <ShowdownImportDialog />}
                {pokemonData.length > 0 && (
                  <Button
                    variant="destructive"
                    onClick={clearTeam}
                    className="rounded-full font-black uppercase tracking-widest gap-2"
                  >
                    <Trash2 className="w-4 h-4" />
                    {t('team.disband')}
                  </Button>
                )}
              </div>
            </details>
          )}
        />

        <nav className="mx-auto mb-5 max-w-7xl px-5 md:px-8" aria-label={t('team_guide.nav_label')}>
          <Link href={localeHref('/guides/team-builder-guide')} className="inline-flex min-h-11 items-center font-bold text-primary underline decoration-primary/30 underline-offset-4 hover:decoration-primary">
            {t('team_guide.nav_label')} <span aria-hidden="true" className="ml-1">↗</span>
          </Link>
        </nav>

        {resolvedLang === 'en' || resolvedLang === 'fr' ? (
          <section className="mx-auto mb-6 max-w-7xl px-5 md:px-8" aria-labelledby="team-editorial-title">
            <h2 id="team-editorial-title" className="text-xl font-black tracking-tight sm:text-2xl">{t('team.editorial_heading')}</h2>
            <p className="mt-2 max-w-4xl text-sm leading-7 text-foreground/70">{t('team.editorial_body')}</p>
          </section>
        ) : null}

        <div className="space-y-8">
          {isSharedTeam && (
            <div role="status" className="rounded-sm border border-primary/25 bg-primary/5 px-4 py-3 text-sm font-medium text-foreground">
              <p>{team.length > 0 ? t('team.shared_read_only') : t('team.shared_invalid')}</p>
              {pokemonData.length === team.length && team.length > 0 && (
                <Button className="mt-3" onClick={() => {
                  if (!hasSyncAccess()) { requestSyncAccess(); return; }
                  team.forEach((id) => addToTeam(id));
                  const saved = usePrimeDexStore.getState().team;
                  if (team.every((id) => saved.includes(id))) {
                    toast.success(t('team.toast_loaded'));
                    router.push(localeHref('/team'));
                  } else toast.warning(t('team.import_team_full'));
                }}>{t('team.save_shared')}</Button>
              )}
            </div>
          )}
          {/* Team Slots */}
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              {Array.from({ length: isSharedTeam ? team.length : 6 }).map((_, idx) => {
                const d = pokemonQueries[idx]?.data;
                const p = d?.pokemon;
                const s_data = d?.species;
                const displayName = s_data?.names?.find((n) => n.language.name === resolvedLang)?.name || p?.name;

                return (
                  <div key={idx} className="h-64">
                    {p ? (
                      <motion.div 
                        initial={{ scale: 0.9, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        className="glass-panel h-full p-4 rounded-sm flex flex-col items-center relative group"
                      >
                        {!isSharedTeam && (
                          <button
                            type="button"
                            onClick={() => removeFromTeam(p.id)}
                            className="touch-target absolute top-2 right-2 z-20 flex min-h-11 min-w-11 items-center justify-center rounded-full bg-secondary/50 p-2 text-foreground/55 hover:text-destructive hover:bg-destructive/10 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 sm:focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-[color,background-color,opacity]"
                            aria-label={t('card.remove_team')}
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                        
                        <div className="relative w-28 h-28 mb-4">
                          <div className="absolute inset-x-5 bottom-3 top-10 rounded-sm bg-gradient-to-t from-primary/10 to-transparent transition-opacity group-hover:opacity-80" />
                        <Image 
                          src={p.sprites.other['official-artwork'].front_default || p.sprites.front_default} 
                          alt={displayName || p.name}
                          width={112}
                          height={112}
                          sizes="112px"
                          className="w-full h-full object-contain relative z-10 drop-shadow-xl group-hover:scale-110 transition-transform"
                          unoptimized
                        />
                        </div>
                        
                        <h3 className="text-lg font-black capitalize mb-2">{displayName}</h3>
                        <div className="flex gap-1 justify-center">
                        {p.types.map((typeItem) => (
                          <span 
                            key={typeItem.type.name} 
                            className="px-2 py-0.5 rounded-lg border border-border/40 text-[11px] sm:text-[11px] font-black uppercase"
                            style={{ backgroundColor: TYPE_COLORS[typeItem.type.name], color: getReadableTextColor(TYPE_COLORS[typeItem.type.name]) }}
                          >
                            {t(`types.${typeItem.type.name}`)}
                          </span>
                        ))}
                        </div>
                        
                        <Link
                          href={localeHref(`/pokemon/${p.name}`)}
                          className="touch-target mt-auto inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color] outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 hover:bg-primary/10 hover:text-primary text-[11px] font-black uppercase tracking-widest"
                        >
                          {t('team.details')}
                        </Link>
                      </motion.div>
                    ) : team[idx] ? (
                      <div className="glass-panel flex h-full flex-col items-center justify-center gap-3 rounded-sm p-4" role="status">
                        {pokemonQueries[idx]?.isError ? (
                          <>
                            <p>{t('list.error_desc')}</p>
                            <Button onClick={() => { void pokemonQueries[idx]?.refetch(); }}>{t('common.retry')}</Button>
                          </>
                        ) : <><Loader2 aria-hidden="true" className="h-6 w-6 animate-spin" /><p>{t('list.loading')}</p></>}
                      </div>
                    ) : (
                      <Link href={localeHref('/pokedex')} className="block h-full">
                        <div className="h-full rounded-sm border-2 border-dashed border-border/60 flex flex-col items-center justify-center text-foreground/20 hover:border-primary/30 hover:text-primary/40 hover:bg-primary/5 transition-all group">
                          <div className="p-4 rounded-full bg-secondary/30 mb-3 group-hover:scale-110 transition-transform">
                            <Plus className="w-8 h-8" />
                          </div>
                          <span className="text-xs font-medium text-muted-foreground">{t('team.add')}</span>
                        </div>
                      </Link>
                    )}
                  </div>
                );
              })}
            </div>

            {pokemonData.length > 0 && analysis && (
              <motion.div 
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-8"
              >
                <div className="grid md:grid-cols-2 gap-8">
                  {/* Synergy Score */}
                  <div className="glass-panel p-6 md:p-8 rounded-sm flex flex-col h-full">
                    <div className="flex items-center justify-between gap-6 mb-8">
                      <div className="flex items-center gap-3">
                        <div className={cn("p-2 rounded-sm text-primary-foreground shadow-lg shadow-black/20", scoreColor)}>
                          <Zap className="w-5 h-5 fill-current" />
                        </div>
                        <div>
                          <h3 className="text-xl font-black">{t('team.synergy')}</h3>
                          <p className="text-[11px] font-bold text-foreground/40 uppercase tracking-widest">{t('team.cohesion')}</p>
                        </div>
                      </div>
                      <div className="text-3xl font-black tracking-tighter">
                        <span className={cn(
                          synergyScore > 70 ? 'text-green-600 dark:text-green-400' : synergyScore > 40 ? 'text-orange-600 dark:text-orange-400' : 'text-red-600 dark:text-red-400'
                        )}>
                          {synergyScore}%
                        </span>
                      </div>
                    </div>
                    
                    <div className="w-full h-3 bg-card/50 rounded-full overflow-hidden mb-8 border border-border/40">
                      <motion.div 
                        initial={{ width: 0 }}
                        animate={{ scaleX: synergyScore / 100 }}
                        transition={{ duration: 1, ease: "easeOut" }}
                        className={cn("h-full origin-left", scoreColor)}
                      />
                    </div>

                    <div className="flex-1 space-y-4">
                      <div className="p-4 rounded-sm bg-secondary/20 border border-border/40">
                        <p className="text-xs text-foreground/60 leading-relaxed font-medium">
                          {synergyScore > 80 ? t('team.synergy_excellent') :
                          synergyScore > 60 ? t('team.synergy_good') :
                          synergyScore > 40 ? t('team.synergy_average') :
                          t('team.synergy_low')}
                        </p>
                      </div>
                      
                      <div className="p-4 rounded-sm bg-secondary/20 border border-border/40">
                        <p className="text-[11px] font-black uppercase tracking-widest text-red-700 dark:text-red-300 mb-3">{t('team.main_weaknesses')}</p>
                        <div className="flex flex-wrap gap-2">
                          {analysis.weaknesses.slice(0, 3).map(([type]) => (
                            <div 
                              key={type} 
                              className="px-3 py-1.5 rounded-sm border border-border/40 shadow-sm text-primary-foreground flex items-center gap-2"
                              style={{ backgroundColor: TYPE_COLORS[type], color: getReadableTextColor(TYPE_COLORS[type]) }}
                            >
                              <span className="text-[11px] font-black uppercase">{t(`types.${type}`)}</span>
                            </div>
                          ))}
                          {analysis.weaknesses.length === 0 && <p className="text-[11px] italic text-foreground/30">{t('team.no_major_weaknesses')}</p>}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Stats Radar Chart */}
                  <details className="team-analysis-disclosure glass-panel rounded-sm">
                    <summary>
                      <div className="p-2 bg-primary/10 rounded-sm">
                        <BarChart3 className="w-5 h-5 text-primary" />
                      </div>
                      {t('team.stat_balance')}
                    </summary>
                    <div className="team-analysis-disclosure-content min-h-[250px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <RadarChart cx="50%" cy="50%" outerRadius="80%" data={radarData}>
                          <PolarGrid stroke="rgba(255,255,255,0.1)" />
                          <PolarAngleAxis 
                            dataKey="subject" 
                            tick={{ fill: 'rgba(255,255,255,0.4)', fontSize: 10, fontWeight: 'bold' }} 
                          />
                          <Radar
                            name="Team"
                            dataKey="A"
                            stroke="#FF3E3E"
                            fill="#FF3E3E"
                            fillOpacity={0.5}
                          />
                          <RechartsTooltip 
                            contentStyle={{ 
                              backgroundColor: 'rgba(0,0,0,0.8)', 
                              border: '1px solid rgba(255,255,255,0.1)',
                              borderRadius: '12px',
                              fontSize: '12px'
                            }}
                          />
                        </RadarChart>
                      </ResponsiveContainer>
                    </div>
                  </details>
                </div>

                <details className="team-analysis-disclosure glass-panel rounded-sm">
                  <summary>
                    <Sword aria-hidden="true" className="h-5 w-5 text-primary" />
                    {t('team.type_analysis')}
                  </summary>
                  <div className="team-analysis-disclosure-content">

                  <div className="grid md:grid-cols-2 gap-8">
                    {/* Defensive Analysis */}
                    <div className="space-y-6">
                      <h4 className="text-sm font-black uppercase tracking-widest text-foreground/60 flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-green-500" /> {t('team.defensive')}
                      </h4>
                      
                      <div className="space-y-4">
                        <div>
                          <p className="text-[11px] font-black text-red-700 dark:text-red-300 uppercase mb-2">{t('team.weaknesses')}</p>
                          <div className="flex flex-wrap gap-2">
                            {analysis.weaknesses.map(([type, val]) => (
                              <div key={type} className="px-3 py-1.5 rounded-sm border border-red-500/10 bg-red-500/5 flex items-center gap-2">
                                <span className="type-label text-[11px] font-black uppercase" style={{ color: TYPE_COLORS[type] }}>{t(`types.${type}`)}</span>
                                <span className="text-[11px] font-bold opacity-40">{val}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div>
                          <p className="text-[11px] font-black text-green-800 dark:text-green-300 uppercase mb-2">{t('team.resistances')}</p>
                          <div className="flex flex-wrap gap-2">
                            {analysis.resistances.map(([type, val]) => (
                              <div key={type} className="px-3 py-1.5 rounded-sm border border-green-500/10 bg-green-500/5 flex items-center gap-2">
                                <span className="type-label text-[11px] font-black uppercase" style={{ color: TYPE_COLORS[type] }}>{t(`types.${type}`)}</span>
                                <span className="text-[11px] font-bold opacity-40">+{val}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Offensive Analysis */}
                    <div className="space-y-6">
                      <h4 className="text-sm font-black uppercase tracking-widest text-foreground/60 flex items-center gap-2">
                        <Zap className="w-4 h-4 text-yellow-500" /> {t('team.offensive')}
                      </h4>
                      
                      <div className="space-y-4">
                        <p className="text-[11px] font-black text-yellow-800 dark:text-yellow-300 uppercase mb-2">{t('team.super_effective_coverage')}</p>
                        <div className="flex flex-wrap gap-2">
                          {analysis.coverage.map(([type, val]) => (
                            <div key={type} className="px-3 py-1.5 rounded-sm border border-yellow-500/10 bg-yellow-500/5 flex items-center gap-2">
                              <span className="type-label text-[11px] font-black uppercase" style={{ color: TYPE_COLORS[type] }}>{t(`types.${type}`)}</span>
                              <span className="text-[11px] font-bold opacity-40">{val}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                  </div>
                </details>

                {/* Move Coverage Section */}
                {pokemonData.length >= 2 && (
                  <details className="team-analysis-disclosure glass-panel rounded-sm">
                    <summary>
                      <Sword aria-hidden="true" className="h-5 w-5 text-primary" />
                      {t('team.move_coverage', { defaultValue: 'Move coverage' })}
                    </summary>
                    <div className="team-analysis-disclosure-content">
                      <motion.div
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.1 }}
                      >
                        <MoveCoverageChecker />
                      </motion.div>
                    </div>
                  </details>
                )}
              </motion.div>
            )}
          </div>

          {/* Additional coverage details */}
          {pokemonData.length > 0 && analysis && (
            <details className="team-analysis-disclosure glass-panel rounded-sm">
              <summary>
                <Info aria-hidden="true" className="h-5 w-5 text-primary" />
                {t('team.type_coverage')}
              </summary>
              <div className="team-analysis-disclosure-content">
              
              <div className="space-y-6">
                <div>
                  <p className="text-[11px] font-black uppercase tracking-widest text-foreground/40 mb-3">{t('team.types_present')}</p>
                  <div className="flex flex-wrap gap-2">
                    {Array.from(analysis?.typeCoverage || []).map(t_name => (
                      <span key={t_name} className="px-3 py-1 rounded-lg text-[11px] sm:text-[11px] font-black uppercase text-primary-foreground shadow-sm" style={{ backgroundColor: TYPE_COLORS[t_name], color: getReadableTextColor(TYPE_COLORS[t_name]) }}>
                        {t(`types.${t_name}`)}
                      </span>
                    ))}
                    {(analysis?.typeCoverage.size || 0) === 0 && <span className="text-[11px] text-foreground/20 italic">{t('team.no_pokemon')}</span>}
                  </div>
                </div>

                <div>
                  <p className="text-[11px] font-black uppercase tracking-widest text-foreground/40 mb-3">{t('team.missing_types')}</p>
                  <div className="flex flex-wrap gap-2 opacity-40">
                    {analysis?.missingTypes.slice(0, 12).map(t_name => (
                      <span key={t_name} className="px-2 py-1 rounded-lg border border-border/60 text-[11px] sm:text-[11px] font-bold uppercase">
                        {t(`types.${t_name}`)}
                      </span>
                    ))}
                    {(analysis?.missingTypes.length || 0) > 12 && <span className="text-[11px] sm:text-[11px] font-bold">...</span>}
                  </div>
                </div>

                {analysis && (
                  <div className="pt-4 border-t border-border/40 space-y-6">
                    <div>
                      <p className="text-[11px] font-black uppercase tracking-widest text-foreground mb-3">{t('team.coverage_gaps')}</p>
                      <p className="text-[11px] text-foreground/50 mb-4">{t('team.coverage_gaps_desc')}</p>
                      <div className="flex flex-wrap gap-2">
                        {analysis.suggestions.types.map(type => (
                          <div key={type} className="flex-1 min-w-[80px] p-3 rounded-sm bg-secondary/20 border border-border/40 text-center group hover:border-primary/30 transition-all cursor-default">
                            <span className="type-label text-[11px] font-black uppercase" style={{ color: TYPE_COLORS[type] }}>{t(`types.${type}`)}</span>
                          </div>
                        ))}
                        {analysis.suggestions.types.length === 0 && <p className="text-[11px] italic text-foreground/30">{t('team.no_type_weaknesses')}</p>}
                      </div>
                    </div>

                    {analysis.suggestions.statFocus.length > 0 && (
                      <div>
                        <p className="text-[11px] font-black uppercase tracking-widest text-orange-500/60 mb-3">{t('team.stat_deficiencies')}</p>
                        <p className="text-[11px] text-foreground/50 mb-4">{t('team.stat_deficiencies_desc')}</p>
                        <div className="flex flex-wrap gap-2">
                          {analysis.suggestions.statFocus.map(stat => (
                            <div key={stat} className="px-3 py-2 rounded-sm bg-orange-500/5 border border-orange-500/10 text-center">
                              <span className="text-[11px] font-black uppercase text-orange-500">{t(`stats.${stat.toLowerCase().replace(' ', '_')}`)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
              </div>
            </details>
          )}
        </div>

        <details className="team-builder-help">
          <summary>{t('team_guide.nav_label')}</summary>
          <div className="team-builder-help-content">
            <h2 className="text-xl font-black tracking-tight md:text-2xl">{t('team_guide.answer_title')}</h2>
            <p className="mt-3 max-w-3xl text-sm leading-7 text-foreground/75 md:text-base">{t('team_guide.answer_body')}</p>
            <p className="mt-3 max-w-3xl text-sm leading-7 text-foreground/65">{t('team_guide.how_intro')}</p>
            <Link href={localeHref('/guides/team-builder-guide')} className="mt-4 inline-flex min-h-11 items-center font-bold text-primary underline-offset-4 hover:underline">
              {t('team_guide.nav_label')} <span aria-hidden="true" className="ml-1">↗</span>
            </Link>
          </div>
        </details>
      </main>
    </div>
  );
}
