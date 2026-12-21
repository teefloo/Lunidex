import Link from 'next/link';
import { ChevronRight, ExternalLink, Layers, Sparkles } from 'lucide-react';
import type { SealedProductMetadata, SealedReleasePrecision } from '@primedex/core/types/sealed';
import type { SealedTranslateFn } from '@/lib/tcg-sealed-presentation';

export interface SealedMetadataSectionProps {
  metadata: SealedProductMetadata | null | undefined;
  cardmarketName: string;
  language: string;
  t: SealedTranslateFn;
  /** When true, omits fields already promoted to the parent product hero (nameFr, releaseDateFr). */
  hideHeroFields?: boolean;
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
  hideHeroFields = false,
}: SealedMetadataSectionProps) {
  if (!metadata) return null;

  const trimmedNameFr = metadata.nameFr?.trim() ?? '';
  const showNameFr =
    !hideHeroFields &&
    trimmedNameFr.length > 0 &&
    trimmedNameFr.toLowerCase() !== cardmarketName.trim().toLowerCase();

  const releaseDateLabel = hideHeroFields
    ? null
    : formatPokepediaReleaseDate(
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
      className="mt-6 rounded-3xl bg-card/65 p-5 ring-1 ring-border/40 sm:mt-8 sm:p-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="sealed-metadata-heading" className="text-xl font-semibold tracking-tight text-foreground">
          {t('tcg.sealed.metadata.title')}
        </h2>
        {hasBadges ? (
          <div className="flex flex-wrap gap-2">
            {metadata.isFrenchExclusive ? (
              <span className="inline-flex items-center rounded-full bg-primary/12 px-3 py-1 text-xs font-medium text-primary">
                {t('tcg.sealed.metadata.french_exclusive')}
              </span>
            ) : null}
            {metadata.hasJumboCard ? (
              <span className="inline-flex items-center rounded-full bg-muted/70 px-3 py-1 text-xs font-medium text-foreground/75">
                {t('tcg.sealed.metadata.has_jumbo')}
              </span>
            ) : null}
            {metadata.hasStampedCard ? (
              <span className="inline-flex items-center rounded-full bg-muted/70 px-3 py-1 text-xs font-medium text-foreground/75">
                {t('tcg.sealed.metadata.has_stamped')}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {hasDetails ? (
        <dl className="mt-5 grid gap-x-8 gap-y-4 border-t border-border/35 pt-5 sm:grid-cols-2 lg:grid-cols-4">
          {showNameFr ? (
            <div>
              <dt className="text-xs font-medium text-foreground/50">
                {t('tcg.sealed.metadata.name_fr')}
              </dt>
              <dd className="mt-1 break-words text-sm font-semibold text-foreground">{trimmedNameFr}</dd>
            </div>
          ) : null}
          {releaseDateLabel ? (
            <div>
              <dt className="text-xs font-medium text-foreground/50">
                {t('tcg.sealed.metadata.release_date_fr')}
              </dt>
              <dd className="mt-1 text-sm font-semibold text-foreground">{releaseDateLabel}</dd>
            </div>
          ) : null}
          {boosterCount !== null ? (
            <div>
              <dt className="text-xs font-medium text-foreground/50">
                {t('tcg.sealed.metadata.booster_count')}
              </dt>
              <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">{boosterCount}</dd>
            </div>
          ) : null}
          {ean ? (
            <div>
              <dt className="text-xs font-medium text-foreground/50">
                {t('tcg.sealed.metadata.ean')}
              </dt>
              <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-foreground">{ean}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      {boosters.length > 0 ? (
        <div className="mt-6 border-t border-border/35 pt-6">
          <h3 className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
            <Layers size={15} className="text-primary" aria-hidden="true" />
            {t('tcg.sealed.metadata.boosters')}
          </h3>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {boosters.map((booster, index) => (
              <li
                key={`${booster.setCode ?? booster.setNameFr}-${index}`}
                className="flex items-center justify-between gap-3 rounded-xl bg-background/50 px-4 py-3 text-sm"
              >
                <span className="min-w-0 truncate font-medium text-foreground/85">{booster.setNameFr}</span>
                <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-primary">{booster.count} ×</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {promoCards.length > 0 ? (
        <div className="mt-6 border-t border-border/35 pt-6">
          <h3 className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
            <Sparkles size={15} className="text-primary" aria-hidden="true" />
            {t('tcg.sealed.metadata.promo_cards')}
          </h3>
          <ul className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {promoCards.map((promo, index) => {
              const refLabel = [promo.setCode, promo.cardNumber].filter(Boolean).join(' ');
              const badges = promo.isJumbo || promo.isStamped ? (
                <span className="flex shrink-0 flex-wrap gap-1.5">
                  {promo.isJumbo ? (
                    <span className="inline-flex items-center rounded-full bg-muted/70 px-2 py-0.5 text-[11px] font-medium text-foreground/75">
                      {t('tcg.sealed.metadata.jumbo')}
                    </span>
                  ) : null}
                  {promo.isStamped ? (
                    <span
                      title={promo.stampText || undefined}
                      className="inline-flex items-center rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary"
                    >
                      {promo.stampText
                        ? `${t('tcg.sealed.metadata.stamped')} · ${promo.stampText}`
                        : t('tcg.sealed.metadata.stamped')}
                    </span>
                  ) : null}
                </span>
              ) : null;

              const details = (
                <span className="min-w-0 flex-1">
                  <span className="font-semibold text-foreground">{promo.name}</span>
                  {refLabel ? (
                    <span className="ml-2 font-mono text-xs text-foreground/50">{refLabel}</span>
                  ) : null}
                </span>
              );

              if (promo.tcgdexCardId) {
                return (
                  <li key={`${promo.tcgdexCardId}-${index}`} className="min-w-0">
                    <Link
                      href={`/${language}/tcg/cards/${encodeURIComponent(promo.tcgdexCardId)}`}
                      className="group flex min-h-12 items-center justify-between gap-3 rounded-xl bg-background/60 px-4 py-3 text-sm ring-1 ring-border/40 transition-all hover:bg-background hover:shadow-sm hover:ring-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      <Sparkles size={14} className="shrink-0 text-primary/80" aria-hidden="true" />
                      {details}
                      {badges}
                      <ChevronRight size={16} className="shrink-0 text-foreground/40 transition-transform group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden="true" />
                    </Link>
                  </li>
                );
              }

              return (
                <li
                  key={`${promo.name}-${index}`}
                  className="flex min-h-12 items-center justify-between gap-3 rounded-xl bg-background/35 px-4 py-3 text-sm"
                >
                  {details}
                  {badges}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div className="mt-6 border-t border-border/35 pt-4">
        <a
          href={metadata.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-10 items-center gap-1.5 text-xs font-medium text-foreground/55 underline-offset-4 transition-colors hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span>{t('tcg.sealed.metadata.source_attribution')}</span>
          <ExternalLink size={12} aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}
