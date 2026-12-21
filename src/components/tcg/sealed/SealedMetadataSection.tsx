import Link from 'next/link';
import { ExternalLink, Layers, Sparkles } from 'lucide-react';
import type { SealedProductMetadata, SealedReleasePrecision } from '@primedex/core/types/sealed';
import type { SealedTranslateFn } from '@/lib/tcg-sealed-presentation';

export interface SealedMetadataSectionProps {
  metadata: SealedProductMetadata | null | undefined;
  cardmarketName: string;
  language: string;
  t: SealedTranslateFn;
}

function isValidUtcDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Formats a Poképédia release date according to its known precision
 * without inventing missing day or month segments.
 */
export function formatPokepediaReleaseDate(
  value: string | null,
  precision: SealedReleasePrecision,
  language: string,
): string | null {
  if (!value || precision === 'unknown') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (precision === 'year') {
    return /^\d{4}$/.test(trimmed) ? trimmed : null;
  }

  if (precision === 'quarter') {
    const match = trimmed.match(/^(\d{4})-Q([1-4])$/i);
    if (!match) return null;
    const year = match[1];
    const quarter = Number(match[2]);
    if (language.toLowerCase().startsWith('fr')) {
      return `${quarter === 1 ? '1er' : `${quarter}e`} trimestre ${year}`;
    }
    return `Q${quarter} ${year}`;
  }

  if (precision === 'month') {
    const match = trimmed.match(/^(\d{4})-(\d{2})$/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (month < 1 || month > 12) return null;
    try {
      return new Intl.DateTimeFormat(language, {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(year, month - 1, 1)));
    } catch {
      return trimmed;
    }
  }

  if (precision === 'day') {
    const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!isValidUtcDate(year, month, day)) return null;
    try {
      return new Intl.DateTimeFormat(language, {
        dateStyle: 'long',
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(year, month - 1, day)));
    } catch {
      return trimmed;
    }
  }

  return null;
}

