import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';

import { getPostgresClient } from '@/lib/database/postgres';
import { isSupportedLanguage, type SupportedLanguage } from '@/lib/languages';
import { loadFirstTrustedOgImageDataUrl } from '@/lib/og/assets';
import { getOgBrandMarkDataUrl } from '@/lib/og/brand-mark';
import { PUBLIC_OG_CACHE_HEADERS } from '@/lib/og/cache';
import {
  OgArtworkFallback,
  OgCardFan,
  OgFrame,
  OgPill,
} from '@/lib/og/components';
import { loadOgFonts } from '@/lib/og/fonts';
import { fitOgFontSize, sanitizeOgText, truncateOgText } from '@/lib/og/input';
import { optimizeOgImageResponse } from '@/lib/og/optimize-png';
import { loadOgShowcaseCards } from '@/lib/og/showcase-cards';
import { OG_SIZE, OG_THEME } from '@/lib/og/theme';
import { getServerTForLanguage } from '@/lib/server-i18n';
import { SITE_URL } from '@/lib/site';
import { getPublicSealedProductCached } from '@/lib/tcg-sealed-public-cache';
import {
  publicExpansionName,
  summarizePublicPrice,
} from '@/lib/tcg-sealed-public-market';
import { getSealedImageUrl } from '@/lib/tcg-sealed-server';

export const runtime = 'nodejs';

