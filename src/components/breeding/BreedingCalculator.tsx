'use client';

import { useState, useCallback, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import Image from 'next/image';
import Link from 'next/link';
import {
  Search,
  ChevronRight,
  ChevronLeft,
  Egg,
  Dna,
  FlaskConical,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Info,
  Shuffle,
  ExternalLink,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { getPokemonSpecies } from '@/lib/api/rest';
import { getAllPokemonSearchIndex } from '@/lib/api/graphql';
import type { GraphQLPokemonSearchIndex } from '@/types/pokemon';
import { pokemonKeys } from '@/lib/api/keys';
import {
  type BreederPokemon,
  type IVSet,
  type IVStat,
  type HeldBreedItem,
  type Nature,
  IV_STATS,
  NATURES,
  NATURE_EFFECTS,
  calcBreedingResult,
  suggestBreedingChain,
} from '@/lib/breeding-engine';
import { Badge } from '@/components/ui/badge';
import { RecoverableError } from '@/components/ui/RecoverableError';
import { Slider } from '@/components/ui/slider';
import { useTranslation } from '@/lib/i18n';
import { useLocaleHref } from '@/hooks/useLocaleHref';

// Helper function to get localized pokemon name
const getLocalizedPokemonName = (
  englishName: string,
  pokemonList: GraphQLPokemonSearchIndex[] | undefined,
  language: string,
): string | null => {
  if (!pokemonList) return null;
  
  const pokemon = pokemonList.find(p => p.name === englishName);
  if (!pokemon) return null;
  
  const localizedNameObj = pokemon.pokemon_v2_pokemonspecy?.pokemon_v2_pokemonspeciesnames
    .find((nameObj: { name: string; pokemon_v2_language: { name: string } }) => nameObj.pokemon_v2_language.name === language);
  
  return localizedNameObj?.name || null;
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const STAT_LABELS: Record<IVStat, string> = {
  hp: 'HP',
  atk: 'Atk',
  def: 'Def',
  spa: 'SpA',
  spd: 'SpD',
  spe: 'Spe',
};

const STAT_COLORS: Record<IVStat, string> = {
  hp: 'text-red-800 dark:text-red-300',
  atk: 'text-orange-800 dark:text-orange-300',
  def: 'text-yellow-800 dark:text-yellow-300',
  spa: 'text-blue-800 dark:text-blue-300',
  spd: 'text-green-800 dark:text-green-300',
  spe: 'text-pink-800 dark:text-pink-300',
};

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

interface PokemonPickerProps {
  label: string;
  selected: BreederPokemon | null;
  onSelect: (p: BreederPokemon | null) => void;
}

function PokemonPicker({ label, selected, onSelect }: PokemonPickerProps) {
  const { t, i18n } = useTranslation();
  const currentLanguage = i18n.resolvedLanguage ?? i18n.language ?? 'en';
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);

  const { data: allPokemon, isFetching, isError, error, refetch } = useQuery({
    queryKey: pokemonKeys.allSearchIndex(),
    queryFn: getAllPokemonSearchIndex,
    staleTime: 24 * 60 * 60 * 1000,
    enabled: open || query.length > 0,
  });

const results = useMemo(() => {
     if (!query.trim() || !allPokemon) return [];
     const q = query.toLowerCase();
     return allPokemon
       .filter(p => {
         // Check if query matches the English name
         if (p.name.toLowerCase().includes(q)) return true;
         
          // Check if query matches any localized name
          const species = p.pokemon_v2_pokemonspecy;
           if (species?.pokemon_v2_pokemonspeciesnames) {
            return species.pokemon_v2_pokemonspeciesnames.some((nameObj: { name: string; pokemon_v2_language: { name: string } }) => 
              nameObj.name.toLowerCase().includes(q)
            );
         }
         
         // Also check ID as fallback
         return String(p.id).includes(q);
       })
       .slice(0, 8);
   }, [query, allPokemon]);

  const handleSelect = useCallback(async (name: string) => {
    try {
      const species = await getPokemonSpecies(name);
      const genderRate = species.gender_rate;
      const gender: BreederPokemon['gender'] = genderRate === -1 ? 'genderless' : 'female';

      const breeder: BreederPokemon = {
        name,
        ivs: { hp: 31, atk: 31, def: 31, spa: 0, spd: 31, spe: 31 },
        nature: 'jolly',
        gender,
        eggGroups: species.egg_groups.map(g => g.name),
        isGenderless: genderRate === -1,
        isDitto: name === 'ditto',
        isLegendary: species.is_legendary,
        isMythical: species.is_mythical,
      };
      onSelect(breeder);
      setQuery('');
      setOpen(false);
    } catch {
      const breeder: BreederPokemon = {
        name,
        ivs: { hp: 31, atk: 31, def: 31, spa: 0, spd: 31, spe: 31 },
        nature: 'jolly',
        gender: 'female',
        eggGroups: [],
        isDitto: name === 'ditto',
      };
      onSelect(breeder);
      setQuery('');
      setOpen(false);
    }
  }, [onSelect]);

  return (
    <div className="flex flex-col gap-2">
      <p className="text-[11px] font-black uppercase tracking-[0.18em] text-foreground">{label}</p>

{selected ? (
         <div className="flex items-center gap-3 p-3 rounded-sm bg-secondary/30 border border-border/40 group">
           <div className="relative h-14 w-14 flex-shrink-0 bg-background/50 rounded-sm border border-border/40 flex items-center justify-center overflow-hidden">
             <Image
               src={`https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${allPokemon?.find(pokemon => pokemon.name === selected.name)?.id ?? 0}.png`}
               alt={getLocalizedPokemonName(selected.name, allPokemon, currentLanguage) || selected.name}
               width={56}
               height={56}
               className="object-contain drop-shadow"
               onError={(e) => { e.currentTarget.style.display = 'none'; }}
               unoptimized
             />
           </div>
           <div className="flex-1 min-w-0">
             <p className="font-black text-sm capitalize text-foreground/90">{getLocalizedPokemonName(selected.name, allPokemon, currentLanguage) || selected.name}</p>
             <p className="text-[11px] text-foreground font-semibold uppercase tracking-wider mt-0.5">
               {selected.eggGroups.join(' · ') || t('breeding.unknown_groups')}
             </p>
             <p className="text-[11px] text-foreground font-semibold uppercase mt-0.5">
               {selected.isLegendary ? t('breeding.legendary') : selected.isMythical ? t('breeding.mythical') : selected.isDitto ? t('breeding.ditto') : selected.gender}
            </p>
          </div>
          <button
            type="button"
            onClick={() => { onSelect(null); setQuery(''); }}
            className="touch-target inline-flex min-h-11 items-center rounded-sm border border-transparent px-3 py-1 text-[11px] font-black uppercase tracking-wider text-primary/70 transition-colors hover:border-primary/20 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t('breeding.change')}
          </button>
        </div>
      ) : (
        <div
          className="relative"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setOpen(false);
          }}
        >
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-foreground" />
            <input
              type="text"
              aria-label={label}
              value={query}
              onChange={e => { setQuery(e.target.value); setOpen(true); }}
              onFocus={() => setOpen(true)}
              placeholder={t('breeding.search_placeholder')}
              className="w-full pl-9 pr-3 h-11 rounded-sm border border-border/60 bg-background/50 text-sm font-semibold placeholder:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all"
            />
          </div>
{open && isError ? (
             <RecoverableError
               title={t('common.load_failed')}
               description={t('common.load_failed')}
               error={error}
               onRetry={() => void refetch()}
               retrying={isFetching}
               retryLabel={t('common.retry')}
               retryingLabel={t('common.loading')}
               compact
               className="mt-2"
             />
           ) : open && results.length > 0 && (
             <div className="absolute z-50 top-full mt-1 w-full rounded-sm border border-border/60 bg-card shadow-lg overflow-hidden">
               {results.map(p => {
                 // Get localized name for current language
                 const localizedNameObj = p.pokemon_v2_pokemonspecy?.pokemon_v2_pokemonspeciesnames
                   .find(nameObj => nameObj.pokemon_v2_language.name === currentLanguage);
                 const displayName = localizedNameObj?.name || p.name;
                 
                 return (
                   <button
                     key={p.id}
                     type="button"
                     onClick={() => handleSelect(p.name)}
                     className="flex items-center gap-3 w-full px-3 py-2.5 hover:bg-muted/60 transition-colors text-left"
                   >
                     <Image
                       src={`https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${p.id}.png`}
                       alt={displayName}
                       width={32}
                       height={32}
                       className="object-contain"
                       unoptimized
                     />
                     <span className="font-semibold text-sm capitalize text-foreground/85">{displayName}</span>
                     <span className="ml-auto font-mono text-[11px] text-foreground">#{String(p.id).padStart(3, '0')}</span>
                   </button>
                 );
               })}
             </div>
           )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// IV Editor
// ---------------------------------------------------------------------------

interface IvEditorProps {
  label: string;
  ivs: IVSet;
  onChange: (ivs: IVSet) => void;
}

function IvEditor({ label, ivs, onChange }: IvEditorProps) {
  return (
    <div className="space-y-3">
      <p className="text-[11px] font-black uppercase tracking-[0.18em] text-foreground">{label} IVs</p>
      {IV_STATS.map(stat => (
        <div key={stat} className="flex items-center gap-3">
          <span className={cn('w-8 text-[11px] font-black uppercase tracking-wider', STAT_COLORS[stat])}>
            {STAT_LABELS[stat]}
          </span>
          <div className="flex-1">
            <Slider
              min={0}
              max={31}
              step={1}
              value={[ivs[stat]]}
              onValueChange={(val) => onChange({ ...ivs, [stat]: Array.isArray(val) ? val[0] : (val as number) })}
              getAriaLabel={() => `${label} ${STAT_LABELS[stat]}`}
              className="w-full"
            />
          </div>
          <span className="w-7 text-right font-mono text-[11px] font-black text-foreground tabular-nums">
            {ivs[stat]}
          </span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

interface BreedingCalculatorProps {
  initialPokemon?: string;
}

export function BreedingCalculator({ initialPokemon }: BreedingCalculatorProps) {
  const { t, i18n } = useTranslation();
  const currentLanguage = i18n.resolvedLanguage ?? i18n.language ?? 'en';
  const localeHref = useLocaleHref();

  const { data: allPokemon } = useQuery({
    queryKey: pokemonKeys.allSearchIndex(),
    queryFn: getAllPokemonSearchIndex,
    staleTime: 24 * 60 * 60 * 1000,
  });

  const STEP_LABELS = [t('breeding.step_parents'), t('breeding.step_config'), t('breeding.step_results')];

  const HELD_ITEMS: { value: HeldBreedItem; label: string; desc: string }[] = [
    { value: null, label: t('breeding.item_none'), desc: t('breeding.item_none_desc') },
    { value: 'destiny-knot', label: t('breeding.item_destiny_knot'), desc: t('breeding.item_destiny_knot_desc') },
    { value: 'everstone', label: t('breeding.item_everstone'), desc: t('breeding.item_everstone_desc') },
    { value: 'power-weight', label: t('breeding.item_power_weight'), desc: t('breeding.item_power_weight_desc') },
    { value: 'power-bracer', label: t('breeding.item_power_bracer'), desc: t('breeding.item_power_bracer_desc') },
    { value: 'power-belt', label: t('breeding.item_power_belt'), desc: t('breeding.item_power_belt_desc') },
    { value: 'power-lens', label: t('breeding.item_power_lens'), desc: t('breeding.item_power_lens_desc') },
    { value: 'power-band', label: t('breeding.item_power_band'), desc: t('breeding.item_power_band_desc') },
    { value: 'power-anklet', label: t('breeding.item_power_anklet'), desc: t('breeding.item_power_anklet_desc') },
  ];

  const [step, setStep] = useState(0);

  // Parents
  const [parent1, setParent1] = useState<BreederPokemon | null>(null);
  const [parent2, setParent2] = useState<BreederPokemon | null>(null);

  // Held items (separate from parent state so they're configurable in step 2)
  const [p1Item, setP1Item] = useState<HeldBreedItem>(null);
  const [p2Item, setP2Item] = useState<HeldBreedItem>(null);

  // IVs (may differ from initial selection)
  const [p1IVs, setP1IVs] = useState<IVSet>({ hp: 31, atk: 31, def: 31, spa: 0, spd: 31, spe: 31 });
  const [p2IVs, setP2IVs] = useState<IVSet>({ hp: 31, atk: 31, def: 31, spa: 0, spd: 31, spe: 31 });

  // Target IVs
  const [targetIVs, setTargetIVs] = useState<Partial<Record<IVStat, boolean>>>({
    hp: true, atk: true, def: true, spa: true, spd: true, spe: true,
  });

  // Natures
  const [p1Nature, setP1Nature] = useState<Nature>('jolly');
  const [p2Nature, setP2Nature] = useState<Nature>('jolly');
  const [targetNature, setTargetNature] = useState<Nature>('jolly');

  // Gender
  const [p1Gender, setP1Gender] = useState<'male' | 'female' | 'genderless'>('female');
  const [p2Gender, setP2Gender] = useState<'male' | 'female' | 'genderless'>('male');

  // Build effective parents
  const effectiveP1: BreederPokemon | null = useMemo(() => parent1 ? {
    ...parent1,
    ivs: p1IVs,
    heldItem: p1Item,
    nature: p1Nature,
    gender: parent1.isGenderless ? 'genderless' : p1Gender,
  } : null, [parent1, p1IVs, p1Item, p1Nature, p1Gender]);

  const effectiveP2: BreederPokemon | null = useMemo(() => parent2 ? {
    ...parent2,
    ivs: p2IVs,
    heldItem: p2Item,
    nature: p2Nature,
    gender: parent2.isGenderless ? 'genderless' : p2Gender,
  } : null, [parent2, p2IVs, p2Item, p2Nature, p2Gender]);

  // Real-time compatibility
  const compatibility = useMemo(() => {
    if (!effectiveP1 || !effectiveP2) return null;
    return calcBreedingResult(effectiveP1, effectiveP2, targetIVs);
  }, [effectiveP1, effectiveP2, targetIVs]);

  void suggestBreedingChain;

  const canProceed = step === 0 ? (!!parent1 && !!parent2) : true;

  const handleParent1Select = (p: BreederPokemon | null) => {
    setParent1(p);
    if (!p) return;
    setP1IVs(p.ivs);
    setP1Nature(p.nature as Nature);
    setP1Gender(p.gender === 'genderless' ? 'genderless' : 'female');
  };

  const handleParent2Select = (p: BreederPokemon | null) => {
    setParent2(p);
    if (!p) return;
    setP2IVs(p.ivs);
    setP2Nature(p.nature as Nature);
    setP2Gender(p.gender === 'genderless' ? 'genderless' : 'male');
  };

  useEffect(() => {
    if (!initialPokemon) return;
    let cancelled = false;
    (async () => {
      try {
        const species = await getPokemonSpecies(initialPokemon);
        if (cancelled) return;
        const genderRate = species.gender_rate;
        handleParent1Select({
          name: initialPokemon,
          ivs: { hp: 31, atk: 31, def: 31, spa: 0, spd: 31, spe: 31 },
          nature: 'jolly',
          gender: genderRate === -1 ? 'genderless' : 'female',
          eggGroups: species.egg_groups.map(g => g.name),
          isGenderless: genderRate === -1,
          isDitto: initialPokemon === 'ditto',
          isLegendary: species.is_legendary,
          isMythical: species.is_mythical,
        });
      } catch {
        if (cancelled) return;
        handleParent1Select({
          name: initialPokemon,
          ivs: { hp: 31, atk: 31, def: 31, spa: 0, spd: 31, spe: 31 },
          nature: 'jolly',
          gender: 'female',
          eggGroups: [],
          isDitto: initialPokemon === 'ditto',
        });
      }
    })();
    return () => { cancelled = true; };
  }, [initialPokemon]);

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {/* Step indicator */}
      <div className="flex flex-col items-stretch justify-center gap-1 min-[400px]:flex-row min-[400px]:items-center min-[400px]:gap-0">
        {STEP_LABELS.map((label, i) => (
          <div key={label} className="flex items-center">
            <button
              type="button"
              onClick={() => i < step && setStep(i)}
              disabled={i > step}
              className={cn(
                'touch-target flex min-h-11 min-w-0 items-center gap-2 rounded-sm px-3 py-2 text-center text-[11px] font-black uppercase tracking-[0.15em] transition-[color,background-color,box-shadow] min-[400px]:px-4',
                i === step && 'bg-primary text-primary-foreground',
                i < step && 'text-foreground hover:text-primary cursor-pointer',
                i > step && 'text-foreground cursor-default',
              )}
            >
              <span className={cn(
                'flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-black',
                i === step ? 'bg-primary-foreground/20' : i < step ? 'bg-primary/15' : 'bg-foreground/10',
              )}>{i + 1}</span>
              {label}
            </button>
            {i < STEP_LABELS.length - 1 && (
              <ChevronRight className="mx-1 hidden h-3.5 w-3.5 text-foreground/20 min-[400px]:block" />
            )}
          </div>
        ))}
      </div>

      {/* Step 1: Parent Selection */}
      {step === 0 && (
        <div className="glass-panel p-6 md:p-8 rounded-sm space-y-6">
          <div className="flex items-center gap-3 pb-4 border-b border-border/60">
            <div className="p-2 bg-primary/10 rounded-sm">
              <Egg className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h2 className="font-black text-lg text-foreground/90">{t('breeding.select_parents_title')}</h2>
              <p className="text-xs text-foreground font-medium mt-0.5">{t('breeding.select_parents_desc')}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-4">
              <PokemonPicker label={t('breeding.parent_1')} selected={parent1} onSelect={handleParent1Select} />
              {parent1 && !parent1.isGenderless && !parent1.isDitto && (
                <div className="flex gap-2">
                  {(['female', 'male'] as const).map(g => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setP1Gender(g)}
                      className={cn(
                        'touch-target min-h-11 flex-1 py-2 rounded-sm text-[11px] font-black uppercase tracking-wider border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        p1Gender === g
                          ? 'bg-primary/15 border-primary/30 text-primary'
                          : 'border-border/40 text-foreground hover:border-border/70',
                      )}
                      aria-pressed={p1Gender === g}
                    >
                      {g === 'female' ? t('breeding.female') : t('breeding.male')}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="space-y-4">
              <PokemonPicker label={t('breeding.parent_2')} selected={parent2} onSelect={handleParent2Select} />
              {parent2 && !parent2.isGenderless && !parent2.isDitto && (
                <div className="flex gap-2">
                  {(['female', 'male'] as const).map(g => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setP2Gender(g)}
                      className={cn(
                        'touch-target min-h-11 flex-1 py-2 rounded-sm text-[11px] font-black uppercase tracking-wider border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        p2Gender === g
                          ? 'bg-primary/15 border-primary/30 text-primary'
                          : 'border-border/40 text-foreground hover:border-border/70',
                      )}
                      aria-pressed={p2Gender === g}
                    >
                      {g === 'female' ? t('breeding.female') : t('breeding.male')}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Real-time compatibility badge */}
          {compatibility && (
            <div className={cn(
              'flex items-start gap-3 p-4 rounded-sm border',
              compatibility.compatibility.compatible
                ? 'bg-green-500/10 border-green-500/20'
                : 'bg-red-500/10 border-red-500/20',
            )}>
              {compatibility.compatibility.compatible ? (
                <CheckCircle2 className="h-4 w-4 text-green-800 dark:text-green-300 flex-shrink-0 mt-0.5" />
              ) : (
                <XCircle className="h-4 w-4 text-red-800 dark:text-red-300 flex-shrink-0 mt-0.5" />
              )}
              <div>
                <p className={cn(
                  'text-xs font-black uppercase tracking-wider',
                  compatibility.compatibility.compatible ? 'text-green-800 dark:text-green-300' : 'text-red-800 dark:text-red-300',
                )}>
                  {compatibility.compatibility.compatible ? t('breeding.compatible') : t('breeding.incompatible')}
                </p>
                {compatibility.compatibility.reason && (
                  <p className="text-xs text-foreground mt-1">{compatibility.compatibility.reason}</p>
                )}
                {compatibility.compatibility.compatible && (
                  <p className="text-xs text-foreground mt-1">
                    {t('breeding.egg_species')}: <span className="font-black capitalize">{compatibility.compatibility.eggSpecies}</span>
                    {compatibility.compatibility.sharedGroups.length > 0 && (
                      <> · {t('breeding.shared_groups')}: <span className="font-black">{compatibility.compatibility.sharedGroups.join(', ')}</span></>
                    )}
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={!canProceed}
              onClick={() => setStep(1)}
              className={cn(
                'touch-target flex min-h-11 items-center gap-2 rounded-sm px-6 text-[11px] font-black uppercase tracking-[0.15em] transition-[color,background-color,box-shadow]',
                canProceed
                  ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                  : 'bg-muted text-foreground cursor-not-allowed',
              )}
            >
              {t('breeding.btn_configure')} <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Step 2: Configuration */}
      {step === 1 && (
        <div className="glass-panel p-6 md:p-8 rounded-sm space-y-8">
          <div className="flex items-center gap-3 pb-4 border-b border-border/60">
            <div className="p-2 bg-blue-500/10 rounded-sm">
              <Dna className="h-5 w-5 text-blue-800 dark:text-blue-300" />
            </div>
            <div>
              <h2 className="font-black text-lg text-foreground/90">{t('breeding.config_title')}</h2>
              <p className="text-xs text-foreground font-medium mt-0.5">{t('breeding.config_desc')}</p>
            </div>
          </div>

          {/* Held Items */}
          <div className="space-y-3">
            <p className="text-[11px] font-black uppercase tracking-[0.18em] text-foreground">{t('breeding.held_items')}</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <p className="text-xs font-bold text-foreground mb-2 capitalize">{parent1?.name ?? t('breeding.parent_1')}</p>
                <div className="flex flex-wrap gap-2">
                  {HELD_ITEMS.map(item => (
                    <button
                      key={String(item.value)}
                      type="button"
                      onClick={() => setP1Item(item.value)}
                      title={item.desc}
                      className={cn(
                        'touch-target min-h-11 rounded-sm border px-3 py-1.5 text-[11px] font-black uppercase tracking-wider transition-[color,background-color,border-color]',
                        p1Item === item.value
                          ? 'bg-primary/15 border-primary/30 text-primary'
                          : 'border-border/40 text-foreground hover:border-border/70 hover:text-foreground',
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-xs font-bold text-foreground mb-2 capitalize">{parent2?.name ?? t('breeding.parent_2')}</p>
                <div className="flex flex-wrap gap-2">
                  {HELD_ITEMS.map(item => (
                    <button
                      key={String(item.value)}
                      type="button"
                      onClick={() => setP2Item(item.value)}
                      title={item.desc}
                      className={cn(
                        'touch-target min-h-11 rounded-sm border px-3 py-1.5 text-[11px] font-black uppercase tracking-wider transition-[color,background-color,border-color]',
                        p2Item === item.value
                          ? 'bg-primary/15 border-primary/30 text-primary'
                          : 'border-border/40 text-foreground hover:border-border/70 hover:text-foreground',
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

{/* IVs */}
           <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
             <IvEditor label={getLocalizedPokemonName(parent1?.name ?? '', allPokemon, currentLanguage) ?? (parent1?.name ?? t('breeding.parent_1'))} ivs={p1IVs} onChange={setP1IVs} />
             <IvEditor label={getLocalizedPokemonName(parent2?.name ?? '', allPokemon, currentLanguage) ?? (parent2?.name ?? t('breeding.parent_2'))} ivs={p2IVs} onChange={setP2IVs} />
           </div>

          {/* Target IVs */}
          <div className="space-y-3">
            <p className="text-[11px] font-black uppercase tracking-[0.18em] text-foreground">{t('breeding.target_ivs')}</p>
            <div className="flex flex-wrap gap-2">
              {IV_STATS.map(stat => (
                <button
                  key={stat}
                  type="button"
                  aria-pressed={targetIVs[stat]}
                  onClick={() => setTargetIVs(prev => ({ ...prev, [stat]: !prev[stat] }))}
                  className={cn(
                    'touch-target min-h-11 rounded-sm border px-4 py-2 text-[11px] font-black uppercase tracking-wider transition-[color,background-color,border-color]',
                    targetIVs[stat]
                      ? 'bg-primary/15 border-primary/30 text-primary'
                      : 'border-border/40 text-foreground hover:border-border/70',
                  )}
                >
                  {STAT_LABELS[stat]}
                </button>
              ))}
            </div>
          </div>

          {/* Target Nature */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <p className="text-[11px] font-black uppercase tracking-[0.18em] text-foreground">{t('breeding.target_nature')}</p>
              {(p1Item === 'everstone' || p2Item === 'everstone') && (
                <Badge variant="outline" className="text-[11px] font-black border-green-500/30 text-green-800 dark:text-green-300 bg-green-500/10">
                  {t('breeding.nature_guaranteed')}
                </Badge>
              )}
            </div>
            <select
              aria-label={t('breeding.target_nature')}
              value={targetNature}
              onChange={e => setTargetNature(e.target.value as Nature)}
              className="touch-target w-full max-w-xs rounded-sm border border-border/60 bg-background/50 px-3 py-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary capitalize"
            >
              {NATURES.map(n => {
                const effect = NATURE_EFFECTS[n];
                const suffix = effect.up ? ` (+${STAT_LABELS[effect.up]}/-${STAT_LABELS[effect.down!]})` : ' (neutral)';
                return <option key={n} value={n}>{n}{suffix}</option>;
              })}
            </select>
          </div>

          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setStep(0)}
              className="touch-target flex min-h-11 items-center gap-2 rounded-sm border border-border/60 px-4 text-[11px] font-black uppercase tracking-[0.15em] text-foreground hover:border-border/80 hover:text-foreground transition-[color,border-color]"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> {t('breeding.btn_back')}
            </button>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="touch-target flex min-h-11 items-center gap-2 rounded-sm bg-primary px-6 text-[11px] font-black uppercase tracking-[0.15em] text-primary-foreground hover:bg-primary/90 transition-[background-color]"
            >
              {t('breeding.btn_see_results')} <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Step 3: Results */}
      {step === 2 && compatibility && (
        <div className="glass-panel p-6 md:p-8 rounded-sm space-y-8">
          <div className="flex items-center gap-3 pb-4 border-b border-border/60">
            <div className="p-2 bg-emerald-500/10 rounded-sm">
              <FlaskConical className="h-5 w-5 text-emerald-800 dark:text-emerald-300" />
            </div>
            <div>
              <h2 className="font-black text-lg text-foreground/90">{t('breeding.results_title')}</h2>
              <p className="text-xs text-foreground font-medium mt-0.5">{t('breeding.results_desc')}</p>
            </div>
          </div>

          {!compatibility.compatibility.compatible ? (
            <div className="flex items-start gap-3 p-5 rounded-sm bg-red-500/10 border border-red-500/20">
              <AlertTriangle className="h-5 w-5 text-red-800 dark:text-red-300 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-black text-sm text-red-800 dark:text-red-300 uppercase tracking-wider">{t('breeding.incompatible_parents')}</p>
                <p className="text-xs text-foreground mt-1">{compatibility.compatibility.reason}</p>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Main stats */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="bg-secondary/30 border border-border/40 rounded-sm p-4 text-center">
                  <p className="text-[11px] font-black uppercase tracking-[0.15em] text-foreground mb-2">{t('breeding.probability')}</p>
                  <p className="text-2xl font-black text-primary tabular-nums">
                    {(compatibility.targetIvProbability * 100).toFixed(2)}%
                  </p>
                </div>
                <div className="bg-secondary/30 border border-border/40 rounded-sm p-4 text-center">
                  <p className="text-[11px] font-black uppercase tracking-[0.15em] text-foreground mb-2">{t('breeding.expected_eggs')}</p>
                  <p className="text-2xl font-black text-foreground/90 tabular-nums">
                    {compatibility.expectedEggs === Infinity ? '∞' : `~${compatibility.expectedEggs}`}
                  </p>
                </div>
                <div className="bg-secondary/30 border border-border/40 rounded-sm p-4 text-center">
                  <p className="text-[11px] font-black uppercase tracking-[0.15em] text-foreground mb-2">{t('breeding.iv_slots')}</p>
                  <p className="text-2xl font-black text-blue-800 dark:text-blue-300 tabular-nums">{compatibility.ivSlotsInherited}</p>
                </div>
                <div className={cn(
                  'border rounded-sm p-4 text-center',
                  compatibility.natureGuaranteed
                    ? 'bg-green-500/10 border-green-500/20'
                    : 'bg-secondary/30 border-border/40',
                )}>
                  <p className="text-[11px] font-black uppercase tracking-[0.15em] text-foreground mb-2">{t('breeding.nature')}</p>
                  <p className={cn(
                    'text-sm font-black capitalize',
                    compatibility.natureGuaranteed ? 'text-green-800 dark:text-green-300' : 'text-foreground',
                  )}>
                    {compatibility.natureGuaranteed ? `${targetNature} ✓` : t('breeding.nature_random')}
                  </p>
                </div>
              </div>

              {/* IV Breakdown table */}
              <div className="space-y-2">
                <p className="text-[11px] font-black uppercase tracking-[0.18em] text-foreground">{t('breeding.iv_breakdown')}</p>
                <div className="rounded-sm border border-border/40 overflow-hidden">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-secondary/30 border-b border-border/40">
                        <th className="px-4 py-2.5 text-left text-[11px] font-black uppercase tracking-[0.15em] text-foreground">{t('breeding.col_stat')}</th>
                        <th className="px-4 py-2.5 text-left text-[11px] font-black uppercase tracking-[0.15em] text-foreground">{t('breeding.col_best_source')}</th>
                        <th className="px-4 py-2.5 text-center text-[11px] font-black uppercase tracking-[0.15em] text-foreground">{t('breeding.col_p1_iv')}</th>
                        <th className="px-4 py-2.5 text-center text-[11px] font-black uppercase tracking-[0.15em] text-foreground">{t('breeding.col_p2_iv')}</th>
                        <th className="px-4 py-2.5 text-center text-[11px] font-black uppercase tracking-[0.15em] text-foreground">{t('breeding.col_target')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/20">
                      {IV_STATS.map(stat => {
                        const slot = compatibility.ivBreakdown.find(s => s.stat === stat);
                        const isTarget = !!targetIVs[stat];
                        return (
                          <tr key={stat} className={cn('transition-colors', isTarget && 'bg-primary/5')}>
                            <td className={cn('px-4 py-2.5 font-black', STAT_COLORS[stat])}>
                              {STAT_LABELS[stat]}
                            </td>
                            <td className="px-4 py-2.5 text-foreground font-semibold capitalize">
                              {slot ? (slot.guaranteed ? `${slot.source} (${t('breeding.guaranteed')})` : slot.source) : '-'}
                            </td>
                            <td className={cn('px-4 py-2.5 text-center font-black tabular-nums', p1IVs[stat] === 31 ? 'text-green-800 dark:text-green-300' : 'text-foreground')}>
                              {p1IVs[stat]}
                            </td>
                            <td className={cn('px-4 py-2.5 text-center font-black tabular-nums', p2IVs[stat] === 31 ? 'text-green-800 dark:text-green-300' : 'text-foreground')}>
                              {p2IVs[stat]}
                            </td>
                            <td className="px-4 py-2.5 text-center">
                              {isTarget ? (
                                <span className="text-primary font-black text-[11px]">31 ✓</span>
                              ) : (
                                <span className="text-foreground text-[11px]">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Tips */}
              <div className="flex items-start gap-3 p-4 rounded-sm bg-blue-500/10 border border-blue-500/20">
                <Info className="h-4 w-4 text-blue-800 dark:text-blue-300 flex-shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs text-foreground">
                  {!compatibility.ivSlotsInherited || compatibility.ivSlotsInherited < 5 ? (
                    <p>{t('breeding.tip_destiny_knot')}</p>
                  ) : null}
                  {!compatibility.natureGuaranteed && (
                    <p>{t('breeding.tip_everstone')}</p>
                  )}
                  <p>{t('breeding.tip_gen9')}</p>
                </div>
              </div>

{/* Link to Egg Move Explorer */}
               {parent1 && (
                 <div className="flex items-center justify-between p-4 rounded-sm bg-secondary/20 border border-border/40">
                   <div>
                     <p className="text-xs font-black uppercase tracking-wider text-foreground">{t('breeding.egg_move_link_title')}</p>
                     <p className="text-[11px] text-foreground mt-0.5">{t('breeding.egg_move_link_desc', { name: getLocalizedPokemonName(parent1.name, allPokemon, currentLanguage) || parent1.name })}</p>
                   </div>
                   <Link
                     href={localeHref(`/breeding?pokemon=${parent1.name}&tab=egg-moves`)}
                     className="touch-target flex min-h-11 items-center gap-1.5 px-4 py-2 rounded-sm text-[11px] font-black uppercase tracking-wider bg-primary/10 text-primary border border-primary/20 hover:bg-primary/20 transition-all"
                   >
                     {t('breeding.btn_explore')} <ExternalLink className="h-3 w-3" />
                   </Link>
                 </div>
               )}
            </div>
          )}

          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="touch-target flex min-h-11 items-center gap-2 px-4 py-2 rounded-sm text-[11px] font-black uppercase tracking-[0.15em] border border-border/60 text-foreground hover:border-border/80 hover:text-foreground transition-all"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> {t('breeding.btn_back')}
            </button>
            <button
              type="button"
              onClick={() => { setStep(0); setParent1(null); setParent2(null); }}
              className="touch-target flex min-h-11 items-center gap-2 px-4 py-2 rounded-sm text-[11px] font-black uppercase tracking-[0.15em] border border-border/60 text-foreground hover:border-border/80 hover:text-foreground transition-all"
            >
              <Shuffle className="h-3.5 w-3.5" /> {t('breeding.btn_new_pair')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
