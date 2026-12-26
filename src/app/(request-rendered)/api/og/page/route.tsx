import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';

import { isSupportedLanguage, type SupportedLanguage } from '@/lib/languages';
import { getOgBrandMarkDataUrl } from '@/lib/og/brand-mark';
import { PUBLIC_OG_CACHE_HEADERS } from '@/lib/og/cache';
import { OgFrame, OgPill } from '@/lib/og/components';
import { loadOgFonts } from '@/lib/og/fonts';
import {
  fitOgFontSize,
  normalizeOgEnum,
  sanitizeOgText,
  truncateOgText,
} from '@/lib/og/input';
import { optimizeOgImageResponse } from '@/lib/og/optimize-png';
import { OG_SIZE, OG_THEME } from '@/lib/og/theme';
import { getServerTForLanguage } from '@/lib/server-i18n';
import { SITE_URL } from '@/lib/site';

export const runtime = 'nodejs';

const PAGE_VARIANTS = ['brand', 'guide', 'tool', 'collection'] as const;
type PageVariant = (typeof PAGE_VARIANTS)[number];

interface VariantMotifProps {
  variant: PageVariant;
  brandMarkSrc: string;
  labels: {
    pokedex: string;
    tcg: string;
    teams: string;
  };
}

function BrandMotif({
  brandMarkSrc,
  labels,
}: {
  brandMarkSrc: string;
  labels: VariantMotifProps['labels'];
}) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '340px',
        padding: '24px',
        borderRadius: '18px',
        background: OG_THEME.surfaceMuted,
        border: `1px solid ${OG_THEME.border}`,
        gap: '16px',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '28px 20px',
          borderRadius: '14px',
          background: OG_THEME.surface,
          border: `1px solid ${OG_THEME.border}`,
          gap: '14px',
        }}
      >
        {brandMarkSrc ? (
          // eslint-disable-next-line @next/next/no-img-element -- satori requires a raw img element.
          <img
            src={brandMarkSrc}
            alt=""
            width={88}
            height={88}
            style={{
              width: '88px',
              height: '88px',
              borderRadius: '22px',
              objectFit: 'cover',
            }}
          />
        ) : (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '88px',
              height: '88px',
              borderRadius: '22px',
              background: OG_THEME.primary,
              color: '#FFFFFF',
              fontFamily: 'Nunito',
              fontSize: '44px',
              fontWeight: 800,
            }}
          >
            L
          </div>
        )}
        <div
          style={{
            display: 'flex',
            fontFamily: 'Nunito',
            fontSize: '24px',
            fontWeight: 800,
            color: OG_THEME.text,
          }}
        >
          Lunidex
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          gap: '8px',
        }}
      >
        <OgPill size="sm" background={OG_THEME.primarySoft} color={OG_THEME.primaryInk}>
          {labels.pokedex}
        </OgPill>
        <OgPill size="sm" background={OG_THEME.surface} color={OG_THEME.textSecondary} borderColor={OG_THEME.border}>
          {labels.tcg}
        </OgPill>
        <OgPill size="sm" background={OG_THEME.surface} color={OG_THEME.textSecondary} borderColor={OG_THEME.border}>
          {labels.teams}
        </OgPill>
      </div>
    </div>
  );
}

