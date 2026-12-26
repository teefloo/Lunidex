import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';

import { isSupportedLanguage, type SupportedLanguage } from '@/lib/languages';
import { getOgBrandMarkDataUrl } from '@/lib/og/brand-mark';
import { PUBLIC_OG_CACHE_HEADERS } from '@/lib/og/cache';
import {
  OgCardFan,
  OgCosmicEmblem,
  OgFrame,
  OgPill,
} from '@/lib/og/components';
import { loadOgFonts } from '@/lib/og/fonts';
import {
  computeVisualLength,
  fitOgFontSize,
  normalizeOgEnum,
  sanitizeOgText,
  truncateOgText,
} from '@/lib/og/input';
import { optimizeOgImageResponse } from '@/lib/og/optimize-png';
import { loadOgShowcaseCards } from '@/lib/og/showcase-cards';
import { OG_SIZE, OG_THEME } from '@/lib/og/theme';
import { getServerTForLanguage } from '@/lib/server-i18n';
import { SITE_URL } from '@/lib/site';

export const runtime = 'nodejs';

const PAGE_VARIANTS = ['brand', 'guide', 'tool', 'collection'] as const;
const CJK_LOCALES = new Set<SupportedLanguage>(['ja', 'ko', 'zh']);

export async function GET(request: NextRequest): Promise<Response> {
  const search = request.nextUrl.searchParams;
  const variant = normalizeOgEnum(search.get('variant'), PAGE_VARIANTS, 'brand');
  const langParam = search.get('lang') ?? 'en';
  const lang: SupportedLanguage = isSupportedLanguage(langParam) ? langParam : 'en';
  const t = getServerTForLanguage(lang);

  const defaultTitle = t('seo.default_title', {
    defaultValue: 'Lunidex — Pokédex, TCG & Team Builder',
  });
  const defaultSubtitle = t('seo.default_description', {
    defaultValue: 'Explore Pokémon data, TCG card checklists, sealed market prices, and team synergy.',
  });

  const title = truncateOgText(sanitizeOgText(search.get('title'), defaultTitle, 140), 110);
  const subtitle = truncateOgText(sanitizeOgText(search.get('subtitle'), defaultSubtitle, 200), 150);
  const rawBadge = truncateOgText(sanitizeOgText(search.get('badge'), '', 60), 40);
  const badge = rawBadge && rawBadge.trim().toLowerCase() !== title.trim().toLowerCase()
    ? rawBadge
    : undefined;

  const isBrand = variant === 'brand';
  const isShowcase = variant === 'brand' || variant === 'collection';
  const isCjk = CJK_LOCALES.has(lang);

  const pillarLabels = {
    pokedex: t('og.pillar_pokedex', { defaultValue: 'Pokédex' }),
    tcg: t('og.pillar_tcg', { defaultValue: 'TCG' }),
    teams: t('og.pillar_teams', { defaultValue: 'Teams' }),
  };

  const host = new URL(SITE_URL).host;
  const subsetText = [
    'Lunidex',
    title,
    subtitle,
    badge ?? '',
    isBrand ? pillarLabels.pokedex : '',
    isBrand ? pillarLabels.tcg : '',
    isBrand ? pillarLabels.teams : '',
    host,
  ].join(' ');

  const [fonts, brandMarkSrc, showcaseCards] = await Promise.all([
    loadOgFonts(lang, subsetText),
    getOgBrandMarkDataUrl(),
    isShowcase ? loadOgShowcaseCards() : Promise.resolve(null),
  ]);

  const baseTitleSize = fitOgFontSize(
    title,
    [
      { maxLen: 14, size: 60 },
      { maxLen: 24, size: 52 },
      { maxLen: 36, size: 44 },
      { maxLen: 52, size: 38 },
    ],
    34,
  );
  const visualLength = computeVisualLength(title);
  const titleSize = isCjk && visualLength > 18
    ? Math.max(30, baseTitleSize - 4)
    : baseTitleSize;

  const accentColor = variant === 'tool'
    ? '#818CF8'
    : variant === 'guide'
      ? '#A78BFA'
      : OG_THEME.primarySolid;

  const image = new ImageResponse(
    (
      <OgFrame
        brandMarkSrc={brandMarkSrc}
        badge={badge}
        accentColor={accentColor}
        host={host}
      >
        <div
          style={{
            display: 'flex',
            flex: 1,
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          {/* Left editorial column */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              flex: 1,
              justifyContent: 'center',
              paddingRight: isShowcase ? '28px' : '32px',
              gap: '20px',
            }}
          >
            <div
              style={{
                display: 'flex',
                fontFamily: 'Nunito',
                fontSize: `${titleSize}px`,
                fontWeight: 800,
                lineHeight: 1.12,
                letterSpacing: isCjk ? '0em' : '-0.02em',
                wordBreak: isCjk ? 'keep-all' : 'normal',
                color: OG_THEME.text,
              }}
            >
              {title}
            </div>

            {subtitle ? (
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '21px',
                  fontWeight: 600,
                  lineHeight: 1.45,
                  color: OG_THEME.textSecondary,
                }}
              >
                {subtitle}
              </div>
            ) : null}

            {isBrand ? (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '10px',
                  marginTop: '6px',
                }}
              >
                <OgPill
                  size="sm"
                  background={OG_THEME.primarySoft}
                  color={OG_THEME.primaryBright}
                  borderColor={OG_THEME.primaryBorder}
                >
                  {pillarLabels.pokedex}
                </OgPill>
                <OgPill
                  size="sm"
                  background={OG_THEME.surface}
                  color={OG_THEME.textSecondary}
                  borderColor={OG_THEME.borderStrong}
                >
                  {pillarLabels.tcg}
                </OgPill>
                <OgPill
                  size="sm"
                  background={OG_THEME.surface}
                  color={OG_THEME.textSecondary}
                  borderColor={OG_THEME.borderStrong}
                >
                  {pillarLabels.teams}
                </OgPill>
              </div>
            ) : null}
          </div>

          {/* Right visual column */}
          {isShowcase && showcaseCards ? (
            <div
              style={{
                display: 'flex',
                width: '440px',
                flexShrink: 0,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <OgCardFan cards={showcaseCards} accentColor={accentColor} />
            </div>
          ) : (
            <div
              style={{
                display: 'flex',
                width: '320px',
                flexShrink: 0,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <OgCosmicEmblem
                kind={variant === 'tool' ? 'tool' : 'guide'}
                accentColor={accentColor}
              />
            </div>
          )}
        </div>
      </OgFrame>
    ),
    {
      width: OG_SIZE.width,
      height: OG_SIZE.height,
      fonts,
      headers: PUBLIC_OG_CACHE_HEADERS,
    },
  );

  return optimizeOgImageResponse(image);
}
