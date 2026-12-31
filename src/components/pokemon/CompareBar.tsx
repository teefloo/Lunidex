'use client';

import { usePrimeDexStore } from '@/store/primedex';
import { useQueries } from '@tanstack/react-query';
import { getPokemonDetail } from '@/lib/api';
import { motion, AnimatePresence } from 'framer-motion';
import { X, ArrowLeftRight, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { useTranslation } from '@/lib/i18n';
import { useClientLanguage, useLocaleHref } from '@/hooks/useLocaleHref';
import { getPokemonDisplayName } from '@/lib/form-names';
import Image from 'next/image';

export default function CompareBar() {
  const compareList = usePrimeDexStore(s => s.compareList);
  const removeFromCompare = usePrimeDexStore(s => s.removeFromCompare);
  const clearCompare = usePrimeDexStore(s => s.clearCompare);
  const { t } = useTranslation();
  const lang = useClientLanguage();
  const localeHref = useLocaleHref();

  const pokemonQueries = useQueries({
    queries: compareList.map(id => ({
      queryKey: ['pokemon-compare-bar', id],
      queryFn: () => getPokemonDetail(id.toString()),
      staleTime: 10 * 60 * 1000,
    }))
  });

  if (compareList.length === 0) return null;

  return (
    <div className="compare-bar-overlay fixed left-1/2 -translate-x-1/2 z-[100] w-[95%] max-w-2xl">
      <motion.div
        initial={{ y: 100, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 100, opacity: 0 }}
        className="glass-toolbar flex items-center justify-between gap-4 rounded-[var(--radius-surface)] border-primary/20 p-4"
      >
        <div className="flex items-center gap-3 overflow-x-auto scrollbar-hide pt-4 pb-1">
          <AnimatePresence mode="popLayout">
            {pokemonQueries.map((query, idx) => {
              const pokemon = query.data;
              const id = compareList[idx];
              
              return (
                <motion.div 
                  key={id}
                  layout
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.8, opacity: 0 }}
                  className="relative group shrink-0"
                >
                  <div className="glass-card flex h-14 w-14 items-center justify-center rounded-[var(--radius-control)] p-2">
                    {query.isLoading ? (
                      <div className="w-6 h-6 border-2 border-primary/30 border-t-primary rounded-[var(--radius-control)] animate-spin" />
                    ) : pokemon?.sprites?.front_default ? (
                      <Image
                        src={pokemon.sprites.front_default}
                        alt={getPokemonDisplayName({
                          name: pokemon.name,
                          baseLocalizedName: pokemon.species.name,
                          baseSpeciesName: pokemon.species.name,
                          lang,
                        })}
                        width={40}
                        height={40}
                        sizes="40px"
                        className="w-full h-full object-contain filter drop-shadow-md"
                        unoptimized
                      />
                    ) : (
                      <div className="w-10 h-10 bg-background/50 rounded-lg flex items-center justify-center text-foreground/30 text-xs font-bold">
                        {pokemon?.name?.charAt(0).toUpperCase() ?? '?'}
                      </div>
                    )}
                  </div>
                  <button 
                    onClick={() => removeFromCompare(id)}
                    className="absolute -top-3 -right-3 min-w-[44px] min-h-[44px] flex items-center justify-center bg-destructive text-primary-foreground rounded-[var(--radius-control)] opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-opacity shadow-lg"
                    aria-label={t('card.remove_compare')}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </motion.div>
              );
            })}
          </AnimatePresence>
          
          {compareList.length < 3 && (
            <div className="w-14 h-14 rounded-[var(--radius-control)] border-2 border-dashed border-border/60 flex items-center justify-center text-foreground/20">
              <span className="text-xs font-black">+{3 - compareList.length}</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button 
            variant="ghost" 
            size="icon" 
            onClick={clearCompare}
            className="touch-target hover:bg-destructive/10 hover:text-destructive rounded-[var(--radius-control)]"
            aria-label={t('compare.clear')}
            title={t('compare.clear')}
          >
            <Trash2 className="w-5 h-5" />
          </Button>
          
          {compareList.length < 2 ? (
            <Button
              className="rounded-[var(--radius-control)] font-semibold gap-2 px-6"
              disabled
              aria-disabled="true"
              title={t('compare.need_two')}
            >
              <ArrowLeftRight className="w-4 h-4" />
              {t('nav.compare')}
            </Button>
          ) : (
            <Link
              href={localeHref('/compare')}
              className="touch-target inline-flex min-h-12 items-center justify-center rounded-[var(--radius-control)] bg-primary px-6 font-semibold gap-2 text-primary-foreground transition-[filter,background-color] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeftRight className="w-4 h-4" />
              {t('nav.compare')}
            </Link>
          )}
        </div>
      </motion.div>
    </div>
  );
}