function GuideMotif() {
  const rows = [
    { width: '100%', accent: true, barWidth: '48px' },
    { width: '88%', accent: false, barWidth: '34px' },
    { width: '76%', accent: false, barWidth: '28px' },
  ];

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '340px',
        padding: '24px',
        borderRadius: '18px',
        background: OG_THEME.surfaceMuted,
        border: `1px solid ${OG_THEME.border}`,
        gap: '14px',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          padding: '24px',
          borderRadius: '14px',
          background: OG_THEME.surface,
          border: `1px solid ${OG_THEME.border}`,
          gap: '18px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <div
            style={{
              display: 'flex',
              width: '12px',
              height: '44px',
              borderRadius: '6px',
              background: OG_THEME.primary,
            }}
          />
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              flex: 1,
              gap: '8px',
            }}
          >
            <div
              style={{
                display: 'flex',
                width: '72%',
                height: '12px',
                borderRadius: '6px',
                background: OG_THEME.text,
              }}
            />
            <div
              style={{
                display: 'flex',
                width: '48%',
                height: '8px',
                borderRadius: '4px',
                background: OG_THEME.borderStrong,
              }}
            />
          </div>
        </div>

        <div style={{ display: 'flex', width: '100%', height: '1px', background: OG_THEME.border }} />

        {rows.map((row, index) => (
          <div
            key={index}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            <div
              style={{
                display: 'flex',
                width: row.barWidth,
                height: '6px',
                borderRadius: '3px',
                background: row.accent ? OG_THEME.primary : OG_THEME.borderStrong,
              }}
            />
            <div
              style={{
                display: 'flex',
                width: row.width,
                height: '10px',
                borderRadius: '5px',
                background: row.accent ? OG_THEME.primarySoft : OG_THEME.surfaceMuted,
                border: `1px solid ${row.accent ? OG_THEME.primary : OG_THEME.border}`,
              }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function ToolMotif() {
  const tiles = [
    { active: true, width: '64%' },
    { active: false, width: '54%' },
    { active: false, width: '72%' },
    { active: false, width: '48%' },
  ];

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '340px',
        padding: '24px',
        borderRadius: '18px',
        background: OG_THEME.surfaceMuted,
        border: `1px solid ${OG_THEME.border}`,
        gap: '12px',
      }}
    >
      <div style={{ display: 'flex', gap: '12px' }}>
        {tiles.slice(0, 2).map((tile, index) => (
          <div
            key={index}
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              flex: 1,
              height: '126px',
              padding: '18px',
              borderRadius: '14px',
              background: tile.active ? OG_THEME.primarySoft : OG_THEME.surface,
              border: `1px solid ${tile.active ? OG_THEME.primary : OG_THEME.border}`,
            }}
          >
            <div
              style={{
                display: 'flex',
                width: '28px',
                height: '28px',
                borderRadius: '8px',
                background: tile.active ? OG_THEME.primary : OG_THEME.surfaceMuted,
                border: `1px solid ${tile.active ? OG_THEME.primary : OG_THEME.border}`,
              }}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div
                style={{
                  display: 'flex',
                  width: tile.width,
                  height: '9px',
                  borderRadius: '5px',
                  background: tile.active ? OG_THEME.primaryInk : OG_THEME.borderStrong,
                }}
              />
              <div
                style={{
                  display: 'flex',
                  width: '40%',
                  height: '7px',
                  borderRadius: '4px',
                  background: tile.active ? OG_THEME.primary : OG_THEME.border,
                }}
              />
            </div>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: '12px' }}>
        {tiles.slice(2, 4).map((tile, index) => (
          <div
            key={index}
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              flex: 1,
              height: '126px',
              padding: '18px',
              borderRadius: '14px',
              background: OG_THEME.surface,
              border: `1px solid ${OG_THEME.border}`,
            }}
          >
            <div
              style={{
                display: 'flex',
                width: '28px',
                height: '28px',
                borderRadius: '8px',
                background: OG_THEME.surfaceMuted,
                border: `1px solid ${OG_THEME.border}`,
              }}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div
                style={{
                  display: 'flex',
                  width: tile.width,
                  height: '9px',
                  borderRadius: '5px',
                  background: OG_THEME.borderStrong,
                }}
              />
              <div
                style={{
                  display: 'flex',
                  width: '44%',
                  height: '7px',
                  borderRadius: '4px',
                  background: OG_THEME.border,
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function CollectionMotif() {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '340px',
        padding: '22px',
        borderRadius: '18px',
        background: OG_THEME.surfaceMuted,
        border: `1px solid ${OG_THEME.border}`,
        gap: '14px',
      }}
    >
      <div style={{ display: 'flex', gap: '10px' }}>
        {[0, 1, 2].map((slot) => {
          const isHighlighted = slot === 1;
          return (
            <div
              key={slot}
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                height: '132px',
                padding: '10px',
                borderRadius: '12px',
                background: isHighlighted ? OG_THEME.primarySoft : OG_THEME.surface,
                border: `1px solid ${isHighlighted ? OG_THEME.primary : OG_THEME.border}`,
                gap: '8px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flex: 1,
                  borderRadius: '8px',
                  background: isHighlighted ? OG_THEME.primary : OG_THEME.surfaceMuted,
                  opacity: isHighlighted ? 0.2 : 1,
                }}
              />
              <div
                style={{
                  display: 'flex',
                  width: '72%',
                  height: '6px',
                  borderRadius: '3px',
                  background: isHighlighted ? OG_THEME.primaryInk : OG_THEME.borderStrong,
                }}
              />
            </div>
          );
        })}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 14px',
          borderRadius: '12px',
          background: OG_THEME.surface,
          border: `1px solid ${OG_THEME.border}`,
        }}
      >
        <div style={{ display: 'flex', width: '48%', height: '8px', borderRadius: '4px', background: OG_THEME.borderStrong }} />
        <div style={{ display: 'flex', width: '56px', height: '8px', borderRadius: '4px', background: OG_THEME.primary }} />
      </div>
    </div>
  );
}