export function SealedMetadataSection({
  metadata,
  cardmarketName,
  language,
  t,
}: SealedMetadataSectionProps) {
  if (!metadata) return null;

  const trimmedNameFr = metadata.nameFr?.trim() ?? '';
  const showNameFr =
    trimmedNameFr.length > 0 &&
    trimmedNameFr.toLowerCase() !== cardmarketName.trim().toLowerCase();

  const releaseDateLabel = formatPokepediaReleaseDate(
    metadata.releaseDateFr,
    metadata.releaseDatePrecision,
    language,
  );

  const boosterCount =
    typeof metadata.boosterCount === 'number' && Number.isFinite(metadata.boosterCount)
      ? metadata.boosterCount
      : null;

  const ean = metadata.ean?.trim() || null;
  const boosters = metadata.boosters ?? [];
  const promoCards = metadata.promoCards ?? [];

  const hasBadges = metadata.isFrenchExclusive || metadata.hasJumboCard || metadata.hasStampedCard;
  const hasDetails = showNameFr || releaseDateLabel !== null || boosterCount !== null || ean !== null;
  const hasContent = hasBadges || hasDetails || boosters.length > 0 || promoCards.length > 0;

  if (!hasContent) return null;

  return (
    <section
      aria-labelledby="sealed-metadata-heading"
      className="mt-8 rounded-sm border border-border/60 bg-card/40 p-5 sm:p-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="sealed-metadata-heading" className="text-xl font-black tracking-tight">
          {t('tcg.sealed.metadata.title')}
        </h2>
        {hasBadges ? (
          <div className="flex flex-wrap gap-2">
            {metadata.isFrenchExclusive ? (
              <span className="inline-flex items-center rounded-sm border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary">
                {t('tcg.sealed.metadata.french_exclusive')}
              </span>
            ) : null}
            {metadata.hasJumboCard ? (
              <span className="inline-flex items-center rounded-sm border border-border/60 bg-background/40 px-2.5 py-1 text-xs font-bold text-foreground/80">
                {t('tcg.sealed.metadata.has_jumbo')}
              </span>
            ) : null}
            {metadata.hasStampedCard ? (
              <span className="inline-flex items-center rounded-sm border border-border/60 bg-background/40 px-2.5 py-1 text-xs font-bold text-foreground/80">
                {t('tcg.sealed.metadata.has_stamped')}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {hasDetails ? (
        <dl className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {showNameFr ? (
            <div className="rounded-sm border border-border/60 bg-background/25 p-3">
              <dt className="text-xs font-bold uppercase tracking-wider text-foreground/55">
                {t('tcg.sealed.metadata.name_fr')}
              </dt>
              <dd className="mt-1 break-words text-sm font-bold text-foreground">{trimmedNameFr}</dd>
            </div>
          ) : null}
          {releaseDateLabel ? (
            <div className="rounded-sm border border-border/60 bg-background/25 p-3">
              <dt className="text-xs font-bold uppercase tracking-wider text-foreground/55">
                {t('tcg.sealed.metadata.release_date_fr')}
              </dt>
              <dd className="mt-1 text-sm font-bold text-foreground">{releaseDateLabel}</dd>
            </div>
          ) : null}
          {boosterCount !== null ? (
            <div className="rounded-sm border border-border/60 bg-background/25 p-3">
              <dt className="text-xs font-bold uppercase tracking-wider text-foreground/55">
                {t('tcg.sealed.metadata.booster_count')}
              </dt>
              <dd className="mt-1 text-sm font-bold tabular-nums text-foreground">{boosterCount}</dd>
            </div>
          ) : null}
          {ean ? (
            <div className="rounded-sm border border-border/60 bg-background/25 p-3">
              <dt className="text-xs font-bold uppercase tracking-wider text-foreground/55">
                {t('tcg.sealed.metadata.ean')}
              </dt>
              <dd className="mt-1 font-mono text-sm font-bold tabular-nums text-foreground">{ean}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      {boosters.length > 0 ? (
        <div className="mt-6">
          <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.14em] text-foreground/65">
            <Layers size={14} className="text-primary" aria-hidden="true" />
            {t('tcg.sealed.metadata.boosters')}
          </h3>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {boosters.map((booster, index) => (
              <li
                key={`${booster.setCode ?? booster.setNameFr}-${index}`}
                className="flex items-center justify-between gap-3 rounded-sm border border-border/60 bg-background/25 px-3 py-2 text-sm"
              >
                <span className="min-w-0 truncate font-medium text-foreground/85">{booster.setNameFr}</span>
                <span className="shrink-0 font-bold tabular-nums text-primary">{booster.count} ×</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {promoCards.length > 0 ? (
        <div className="mt-6">
          <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.14em] text-foreground/65">
            <Sparkles size={14} className="text-primary" aria-hidden="true" />
            {t('tcg.sealed.metadata.promo_cards')}
          </h3>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {promoCards.map((promo, index) => {
              const refLabel = [promo.setCode, promo.cardNumber].filter(Boolean).join(' ');
              const cardContent = (
                <span className="min-w-0 flex-1">
                  <span className="font-bold text-foreground">{promo.name}</span>
                  {refLabel ? (
                    <span className="ml-2 font-mono text-xs text-foreground/55">{refLabel}</span>
                  ) : null}
                </span>
              );

              return (
                <li
                  key={`${promo.tcgdexCardId ?? promo.name}-${index}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-border/60 bg-background/25 px-3 py-2 text-sm"
                >
                  {promo.tcgdexCardId ? (
                    <Link
                      href={`/${language}/tcg/cards/${encodeURIComponent(promo.tcgdexCardId)}`}
                      className="inline-flex min-h-11 min-w-0 flex-1 items-center gap-2 text-primary underline-offset-4 transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {cardContent}
                    </Link>
                  ) : (
                    <div className="inline-flex min-h-11 min-w-0 flex-1 items-center gap-2">
                      {cardContent}
                    </div>
                  )}
                  {promo.isJumbo || promo.isStamped ? (
                    <span className="flex shrink-0 flex-wrap gap-1.5">
                      {promo.isJumbo ? (
                        <span className="inline-flex items-center rounded-sm border border-border/60 bg-card/60 px-2 py-0.5 text-[11px] font-bold text-foreground/75">
                          {t('tcg.sealed.metadata.jumbo')}
                        </span>
                      ) : null}
                      {promo.isStamped ? (
                        <span
                          title={promo.stampText || undefined}
                          className="inline-flex items-center rounded-sm border border-primary/35 bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary"
                        >
                          {promo.stampText
                            ? `${t('tcg.sealed.metadata.stamped')} · ${promo.stampText}`
                            : t('tcg.sealed.metadata.stamped')}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div className="mt-6 border-t border-border/50 pt-4">
        <a
          href={metadata.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-foreground/65 underline-offset-4 transition-colors hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span>{t('tcg.sealed.metadata.source_attribution')}</span>
          <ExternalLink size={13} aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}
