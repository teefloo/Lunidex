'use client';

import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
  type MotionValue,
} from 'framer-motion';
import {
  HOME_CATALOG_PREVIEW_CARDS,
  getHomeCatalogPreviewImageSrcSet,
  getHomeCatalogSetTranslationKey,
  getHomeShowcaseCardImage,
  getHomeShowcaseCardName,
  type HomeCatalogPreviewCard,
} from '@/lib/home-catalog-preview';
import { useTranslation } from '@/lib/i18n';
import type { SupportedLanguage } from '@/lib/languages';
import { localeHref } from '@/lib/seo';
import { getCanonicalTcgRarity } from '@/lib/tcg-rarity';

const STAGE_CARDS = [
  {
    id: 'sv02-203',
    accent: '#e85d2a',
    fanX: '-142%',
    binderX: '-224%',
    fanY: 28,
    fanAngle: -15,
    fanScale: 0.85,
    baseZ: 1,
    toggleable: false,
  },
  {
    id: 'sv03.5-199',
    accent: '#ea580c',
    fanX: '-74%',
    binderX: '-112%',
    fanY: 10,
    fanAngle: -7.5,
    fanScale: 0.93,
    baseZ: 2,
    toggleable: false,
  },
  {
    id: 'swsh7-215',
    accent: '#14b8a6',
    fanX: '0%',
    binderX: '0%',
    fanY: -4,
    fanAngle: 0,
    fanScale: 1,
    baseZ: 4,
    toggleable: false,
  },
  {
    id: 'sv03.5-200',
    accent: '#3b82f6',
    fanX: '74%',
    binderX: '112%',
    fanY: 10,
    fanAngle: 7.5,
    fanScale: 0.93,
    baseZ: 2,
    toggleable: true,
  },
  {
    id: 'sv04-251',
    accent: '#be185d',
    fanX: '142%',
    binderX: '224%',
    fanY: 28,
    fanAngle: 15,
    fanScale: 0.85,
    baseZ: 1,
    toggleable: true,
  },
] as const;

const CENTER_INDEX = 2;
const STAGE_IMAGE_SIZES = '(max-width: 639px) 48vw, (max-width: 1023px) 30vw, 240px';
const DEAL_SPRING = { type: 'spring' as const, stiffness: 260, damping: 26, mass: 0.9 };
const TILT_SPRING = { stiffness: 300, damping: 28 };
const INSERT_SPRING = { type: 'spring' as const, stiffness: 320, damping: 24 };
const SCROLL_SPRING = { stiffness: 120, damping: 24, mass: 0.4 };

const RARITY_TRANSLATION_KEYS: Record<string, string> = {
  hyperrare: 'lunidex_home.rarity_hyperrare',
  secretrare: 'lunidex_home.rarity_secretrare',
  specialillustrationrare: 'lunidex_home.rarity_specialillustrationrare',
  illustrationrare: 'lunidex_home.rarity_illustrationrare',
};

const DESKTOP_MEDIA_QUERY = '(min-width: 1024px) and (prefers-reduced-motion: no-preference)';

function subscribeDesktopSticky(callback: () => void) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia(DESKTOP_MEDIA_QUERY);
  mq.addEventListener('change', callback);
  return () => mq.removeEventListener('change', callback);
}

function getDesktopStickySnapshot() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function getDesktopStickyServerSnapshot() {
  return true;
}

function useIsDesktopSticky() {
  return useSyncExternalStore(
    subscribeDesktopSticky,
    getDesktopStickySnapshot,
    getDesktopStickyServerSnapshot,
  );
}

function getStageEntries() {
  const byId = new Map(HOME_CATALOG_PREVIEW_CARDS.map((card) => [card.id, card]));
  return STAGE_CARDS.map((spec) => {
    const card = byId.get(spec.id);
    if (!card) return null;
    return { ...spec, card };
  }).filter((entry): entry is (typeof STAGE_CARDS)[number] & { card: HomeCatalogPreviewCard } => Boolean(entry));
}

function getRarityLabel(
  card: HomeCatalogPreviewCard,
  t: ReturnType<typeof useTranslation>['t'],
): string {
  const rawLabel = card.rarity ?? '';
  const translationKey = RARITY_TRANSLATION_KEYS[getCanonicalTcgRarity(rawLabel)];
  return translationKey ? t(translationKey, { defaultValue: rawLabel }) : rawLabel;
}