function VariantMotif({ variant, brandMarkSrc, labels }: VariantMotifProps) {
  switch (variant) {
    case 'guide':
      return <GuideMotif />;
    case 'tool':
      return <ToolMotif />;
    case 'collection':
      return <CollectionMotif />;
    case 'brand':
    default:
      return <BrandMotif brandMarkSrc={brandMarkSrc} labels={labels} />;
  }
}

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
  const badge = truncateOgText(sanitizeOgText(search.get('badge'), '', 60), 40);

  const motifLabels = {
    pokedex: t('nav.pokedex', { defaultValue: 'Pokédex' }),
    tcg: t('nav.tcg', { defaultValue: 'TCG' }),
    teams: t('nav.teams', { defaultValue: 'Teams' }),
  };

  const host = new URL(SITE_URL).host;
  const subsetText = [
    'Lunidex',
    title,
    subtitle,
    badge,
    motifLabels.pokedex,
    motifLabels.tcg,
    motifLabels.teams,
    host,
  ].join(' ');

  const [fonts, brandMarkSrc] = await Promise.all([
    loadOgFonts(lang, subsetText),
    getOgBrandMarkDataUrl(),
  ]);

  const titleSize = fitOgFontSize(
    title,
    [
      { maxLen: 28, size: 56 },
      { maxLen: 56, size: 48 },
    ],
    40,
  );

  const image = new ImageResponse(
    (
      <OgFrame
        brandMarkSrc={brandMarkSrc}
        badge={badge || undefined}
        host={host}
      >
        <div
          style={{
            display: 'flex',
            flex: 1,
            alignItems: 'center',
            gap: '48px',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              flex: 1,
              justifyContent: 'center',
              gap: '20px',
            }}
          >
            {badge ? (
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '18px',
                  fontWeight: 700,
                  color: OG_THEME.primary,
                }}
              >
                {badge}
              </div>
            ) : null}

            <div
              style={{
                display: 'flex',
                fontFamily: 'Nunito',
                fontSize: `${titleSize}px`,
                fontWeight: 800,
                lineHeight: 1.08,
                letterSpacing: '-0.02em',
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
                  fontSize: '23px',
                  fontWeight: 700,
                  lineHeight: 1.38,
                  color: OG_THEME.textSecondary,
                }}
              >
                {subtitle}
              </div>
            ) : null}
          </div>

          <VariantMotif
            variant={variant}
            brandMarkSrc={brandMarkSrc}
            labels={motifLabels}
          />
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
