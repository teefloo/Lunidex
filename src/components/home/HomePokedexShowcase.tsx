'use client';

import { useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  motion,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
  type MotionValue,
} from 'framer-motion';
import { useTranslation } from '@/lib/i18n';
import type { SupportedLanguage } from '@/lib/languages';
import { localeHref } from '@/lib/seo';

const UMBREON_NORMAL_ART =
  'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/197.png';
const UMBREON_SHINY_ART =
  'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/shiny/197.png';

// Verified PokéAPI base stats for Umbreon (#197)
const UMBREON_STATS = [
  { key: 'hp', value: 95 },
  { key: 'attack', value: 65 },
  { key: 'defense', value: 110 },
  { key: 'sp_attack', value: 60 },
  { key: 'sp_defense', value: 130 },
  { key: 'speed', value: 65 },
] as const;

const STAT_MAX = 150;
const SCROLL_SPRING = { stiffness: 120, damping: 24, mass: 0.4 };

interface SpecimenStatRowProps {
  statKey: (typeof UMBREON_STATS)[number]['key'];
  value: number;
  index: number;
  isShiny: boolean;
  smoothP: MotionValue<number>;
  prefersReducedMotion: boolean;
}

function SpecimenStatRow({
  statKey,
  value,
  index,
  isShiny,
  smoothP,
  prefersReducedMotion,
}: SpecimenStatRowProps) {
  const { t } = useTranslation();
  const targetRatio = value / STAT_MAX;

  // Cascade across sticky Act 3 scroll [0.12 → 0.46], hold sharp plateau [0.46 → 0.86]
  const scaleX = useTransform(
    smoothP,
    [0.12 + index * 0.03, 0.31 + index * 0.03],
    prefersReducedMotion ? [targetRatio, targetRatio] : [0.02, targetRatio],
  );

  return (
    <div className="home-specimen-stat-row">
      <dt>{t(`stats.${statKey}`)}</dt>
      <dd className="tabular-nums">{value}</dd>
      <span className="home-specimen-stat-track" aria-hidden="true">
        <motion.span
          className="home-specimen-stat-fill"
          data-shiny={isShiny ? 'true' : 'false'}
          style={{ scaleX }}
        />
      </span>
    </div>
  );
}

interface HomePokedexShowcaseProps {
  language: SupportedLanguage;
}