function parseSealedProductId(value: string | null): number | null {
  if (!value || !/^[1-9]\d{0,9}$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null;
}

function formatEur(cents: number, lang: SupportedLanguage): string {
  return new Intl.NumberFormat(lang, {
    style: 'currency',
    currency: 'EUR',
  }).format(cents / 100);
}

function formatVariation(percent: number): string {
  const sign = percent > 0 ? '+' : '';
  return `${sign}${percent.toFixed(1)}%`;
}

export async function GET(request: NextRequest): Promise<Response> {
  const search = request.nextUrl.searchParams;
  const id = parseSealedProductId(search.get('id'));
  const langParam = search.get('lang') ?? 'en';
  const lang: SupportedLanguage = isSupportedLanguage(langParam) ? langParam : 'en';
  const t = getServerTForLanguage(lang);
  const host = new URL(SITE_URL).host;

  const sql = id !== null ? getPostgresClient() : null;
  const detail = sql && id !== null
    ? await getPublicSealedProductCached(sql, id).catch(() => null)
    : null;

  const fallbackTitle = t('tcg.sealed.public_market.title', { defaultValue: 'Sealed Market' });
  const fallbackSubtitle = t('tcg.sealed.public_market.subtitle', {
    defaultValue: 'Track European market trends and historical prices for Pokémon TCG sealed products.',
  });

  if (!detail) {
    const subsetText = ['Lunidex', fallbackTitle, fallbackSubtitle, host].join(' ');
    const [fonts, brandMarkSrc, showcaseCards] = await Promise.all([
      loadOgFonts(lang, subsetText),
      getOgBrandMarkDataUrl(),
      loadOgShowcaseCards(),
    ]);

    const fallbackTitleSize = fitOgFontSize(
      fallbackTitle,
      [
        { maxLen: 16, size: 58 },
        { maxLen: 28, size: 48 },
        { maxLen: 40, size: 42 },
      ],
      38,
    );

    const fallbackImage = new ImageResponse(
      (
        <OgFrame
          brandMarkSrc={brandMarkSrc}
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
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                justifyContent: 'center',
                paddingRight: '28px',
                gap: '20px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: `${fallbackTitleSize}px`,
                  fontWeight: 800,
                  lineHeight: 1.1,
                  letterSpacing: '-0.02em',
                  color: OG_THEME.text,
                }}
              >
                {fallbackTitle}
              </div>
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
            </div>

            <div
              style={{
                display: 'flex',
                width: '440px',
                flexShrink: 0,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <OgCardFan cards={showcaseCards} accentColor={OG_THEME.primarySolid} />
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

    return optimizeOgImageResponse(fallbackImage);
  }

  const { product, prices } = detail;
  const priceSummary = summarizePublicPrice(prices, new Date().toISOString().slice(0, 10));
  const productName = truncateOgText(
    sanitizeOgText(product.name, fallbackTitle, 120),
    84,
  );
  const categoryName = sanitizeOgText(product.categoryName, '', 48);
  const expansion = sanitizeOgText(
    publicExpansionName(product.expansionId, lang, ''),
    '',
    64,
  );
  const eyebrow = [categoryName, expansion].filter(Boolean).join(' · ');

  const trendLabel = t('tcg.sealed.public_market.latest_trend', { defaultValue: 'Latest trend' });
  const currentPriceText = priceSummary.currentCents !== null
    ? formatEur(priceSummary.currentCents, lang)
    : '';
  const daySuffix = lang === 'fr'
    ? 'j'
    : lang === 'de'
      ? 'T'
      : lang === 'ja'
        ? '日'
        : lang === 'ko'
          ? '일'
          : lang === 'zh'
            ? '天'
            : 'd';
  const sevenDayText = priceSummary.sevenDayPercent !== null
    ? `7${daySuffix} ${formatVariation(priceSummary.sevenDayPercent)}`
    : '';
  const thirtyDayText = priceSummary.thirtyDayPercent !== null
    ? `30${daySuffix} ${formatVariation(priceSummary.thirtyDayPercent)}`
    : '';

  const primaryDelta = priceSummary.thirtyDayPercent ?? priceSummary.sevenDayPercent;
  const accentColor = primaryDelta !== null && primaryDelta > 0
    ? OG_THEME.positive
    : primaryDelta !== null && primaryDelta < 0
      ? OG_THEME.negative
      : OG_THEME.primarySolid;

  const imageCandidates = sql && id !== null && product.imageAvailable
    ? await getSealedImageUrl(sql, id).catch(() => [])
    : [];

  const subsetText = [
    'Lunidex',
    fallbackTitle,
    productName,
    eyebrow,
    trendLabel,
    currentPriceText,
    sevenDayText,
    thirtyDayText,
    host,
  ].join(' ');

  const [fonts, brandMarkSrc, productImageSrc] = await Promise.all([
    loadOgFonts(lang, subsetText),
    getOgBrandMarkDataUrl(),
    loadFirstTrustedOgImageDataUrl(imageCandidates),
  ]);

  const titleSize = fitOgFontSize(
    productName,
    [
      { maxLen: 24, size: 50 },
      { maxLen: 46, size: 42 },
    ],
    36,
  );

  const image = new ImageResponse(
    (
      <OgFrame
        brandMarkSrc={brandMarkSrc}
        badge={fallbackTitle}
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
          {/* Left market readout */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              flex: 1,
              justifyContent: 'center',
              paddingRight: '36px',
              gap: '16px',
            }}
          >
            {eyebrow ? (
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '20px',
                  fontWeight: 700,
                  color: OG_THEME.primary,
                }}
              >
                {eyebrow}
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
              {productName}
            </div>

            {currentPriceText ? (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                  marginTop: '8px',
                  paddingTop: '18px',
                  borderTop: `1px solid ${OG_THEME.border}`,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    fontFamily: 'Nunito',
                    fontSize: '15px',
                    fontWeight: 700,
                    color: OG_THEME.textMuted,
                  }}
                >
                  {trendLabel}
                </div>
                <div
                  style={{
                    display: 'flex',
                    fontFamily: 'Nunito',
                    fontSize: '64px',
                    fontWeight: 800,
                    lineHeight: 1,
                    letterSpacing: '-0.02em',
                    color: OG_THEME.text,
                  }}
                >
                  {currentPriceText}
                </div>

                {(sevenDayText || thirtyDayText) ? (
                  <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
                    {sevenDayText && priceSummary.sevenDayPercent !== null ? (
                      <OgPill
                        size="sm"
                        background={priceSummary.sevenDayPercent > 0
                          ? OG_THEME.positiveSoft
                          : priceSummary.sevenDayPercent < 0
                            ? OG_THEME.negativeSoft
                            : OG_THEME.surface}
                        color={priceSummary.sevenDayPercent > 0
                          ? OG_THEME.positive
                          : priceSummary.sevenDayPercent < 0
                            ? OG_THEME.negative
                            : OG_THEME.textSecondary}
                        borderColor={priceSummary.sevenDayPercent > 0
                          ? OG_THEME.positiveBorder
                          : priceSummary.sevenDayPercent < 0
                            ? OG_THEME.negativeBorder
                            : OG_THEME.border}
                      >
                        {sevenDayText}
                      </OgPill>
                    ) : null}
                    {thirtyDayText && priceSummary.thirtyDayPercent !== null ? (
                      <OgPill
                        size="sm"
                        background={priceSummary.thirtyDayPercent > 0
                          ? OG_THEME.positiveSoft
                          : priceSummary.thirtyDayPercent < 0
                            ? OG_THEME.negativeSoft
                            : OG_THEME.surface}
                        color={priceSummary.thirtyDayPercent > 0
                          ? OG_THEME.positive
                          : priceSummary.thirtyDayPercent < 0
                            ? OG_THEME.negative
                            : OG_THEME.textSecondary}
                        borderColor={priceSummary.thirtyDayPercent > 0
                          ? OG_THEME.positiveBorder
                          : priceSummary.thirtyDayPercent < 0
                            ? OG_THEME.negativeBorder
                            : OG_THEME.border}
                      >
                        {thirtyDayText}
                      </OgPill>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Right luminous dark-glass pedestal */}
          <div
            style={{
              display: 'flex',
              width: '380px',
              flexShrink: 0,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <div
              style={{
                display: 'flex',
                position: 'relative',
                alignItems: 'center',
                justifyContent: 'center',
                width: '364px',
                height: '364px',
                borderRadius: '24px',
                background: 'rgba(255, 255, 255, 0.08)',
                border: '1px solid rgba(196, 212, 255, 0.24)',
                padding: '26px',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  top: '24px',
                  left: '24px',
                  width: '316px',
                  height: '316px',
                  display: 'flex',
                  borderRadius: '999px',
                  backgroundImage:
                    'radial-gradient(circle, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0.06) 58%, transparent 78%)',
                }}
              />
              {productImageSrc ? (
                // eslint-disable-next-line @next/next/no-img-element -- satori requires a raw img element.
                <img
                  src={productImageSrc}
                  alt={productName}
                  width={310}
                  height={310}
                  style={{
                    position: 'relative',
                    width: '310px',
                    height: '310px',
                    objectFit: 'contain',
                  }}
                />
              ) : (
                <OgArtworkFallback
                  brandMarkSrc={brandMarkSrc}
                  width={280}
                  height={280}
                />
              )}
            </div>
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
