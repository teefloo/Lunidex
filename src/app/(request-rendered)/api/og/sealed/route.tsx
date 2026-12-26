import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';

import { getSealedImageCandidates } from '@primedex/core/lib/sealed-catalogue';
import { getPostgresClient } from '@/lib/database/postgres';
import { isSupportedLanguage, type SupportedLanguage } from '@/lib/languages';
import { loadFirstTrustedOgImageDataUrl } from '@/lib/og/assets';
import { getOgBrandMarkDataUrl } from '@/lib/og/brand-mark';
import { PUBLIC_OG_CACHE_HEADERS } from '@/lib/og/cache';
import { OgArtworkFallback, OgFrame, OgPill } from '@/lib/og/components';
import { loadOgFonts } from '@/lib/og/fonts';
import { fitOgFontSize, sanitizeOgText, truncateOgText } from '@/lib/og/input';
import { optimizeOgImageResponse } from '@/lib/og/optimize-png';
import { OG_SIZE, OG_THEME } from '@/lib/og/theme';
import { getServerTForLanguage } from '@/lib/server-i18n';
import { SITE_URL } from '@/lib/site';
import { getPublicSealedProductCached } from '@/lib/tcg-sealed-public-cache';
import {
  publicExpansionName,
  summarizePublicPrice,
} from '@/lib/tcg-sealed-public-market';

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

  const badge = t('tcg.sealed.public_market.title', { defaultValue: 'Sealed Market' });
  const fallbackSubtitle = t('tcg.sealed.public_market.subtitle', {
    defaultValue: 'Track European market trends and historical prices for Pokémon TCG sealed products.',
  });

  if (!detail) {
    const subsetText = ['Lunidex', badge, fallbackSubtitle, host].join(' ');
    const [fonts, brandMarkSrc] = await Promise.all([
      loadOgFonts(lang, subsetText),
      getOgBrandMarkDataUrl(),
    ]);

    const fallbackImage = new ImageResponse(
      (
        <OgFrame brandMarkSrc={brandMarkSrc} badge={badge} host={host}>
          <div style={{ display: 'flex', flex: 1, alignItems: 'center', gap: '48px' }}>
            <OgArtworkFallback
              brandMarkSrc={brandMarkSrc}
              width={320}
              height={320}
              label={badge}
            />
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                justifyContent: 'center',
                gap: '18px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '50px',
                  fontWeight: 800,
                  lineHeight: 1.08,
                  color: OG_THEME.text,
                }}
              >
                {badge}
              </div>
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
                {truncateOgText(fallbackSubtitle, 140)}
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

    return optimizeOgImageResponse(fallbackImage);
  }

  const { product, prices } = detail;
  const priceSummary = summarizePublicPrice(prices, new Date().toISOString().slice(0, 10));
  const productName = truncateOgText(
    sanitizeOgText(product.name, badge, 120),
    84,
  );
  const categoryName = sanitizeOgText(product.categoryName, '', 48);
  const expansion = sanitizeOgText(
    publicExpansionName(product.expansionId, lang, ''),
    '',
    64,
  );
  const eyebrow = [categoryName, expansion].filter(Boolean).join(' · ');

  const trendLabel = t('tcg.sealed.public_market.trend_price', { defaultValue: 'Trend price' });
  const currentPriceText = priceSummary.currentCents !== null
    ? formatEur(priceSummary.currentCents, lang)
    : '';
  const sevenDayText = priceSummary.sevenDayPercent !== null
    ? `7d ${formatVariation(priceSummary.sevenDayPercent)}`
    : '';
  const thirtyDayText = priceSummary.thirtyDayPercent !== null
    ? `30d ${formatVariation(priceSummary.thirtyDayPercent)}`
    : '';

  const imageCandidates = product.imageAvailable
    ? getSealedImageCandidates(product.categoryId, product.cardmarketProductId)
    : [];

  const subsetText = [
    'Lunidex',
    badge,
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
      { maxLen: 26, size: 50 },
      { maxLen: 50, size: 42 },
    ],
    36,
  );

  const image = new ImageResponse(
    (
      <OgFrame
        brandMarkSrc={brandMarkSrc}
        badge={badge}
        footerLeft={expansion || categoryName || undefined}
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
          {/* Left product mat */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '340px',
              height: '340px',
              flexShrink: 0,
              borderRadius: '18px',
              background: OG_THEME.surfaceMuted,
              border: `1px solid ${OG_THEME.border}`,
              padding: '20px',
            }}
          >
            {productImageSrc ? (
              // eslint-disable-next-line @next/next/no-img-element -- satori requires a raw img element.
              <img
                src={productImageSrc}
                alt={productName}
                width={300}
                height={300}
                style={{ objectFit: 'contain' }}
              />
            ) : (
              <OgArtworkFallback
                brandMarkSrc={brandMarkSrc}
                width={300}
                height={300}
              />
            )}
          </div>

          {/* Right market card */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              flex: 1,
              justifyContent: 'center',
              gap: '16px',
            }}
          >
            {eyebrow ? (
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '19px',
                  fontWeight: 700,
                  color: OG_THEME.textMuted,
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
                  marginTop: '10px',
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
                    alignItems: 'center',
                    gap: '16px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      fontFamily: 'Nunito',
                      fontSize: '48px',
                      fontWeight: 800,
                      lineHeight: 1,
                      color: OG_THEME.text,
                    }}
                  >
                    {currentPriceText}
                  </div>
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
                            : OG_THEME.surfaceMuted}
                        color={priceSummary.sevenDayPercent > 0
                          ? OG_THEME.positive
                          : priceSummary.sevenDayPercent < 0
                            ? OG_THEME.negative
                            : OG_THEME.textSecondary}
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
                            : OG_THEME.surfaceMuted}
                        color={priceSummary.thirtyDayPercent > 0
                          ? OG_THEME.positive
                          : priceSummary.thirtyDayPercent < 0
                            ? OG_THEME.negative
                            : OG_THEME.textSecondary}
                      >
                        {thirtyDayText}
                      </OgPill>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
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