export function HomePokedexShowcase({ language }: HomePokedexShowcaseProps) {
  const { t } = useTranslation();
  const prefersReducedMotion = Boolean(useReducedMotion());
  const sectionRef = useRef<HTMLElement | null>(null);
  const [isShiny, setIsShiny] = useState(false);

  // Desktop sticky scroll track: 180vh → offset ['start start', 'end end']
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start start', 'end end'],
  });
  const smoothP = useSpring(scrollYProgress, SCROLL_SPRING);

  // 0.00→0.28 entry · 0.46→0.86 sharp plateau · 0.86→1.00 gentle exit lift
  const artY = useTransform(
    smoothP,
    [0, 0.28, 0.86, 1],
    prefersReducedMotion ? [0, 0, 0, 0] : [44, 0, 0, -24],
  );
  const artScale = useTransform(
    smoothP,
    [0, 0.28, 0.86, 1],
    prefersReducedMotion ? [1, 1, 1, 1] : [0.88, 1.02, 1.02, 0.98],
  );
  const artRotate = useTransform(
    smoothP,
    [0, 0.28, 0.86, 1],
    prefersReducedMotion ? [0, 0, 0, 0] : [-3, 0, 0, 1.5],
  );

  const sheetY = useTransform(
    smoothP,
    [0, 0.28, 0.86, 1],
    prefersReducedMotion ? [0, 0, 0, 0] : [32, 0, 0, -24],
  );

  return (
    <section
      ref={sectionRef}
      id="pokedex-showcase"
      className="home-specimen-track"
      aria-labelledby="home-band-pokedex-title"
      data-shiny={isShiny ? 'true' : 'false'}
    >
      <div className="home-specimen-sticky">
        <div className="home-band-inner home-specimen-grid">
          {/* Left: raw cut-out Umbreon #0197 artwork with subtle directional studio rim light */}
          <motion.div
            className="home-specimen-artwork"
            style={{ y: artY, scale: artScale, rotate: artRotate }}
          >
            <div className="home-specimen-artwork-stage">
              <span
                className="home-specimen-rim"
                data-shiny={isShiny ? 'true' : 'false'}
                aria-hidden="true"
              />
              <motion.div
                className="home-specimen-img-layer"
                animate={{ opacity: isShiny ? 0 : 1, scale: isShiny ? 0.96 : 1 }}
                transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
              >
                <Image
                  src={UMBREON_NORMAL_ART}
                  alt={t('lunidex_home.specimen_alt')}
                  width={360}
                  height={360}
                  sizes="(max-width: 639px) 240px, (max-width: 1023px) 300px, 360px"
                  className="home-specimen-img"
                  unoptimized
                  draggable={false}
                />
              </motion.div>
              <motion.div
                className="home-specimen-img-layer"
                animate={{ opacity: isShiny ? 1 : 0, scale: isShiny ? 1 : 0.96 }}
                transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
                aria-hidden="true"
              >
                <Image
                  src={UMBREON_SHINY_ART}
                  alt=""
                  width={360}
                  height={360}
                  sizes="(max-width: 639px) 240px, (max-width: 1023px) 300px, 360px"
                  className="home-specimen-img"
                  unoptimized
                  draggable={false}
                />
              </motion.div>
            </div>
          </motion.div>

          {/* Right: Swiss monospace hardware spec sheet */}
          <motion.div
            className="home-specimen-sheet"
            style={{ y: sheetY }}
          >
            <h2 id="home-band-pokedex-title" className="home-band-title">
              {t('lunidex_home.band_pokedex_title')}
            </h2>
            <p className="home-band-body">{t('lunidex_home.band_pokedex_body')}</p>

            <div className="home-specimen-meta-bar">
              <div className="home-specimen-identity tabular-nums">
                <span className="home-specimen-no">{t('lunidex_home.specimen_number')}</span>
                <span className="home-specimen-name-label">{t('lunidex_home.specimen_name')}</span>
                <span className="home-type-chip home-type-dark">{t('types.dark')}</span>
              </div>

              <div
                className="home-specimen-segmented"
                role="group"
                aria-label={t('lunidex_home.band_pokedex_shiny_toggle')}
              >
                <button
                  type="button"
                  className="home-specimen-segmented-btn"
                  aria-pressed={!isShiny}
                  data-active={!isShiny ? 'true' : 'false'}
                  onClick={() => setIsShiny(false)}
                >
                  {!isShiny ? (
                    <motion.span
                      layoutId="home-specimen-mode-indicator"
                      className="home-specimen-mode-indicator"
                      data-shiny="false"
                      transition={prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 32 }}
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className="home-specimen-segmented-label">
                    {t('lunidex_home.band_pokedex_normal_label')}
                  </span>
                </button>
                <button
                  type="button"
                  className="home-specimen-segmented-btn"
                  aria-pressed={isShiny}
                  data-active={isShiny ? 'true' : 'false'}
                  data-shiny-btn="true"
                  onClick={() => setIsShiny(true)}
                >
                  {isShiny ? (
                    <motion.span
                      layoutId="home-specimen-mode-indicator"
                      className="home-specimen-mode-indicator"
                      data-shiny="true"
                      transition={prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 32 }}
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className="home-specimen-segmented-label">
                    {t('lunidex_home.band_pokedex_shiny_label')}
                  </span>
                </button>
              </div>
            </div>

            <dl className="home-specimen-stats">
              {UMBREON_STATS.map((stat, index) => (
                <SpecimenStatRow
                  key={stat.key}
                  statKey={stat.key}
                  value={stat.value}
                  index={index}
                  isShiny={isShiny}
                  smoothP={smoothP}
                  prefersReducedMotion={prefersReducedMotion}
                />
              ))}
            </dl>

            <div className="home-specimen-links">
              <Link href={localeHref('/pokedex', language)} className="home-text-link">
                <span>{t('nav.pokedex')}</span>
                <span aria-hidden="true">→</span>
              </Link>
              <Link href={localeHref('/team', language)} className="home-text-link">
                <span>{t('nav.team')}</span>
                <span aria-hidden="true">→</span>
              </Link>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