function getSetLabel(
  card: HomeCatalogPreviewCard,
  t: ReturnType<typeof useTranslation>['t'],
): string {
  const translationKey = getHomeCatalogSetTranslationKey(card.set.id);
  return translationKey ? t(translationKey, { defaultValue: card.set.name }) : card.set.name;
}

interface MorphCardProps {
  spec: (typeof STAGE_CARDS)[number];
  card: HomeCatalogPreviewCard;
  language: SupportedLanguage;
  index: number;
  isCenter: boolean;
  isActiveFan: boolean;
  isSelectedFan: boolean;
  phase: 'fan' | 'binder';
  isOwnedInBinder: boolean;
  smoothP: MotionValue<number>;
  prefersReducedMotion: boolean;
  onFanSelect: (index: number) => void;
  onFanHoverStart: (index: number) => void;
  onFanHoverEnd: (index: number) => void;
  onFanKeyDown: (index: number, event: React.KeyboardEvent<HTMLButtonElement>) => void;
  onBinderToggle: (cardId: string) => void;
  buttonRef: (node: HTMLButtonElement | null) => void;
}

function MorphCard({
  spec,
  card,
  language,
  index,
  isCenter,
  isActiveFan,
  isSelectedFan,
  phase,
  isOwnedInBinder,
  smoothP,
  prefersReducedMotion,
  onFanSelect,
  onFanHoverStart,
  onFanHoverEnd,
  onFanKeyDown,
  onBinderToggle,
  buttonRef,
}: MorphCardProps) {
  const { t } = useTranslation();
  const cardElRef = useRef<HTMLButtonElement | null>(null);
  const foilRef = useRef<HTMLSpanElement | null>(null);
  const glareRef = useRef<HTMLSpanElement | null>(null);

  // Per-card spring 3D tilt (active in Fan phase, zero setState on pointermove)
  const rawRotateX = useMotionValue(0);
  const rawRotateY = useMotionValue(0);
  const rawFoilOpacity = useMotionValue(0);
  const rotateX = useSpring(rawRotateX, TILT_SPRING);
  const rotateY = useSpring(rawRotateY, TILT_SPRING);
  const foilOpacity = useSpring(rawFoilOpacity, { stiffness: 260, damping: 28 });

  // Continuous spatial morph: Act 1 Fan → Act 2 Binder (same DOM elements, pure GPU)
  const x = useTransform(smoothP, [0, 0.16, 0.48, 1], [spec.fanX, spec.fanX, spec.binderX, spec.binderX]);
  const y = useTransform(smoothP, [0, 0.16, 0.48, 1], [spec.fanY, spec.fanY, 0, 0]);
  const rotate = useTransform(smoothP, [0, 0.16, 0.48, 1], [spec.fanAngle, spec.fanAngle, 0, 0]);
  const scale = useTransform(smoothP, [0, 0.16, 0.48, 1], [spec.fanScale, spec.fanScale, 0.96, 0.96]);

  // Recessed binder well & monospace label fade in behind/under each card during morph
  const wellOpacity = useTransform(smoothP, [0.30, 0.48], [0, 1]);
  const labelOpacity = useTransform(smoothP, [0.32, 0.48], [0, 1]);

  // Dim missing toggleable slots (3 & 4) ONLY in Binder phase (unless inserted)
  const missingOverlayOpacity = useTransform(
    smoothP,
    [0.30, 0.48],
    spec.toggleable && !isOwnedInBinder ? [0, 0.62] : [0, 0],
  );

  // Subtle localized reflection strictly under active card during Fan phase
  const fanReflectionOpacity = useTransform(
    smoothP,
    [0, 0.16, 0.30],
    isActiveFan ? [0.24, 0.24, 0] : [0, 0, 0],
  );

  // Interactive hover lift in Fan phase
  const hoverLiftY = phase === 'fan' && isActiveFan ? -14 : 0;

  const handlePointerEnter = useCallback((event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType !== 'mouse' || phase !== 'fan') return;
    onFanHoverStart(index);
  }, [index, onFanHoverStart, phase]);

  const handlePointerMove = useCallback((event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType !== 'mouse' || phase !== 'fan' || prefersReducedMotion) return;
    const el = cardElRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const px = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
    const py = Math.min(Math.max((event.clientY - rect.top) / rect.height, 0), 1);

    rawRotateY.set((px - 0.5) * 20);
    rawRotateX.set((0.5 - py) * 18);
    rawFoilOpacity.set(0.8);

    const gx = `${(px * 100).toFixed(1)}%`;
    const gy = `${(py * 100).toFixed(1)}%`;
    if (foilRef.current) {
      foilRef.current.style.backgroundPosition = `${gx} ${gy}, center, center`;
    }
    if (glareRef.current) {
      glareRef.current.style.background = `radial-gradient(circle at ${gx} ${gy}, rgba(255,255,255,0.44) 0%, rgba(255,255,255,0.1) 26%, transparent 62%)`;
    }
  }, [phase, prefersReducedMotion, rawFoilOpacity, rawRotateX, rawRotateY]);

  const handlePointerLeave = useCallback((event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType !== 'mouse') return;
    rawRotateX.set(0);
    rawRotateY.set(0);
    rawFoilOpacity.set(0);
    onFanHoverEnd(index);
  }, [index, onFanHoverEnd, rawFoilOpacity, rawRotateX, rawRotateY]);

  const handleClick = useCallback(() => {
    if (phase === 'binder' && spec.toggleable) {
      onBinderToggle(card.id);
    } else {
      onFanSelect(index);
    }
  }, [card.id, index, onBinderToggle, onFanSelect, phase, spec.toggleable]);

  const displayName = getHomeShowcaseCardName(card, language);
  const localizedSrc = getHomeShowcaseCardImage(card, language);
  const [imageSrc, setImageSrc] = useState(localizedSrc);
  const srcSet = getHomeCatalogPreviewImageSrcSet(imageSrc);

  const ariaLabel = phase === 'binder' && spec.toggleable
    ? t('lunidex_home.band_collection_toggle_card', { name: displayName })
    : t('lunidex_home.fan_card_select', { name: displayName, set: getSetLabel(card, t) });

  return (
    <motion.div
      className="home-morph-slot"
      data-slot={index}
      data-phase={phase}
      style={{
        x,
        y,
        rotate,
        scale,
        zIndex: phase === 'fan' && isActiveFan ? 8 : spec.baseZ,
      }}
    >
      {/* Deck-deal entrance wrapper (center card immediately opacity: 1 for LCP) */}
      <motion.div
        className="home-morph-deal"
        initial={
          isCenter
            ? { y: 0, scale: 1, opacity: 1 }
            : { y: 20, scale: 0.9, opacity: 0.9 }
        }
        animate={{ y: hoverLiftY, scale: 1, opacity: 1 }}
        transition={{
          ...DEAL_SPRING,
          delay: isCenter ? 0 : Math.abs(index - CENTER_INDEX) * 0.045,
        }}
      >
        {/* Recessed hardware slot well (fades in during morph to Act 2) */}
        <motion.span
          className="home-morph-well"
          data-missing={spec.toggleable && !isOwnedInBinder ? 'true' : 'false'}
          style={{ opacity: wellOpacity }}
          aria-hidden="true"
        />

        {/* Localized reflection under active card strictly in Fan phase */}
        <motion.span
          className="home-morph-reflection"
          style={{
            background: spec.accent,
            opacity: fanReflectionOpacity,
          }}
          aria-hidden="true"
        />

        <motion.button
          ref={(node) => {
            cardElRef.current = node;
            buttonRef(node);
          }}
          type="button"
          className="home-morph-card"
          aria-pressed={phase === 'binder' && spec.toggleable ? isOwnedInBinder : isSelectedFan}
          aria-label={ariaLabel}
          data-active={isActiveFan ? 'true' : 'false'}
          style={{
            rotateX: phase === 'fan' && !prefersReducedMotion ? rotateX : 0,
            rotateY: phase === 'fan' && !prefersReducedMotion ? rotateY : 0,
            transformStyle: 'preserve-3d',
          }}
          animate={
            phase === 'binder' && spec.toggleable
              ? { scale: isOwnedInBinder ? 1 : 0.94, y: isOwnedInBinder ? 0 : 4 }
              : { scale: 1, y: 0 }
          }
          transition={INSERT_SPRING}
          whileTap={{ scale: 0.97 }}
          onClick={handleClick}
          onFocus={() => {
            if (phase === 'fan') onFanSelect(index);
          }}
          onKeyDown={(event) => {
            if (phase === 'fan') onFanKeyDown(index, event);
          }}
          onPointerEnter={handlePointerEnter}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
        >
          <span className="home-morph-media">
            <picture className="home-morph-picture">
              {srcSet ? (
                <source srcSet={srcSet} sizes={STAGE_IMAGE_SIZES} type="image/webp" />
              ) : null}
              <Image
                src={imageSrc}
                alt={displayName}
                width={384}
                height={536}
                sizes={STAGE_IMAGE_SIZES}
                priority={isCenter}
                fetchPriority={isCenter ? 'high' : undefined}
                loading="eager"
                unoptimized
                className="home-morph-image"
                draggable={false}
                onError={() => {
                  if (imageSrc !== card.image) setImageSrc(card.image);
                }}
              />
            </picture>
            {/* Dynamic holo sheen (Fan phase) */}
            <motion.span
              ref={foilRef}
              className="home-hero-fan-foil"
              style={{ opacity: phase === 'fan' ? foilOpacity : 0 }}
              aria-hidden="true"
            />
            <motion.span
              ref={glareRef}
              className="home-hero-fan-glare"
              style={{ opacity: phase === 'fan' ? foilOpacity : 0 }}
              aria-hidden="true"
            />
            {/* Missing-slot dimming overlay (Act 2 Binder phase only) */}
            <motion.span
              className="home-morph-missing-mask"
              style={{ opacity: missingOverlayOpacity }}
              aria-hidden="true"
            />
          </span>
        </motion.button>

        {/* Monospace slot label (fades in during morph to Act 2) */}
        <motion.span
          className="home-morph-slot-label tabular-nums"
          style={{ opacity: labelOpacity }}
        >
          <span className="home-morph-slot-code">
            #{card.localId} · {displayName}
          </span>
          <span
            className="home-morph-slot-state"
            data-owned={isOwnedInBinder ? 'true' : 'false'}
          >
            {isOwnedInBinder ? t('lunidex_home.preview_owned') : t('lunidex_home.preview_missing')}
          </span>
        </motion.span>
      </motion.div>
    </motion.div>
  );
}

