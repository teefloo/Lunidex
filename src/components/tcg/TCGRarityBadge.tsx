'use client';

import { cn } from '@/lib/utils';
import { useTranslation } from '@/lib/i18n';
import { getCanonicalTcgRarity } from '@/lib/tcg-rarity';
import { getTCGRarityAbbreviation, getTCGRarityLabel } from '@/lib/tcg-labels';
import { DEFAULT_RARITY_TONE, RARITY_TONES, type RarityTone } from './rarity-tones';

export { DEFAULT_RARITY_TONE, RARITY_TONES, type RarityTone };

export function getRarityTone(rarity?: string | null): RarityTone {
  const key = getCanonicalTcgRarity(rarity);
  return RARITY_TONES[key] ?? DEFAULT_RARITY_TONE;
}

interface TCGRarityBadgeProps {
  rarity?: string | null;
  className?: string;
  compact?: boolean;
}

export function TCGRarityBadge({ rarity, className, compact = false }: TCGRarityBadgeProps) {
  const { t } = useTranslation();
  if (!rarity) return null;

  const tone = getRarityTone(rarity);
  const fullLabel = getTCGRarityLabel(rarity, t);

  return (
    <span
      role={compact ? 'img' : undefined}
      aria-label={compact ? fullLabel : undefined}
      title={compact ? fullLabel : undefined}
      tabIndex={compact ? 0 : undefined}
      className={cn(
        'inline-flex items-center rounded-sm border text-[11px] font-black uppercase',
        compact ? 'px-1.5 py-0.5 text-[10px] tracking-wide' : 'px-2 py-0.5 tracking-[0.1em]',
        compact && 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
        tone.bg,
        tone.text,
        tone.border,
        className,
      )}
    >
      {compact ? getTCGRarityAbbreviation(rarity) : fullLabel}
    </span>
  );
}
