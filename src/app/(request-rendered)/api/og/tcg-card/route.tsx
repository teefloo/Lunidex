import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';

import { getTCGCardCached } from '@/lib/api/server-cache';
import { isSupportedLanguage, type SupportedLanguage } from '@/lib/languages';
import { loadTrustedOgImageDataUrl } from '@/lib/og/assets';
import { getOgBrandMarkDataUrl } from '@/lib/og/brand-mark';
import { PUBLIC_OG_CACHE_HEADERS } from '@/lib/og/cache';
import { OgArtworkFallback, OgFrame, OgPill } from '@/lib/og/components';
import { loadOgFonts } from '@/lib/og/fonts';
import {
  fitOgFontSize,
  normalizeOgTcgCardId,
  sanitizeOgText,
  truncateOgText,
} from '@/lib/og/input';
import { optimizeOgImageResponse } from '@/lib/og/optimize-png';
import { hexToRgba, OG_SIZE, OG_THEME } from '@/lib/og/theme';
import { getServerTForLanguage } from '@/lib/server-i18n';
import { SITE_URL } from '@/lib/site';
import { getTCGCardPngImage } from '@/lib/tcg-images';
import {
  normalizeTCGCardLanguage,
  suggestTCGCardLanguage,
} from '@/lib/tcg-language';

export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<Response> {
  const search = request.nextUrl.searchParams;
  const id = normalizeOgTcgCardId(search.get('id'));
  const langParam = search.get('lang') ?? 'en';
  const lang: SupportedLanguage = isSupportedLanguage(langParam) ? langParam : 'en';
  const tcgLang = normalizeTCGCardLanguage(
    search.get('tcgLang'),
    suggestTCGCardLanguage(lang),
  ) ?? 'en';
  const t = getServerTForLanguage(lang);

  const card = id ? await getTCGCardCached(id, tcgLang).catch(() => null) : null;

  const badge = t('nav.tcg', { defaultValue: 'TCG' });
  const fallbackTitle = t('tcg.card_fallback_title', { defaultValue: 'Pokémon TCG Card' });
  const fallbackSubtitle = t('tcg.card_fallback_subtitle', {
    defaultValue: 'Inspect card artwork, rarity, set details, and market pricing on Lunidex.',
  });

  const name = truncateOgText(sanitizeOgText(card?.name ?? null, fallbackTitle, 96), 56);
  const rarity = sanitizeOgText(card?.rarity ?? null, '', 48);
  const setName = sanitizeOgText(card?.set?.name ?? null, '', 80);
  const localId = sanitizeOgText(card?.localId ?? null, '', 24);
  const setTotal = card?.set?.cardCount?.official ?? card?.set?.cardCount?.total ?? 0;
  const collectorNumber = localId
    ? (setTotal > 0 ? `#${localId}/${setTotal}` : `#${localId}`)
    : '';
  const hpLabel = typeof card?.hp === 'number' && card.hp > 0 ? `${card.hp} HP` : '';
  const category = sanitizeOgText(card?.category ?? null, '', 32);

  const imageSource = card ? (getTCGCardPngImage(card) ?? '') : '';
  const host = new URL(SITE_URL).host;

  const subsetText = [
    'Lunidex',
    badge,
    name,
    rarity,
    setName,
    collectorNumber,
    hpLabel,
    category,
    card ? '' : fallbackSubtitle,
    host,
  ].join(' ');

  const [fonts, brandMarkSrc, imageUrl] = await Promise.all([
    loadOgFonts(lang, subsetText),
    getOgBrandMarkDataUrl(),
    loadTrustedOgImageDataUrl(imageSource),
  ]);

  const titleSize = fitOgFontSize(
    name,
    [
      { maxLen: 16, size: 58 },
      { maxLen: 30, size: 48 },
      { maxLen: 44, size: 40 },
    ],
    40,
  );

  const metadataItems = [collectorNumber, hpLabel, category].filter(Boolean);

  const image = new ImageResponse(
    (
      <OgFrame
        brandMarkSrc={brandMarkSrc}
        badge={badge}
        accentColor={OG_THEME.primarySolid}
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
          {/* Left card details */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              flex: 1,
              justifyContent: 'center',
              paddingRight: '36px',
              gap: '18px',
            }}
          >
            {setName ? (
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '22px',
                  fontWeight: 700,
                  color: OG_THEME.primary,
                }}
              >
                {setName}
              </div>
            ) : null}

            <div
              style={{
                display: 'flex',
                fontFamily: 'Nunito',
                fontSize: `${titleSize}px`,
                fontWeight: 800,
                lineHeight: 1.06,
                letterSpacing: '-0.02em',
                color: OG_THEME.text,
              }}
            >
              {name}
            </div>

            {!card ? (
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
                {truncateOgText(fallbackSubtitle, 140)}
              </div>
            ) : null}

            {rarity ? (
              <div style={{ display: 'flex', gap: '10px', marginTop: '2px' }}>
                <OgPill
                  background={OG_THEME.primarySoft}
                  color={OG_THEME.primaryBright}
                  borderColor={OG_THEME.primaryBorder}
                >
                  {rarity}
                </OgPill>
              </div>
            ) : null}

            {metadataItems.length > 0 ? (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '10px',
                  marginTop: '6px',
                  paddingTop: '18px',
                  borderTop: `1px solid ${OG_THEME.border}`,
                }}
              >
                {metadataItems.map((item) => (
                  <OgPill
                    key={item}
                    size="sm"
                    background={OG_THEME.surface}
                    color={OG_THEME.textSecondary}
                    borderColor={OG_THEME.border}
                  >
                    {item}
                  </OgPill>
                ))}
              </div>
            ) : null}
          </div>

          {/* Right prominent floating TCG card */}
          <div
            style={{
              display: 'flex',
              position: 'relative',
              width: '360px',
              height: '440px',
              flexShrink: 0,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <div
              style={{
                position: 'absolute',
                top: '10px',
                left: '0px',
                width: '360px',
                height: '420px',
                display: 'flex',
                borderRadius: '999px',
                backgroundImage: `radial-gradient(circle at 50% 50%, ${hexToRgba(OG_THEME.primarySolid, 0.36)} 0%, ${hexToRgba(OG_THEME.primaryBright, 0.14)} 44%, transparent 72%)`,
              }}
            />
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- satori requires a raw img element.
              <img
                src={imageUrl}
                alt={name}
                width={300}
                height={418}
                style={{
                  position: 'relative',
                  width: '300px',
                  height: '418px',
                  objectFit: 'contain',
                  borderRadius: '14px',
                  boxShadow: '0 24px 60px rgba(0, 0, 0, 0.65)',
                }}
              />
            ) : (
              <OgArtworkFallback
                brandMarkSrc={brandMarkSrc}
                width={296}
                height={412}
                label={card ? undefined : badge}
              />
            )}
          </div>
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