interface HomeFanToBinderStageProps {
  language: SupportedLanguage;
  heroCopy: ReactNode;
}

export function HomeFanToBinderStage({ language, heroCopy }: HomeFanToBinderStageProps) {
  const { t } = useTranslation();
  const prefersReducedMotion = Boolean(useReducedMotion());
  const isDesktopSticky = useIsDesktopSticky();
  const entries = useMemo(() => getStageEntries(), []);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const [selectedIndex, setSelectedIndex] = useState(CENTER_INDEX);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [insertedIds, setInsertedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [failedFrIds, setFailedFrIds] = useState<ReadonlySet<string>>(() => new Set());
  const [phase, setPhase] = useState<'fan' | 'binder'>('fan');

  const markFrFailed = useCallback((cardId: string) => {
    setFailedFrIds((current) => {
      if (current.has(cardId)) return current;
      const next = new Set(current);
      next.add(cardId);
      return next;
    });
  }, []);

  const activeIndex = hoveredIndex ?? selectedIndex;
  const activeEntry = entries[activeIndex] ?? entries[CENTER_INDEX] ?? entries[0];

  const ownedCount = 3 + insertedIds.size;
  const isComplete = ownedCount === 5;
  const progressRatio = ownedCount / 5;
  const progressPercent = ownedCount * 20;

  // Desktop sticky continuous scroll progress (0 → 1 across 250vh)
  const { scrollYProgress } = useScroll({
    target: stageRef,
    offset: ['start start', 'end end'],
  });
  const smoothP = useSpring(scrollYProgress, SCROLL_SPRING);

  // Single binary phase toggle for pointer-events (zero per-frame setState)
  useMotionValueEvent(smoothP, 'change', (latest) => {
    const next = latest >= 0.30 ? 'binder' : 'fan';
    setPhase((prev) => (prev === next ? prev : next));
  });

  // Hero copy slides up and fades out during morph [0.14 → 0.28]
  const heroCopyY = useTransform(smoothP, [0, 0.14, 0.30], [0, 0, -56]);
  const heroCopyOpacity = useTransform(smoothP, [0, 0.14, 0.28], [1, 1, 0]);

  // Fan micro-caption fades out during morph [0.14 → 0.26]
  const captionOpacity = useTransform(smoothP, [0, 0.14, 0.26], [1, 1, 0]);

  // Binder header fades in above the aligned row [0.28 → 0.44]
  const binderHeaderY = useTransform(smoothP, [0.28, 0.44], [28, 0]);
  const binderHeaderOpacity = useTransform(smoothP, [0.28, 0.44], [0, 1]);

  // Binder progress bar fades in & traces proportionally [0.32 → 0.54]
  const meterOpacity = useTransform(smoothP, [0.34, 0.48], [0, 1]);
  const meterScrollScale = useTransform(smoothP, [0.32, 0.54], [0.08, 1]);

  // Subtle exit lift releasing into Act 3 Noctali [0.86 → 1.00]
  const stageExitY = useTransform(smoothP, [0.86, 1], [0, -28]);

  const toggleSlot = useCallback((cardId: string) => {
    setInsertedIds((current) => {
      const next = new Set(current);
      if (next.has(cardId)) next.delete(cardId);
      else next.add(cardId);
      return next;
    });
  }, []);

  const handleFanHoverStart = useCallback((index: number) => {
    setHoveredIndex(index);
  }, []);

  const handleFanHoverEnd = useCallback((index: number) => {
    setHoveredIndex((current) => (current === index ? null : current));
  }, []);

  const handleFanKeyDown = useCallback((index: number, event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      const next = Math.min(entries.length - 1, index + 1);
      setSelectedIndex(next);
      buttonRefs.current[next]?.focus();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      const prev = Math.max(0, index - 1);
      setSelectedIndex(prev);
      buttonRefs.current[prev]?.focus();
    }
  }, [entries.length]);

  if (!activeEntry) return null;

  // Mobile (< 1024px) & prefers-reduced-motion: clean flat vertical sequence
  if (!isDesktopSticky || prefersReducedMotion) {
    return (
      <div className="home-flat-act-wrapper">
        <section id="threshold" className="home-landing-hero home-flat-hero" aria-labelledby="home-hero-title">
          <div className="home-landing-hero-copy">{heroCopy}</div>

          <div className="home-flat-fan" role="group" aria-label={t('lunidex_home.fan_aria_label')}>
            {entries.map((entry, index) => {
              const isCenter = index === CENTER_INDEX;
              const isActive = index === activeIndex;
              const displayName = getHomeShowcaseCardName(entry.card, language);
              const imageSrc = failedFrIds.has(entry.card.id)
                ? entry.card.image
                : getHomeShowcaseCardImage(entry.card, language);
              const srcSet = getHomeCatalogPreviewImageSrcSet(imageSrc);
              return (
                <button
                  key={entry.card.id}
                  type="button"
                  className="home-flat-fan-card"
                  data-slot={index}
                  data-active={isActive ? 'true' : 'false'}
                  aria-pressed={index === selectedIndex}
                  aria-label={t('lunidex_home.fan_card_select', {
                    name: displayName,
                    set: getSetLabel(entry.card, t),
                  })}
                  onClick={() => setSelectedIndex(index)}
                >
                  <span className="home-morph-media">
                    <picture className="home-morph-picture">
                      {srcSet ? (
                        <source srcSet={srcSet} sizes={STAGE_IMAGE_SIZES} type="image/webp" />
                      ) : null}
                      <Image
                        src={imageSrc}
                        alt={displayName}
                        width={384}
                        height={536}
                        sizes={STAGE_IMAGE_SIZES}
                        priority={isCenter}
                        fetchPriority={isCenter ? 'high' : undefined}
                        loading="eager"
                        unoptimized
                        className="home-morph-image"
                        draggable={false}
                        onError={() => {
                          if (imageSrc !== entry.card.image) markFrFailed(entry.card.id);
                        }}
                      />
                    </picture>
                  </span>
                </button>
              );
            })}
          </div>

          <p className="home-hero-fan-microcaption tabular-nums" aria-live="polite">
            <span>{getHomeShowcaseCardName(activeEntry.card, language)}</span>
            <span aria-hidden="true">·</span>
            <span>{getSetLabel(activeEntry.card, t)}</span>
            <span aria-hidden="true">·</span>
            <span>#{activeEntry.card.localId}</span>
            <span aria-hidden="true">·</span>
            <span>{getRarityLabel(activeEntry.card, t)}</span>
          </p>
        </section>

        <section
          id="collection-showcase"
          className="home-flat-binder"
          aria-labelledby="home-band-collection-title"
          data-complete={isComplete ? 'true' : 'false'}
        >
          <div className="home-band-inner">
            <div className="home-binder-header">
              <div className="home-binder-header-copy">
                <h2 id="home-band-collection-title" className="home-band-title">
                  {t('lunidex_home.band_collection_title')}
                </h2>
                <p className="home-band-body">{t('lunidex_home.band_collection_body')}</p>
              </div>
              <Link href={localeHref('/tcg', language)} className="home-text-link">
                <span>{t('lunidex_home.band_collection_cta')}</span>
                <span aria-hidden="true">→</span>
              </Link>
            </div>

            <div className="home-binder-row" role="group" aria-label={t('lunidex_home.band_collection_title')}>
              {entries.map((entry) => {
                const isOwned = !entry.toggleable || insertedIds.has(entry.card.id);
                const displayName = getHomeShowcaseCardName(entry.card, language);
                const imageSrc = failedFrIds.has(entry.card.id)
                  ? entry.card.image
                  : getHomeShowcaseCardImage(entry.card, language);
                const srcSet = getHomeCatalogPreviewImageSrcSet(imageSrc);
                const content = (
                  <>
                    <span className="home-binder-slot-well">
                      <span
                        className="home-binder-card-frame"
                        style={{ opacity: isOwned ? 1 : 0.38 }}
                      >
                        <picture className="home-binder-card-picture">
                          {srcSet ? (
                            <source srcSet={srcSet} sizes={STAGE_IMAGE_SIZES} type="image/webp" />
                          ) : null}
                          <Image
                            src={imageSrc}
                            alt={displayName}
                            width={384}
                            height={536}
                            sizes={STAGE_IMAGE_SIZES}
                            loading="eager"
                            unoptimized
                            className="home-binder-card-image"
                            draggable={false}
                            onError={() => {
                              if (imageSrc !== entry.card.image) markFrFailed(entry.card.id);
                            }}
                          />
                        </picture>
                      </span>
                    </span>
                    <span className="home-binder-slot-meta tabular-nums">
                      <span className="home-binder-slot-code">
                        #{entry.card.localId} · {displayName}
                      </span>
                      <span className="home-binder-slot-state" data-owned={isOwned ? 'true' : 'false'}>
                        {isOwned ? t('lunidex_home.preview_owned') : t('lunidex_home.preview_missing')}
                      </span>
                    </span>
                  </>
                );

                return entry.toggleable ? (
                  <button
                    key={entry.card.id}
                    type="button"
                    className="home-binder-slot home-binder-slot--toggle"
                    data-owned={isOwned ? 'true' : 'false'}
                    aria-pressed={isOwned}
                    aria-label={t('lunidex_home.band_collection_toggle_card', {
                      name: displayName,
                    })}
                    onClick={() => toggleSlot(entry.card.id)}
                  >
                    {content}
                  </button>
                ) : (
                  <div key={entry.card.id} className="home-binder-slot" data-owned="true">
                    {content}
                  </div>
                );
              })}
            </div>

            <div className="home-binder-meter">
              <div className="home-binder-meter-row">
                <span className="home-binder-meter-hint">{t('lunidex_home.band_collection_preview_hint')}</span>
                <span
                  className="home-binder-meter-count tabular-nums"
                  data-complete={isComplete ? 'true' : 'false'}
                >
                  {ownedCount}/5 · {progressPercent}%
                </span>
              </div>
              <div className="home-binder-meter-track" aria-hidden="true">
                <span
                  className="home-binder-meter-fill"
                  data-complete={isComplete ? 'true' : 'false'}
                  style={{ transform: `scaleX(${progressRatio})` }}
                />
              </div>
            </div>
          </div>
        </section>
      </div>
    );
  }

  // Desktop: continuous 250vh sticky scrollytelling stage (Act 1 Fan → Act 2 Binder)
  return (
    <div
      ref={stageRef}
      id="threshold"
      className="home-stage-track"
      data-phase={phase}
    >
      <div className="home-stage-sticky">
        <motion.div className="home-stage-inner" style={{ y: stageExitY }}>
          {/* Upper text slot: Hero copy cross-fades cleanly into Binder header */}
          <div className="home-stage-header-slot">
            <motion.div
              className="home-stage-hero-copy"
              style={{
                y: heroCopyY,
                opacity: heroCopyOpacity,
                pointerEvents: phase === 'fan' ? 'auto' : 'none',
              }}
            >
              {heroCopy}
            </motion.div>

            <motion.div
              id="collection-showcase"
              className="home-stage-binder-header"
              aria-labelledby="home-band-collection-title"
              style={{
                y: binderHeaderY,
                opacity: binderHeaderOpacity,
                pointerEvents: phase === 'binder' ? 'auto' : 'none',
              }}
            >
              <div className="home-binder-header-copy">
                <h2 id="home-band-collection-title" className="home-band-title">
                  {t('lunidex_home.band_collection_title')}
                </h2>
                <p className="home-band-body">{t('lunidex_home.band_collection_body')}</p>
              </div>
              <Link href={localeHref('/tcg', language)} className="home-text-link">
                <span>{t('lunidex_home.band_collection_cta')}</span>
                <span aria-hidden="true">→</span>
              </Link>
            </motion.div>
          </div>

          {/* Center shared card deck: SAME 5 DOM nodes morph from Fan to Binder */}
          <div
            className="home-morph-deck"
            role="group"
            aria-label={
              phase === 'fan'
                ? t('lunidex_home.fan_aria_label')
                : t('lunidex_home.band_collection_title')
            }
          >
            {entries.map((entry, index) => (
              <MorphCard
                key={entry.card.id}
                spec={entry}
                card={entry.card}
                language={language}
                index={index}
                isCenter={index === CENTER_INDEX}
                isActiveFan={index === activeIndex}
                isSelectedFan={index === selectedIndex}
                phase={phase}
                isOwnedInBinder={!entry.toggleable || insertedIds.has(entry.card.id)}
                smoothP={smoothP}
                prefersReducedMotion={prefersReducedMotion}
                onFanSelect={setSelectedIndex}
                onFanHoverStart={handleFanHoverStart}
                onFanHoverEnd={handleFanHoverEnd}
                onFanKeyDown={handleFanKeyDown}
                onBinderToggle={toggleSlot}
                buttonRef={(node) => {
                  buttonRefs.current[index] = node;
                }}
              />
            ))}
          </div>

          {/* Lower slot: Fan micro-caption cross-fades cleanly into Binder progress bar */}
          <div className="home-stage-footer-slot">
            <motion.p
              className="home-hero-fan-microcaption tabular-nums"
              style={{ opacity: captionOpacity }}
              aria-live="polite"
            >
              <span>{getHomeShowcaseCardName(activeEntry.card, language)}</span>
              <span aria-hidden="true">·</span>
              <span>{getSetLabel(activeEntry.card, t)}</span>
              <span aria-hidden="true">·</span>
              <span>#{activeEntry.card.localId}</span>
              <span aria-hidden="true">·</span>
              <span>{getRarityLabel(activeEntry.card, t)}</span>
            </motion.p>

            <motion.div
              className="home-stage-binder-meter"
              style={{
                opacity: meterOpacity,
                pointerEvents: phase === 'binder' ? 'auto' : 'none',
              }}
            >
              <div className="home-binder-meter-row">
                <span className="home-binder-meter-hint">{t('lunidex_home.band_collection_preview_hint')}</span>
                <span
                  className="home-binder-meter-count tabular-nums"
                  data-complete={isComplete ? 'true' : 'false'}
                >
                  {ownedCount}/5 · {progressPercent}%
                </span>
              </div>
              <div className="home-binder-meter-track" aria-hidden="true">
                <motion.span
                  className="home-binder-meter-scroll"
                  style={{ scaleX: meterScrollScale }}
                >
                  <motion.span
                    className="home-binder-meter-fill"
                    data-complete={isComplete ? 'true' : 'false'}
                    animate={{ scaleX: progressRatio }}
                    transition={INSERT_SPRING}
                  />
                </motion.span>
              </div>
            </motion.div>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
