import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';

import { getTCGSetCached } from '@/lib/api/server-cache';
import { isSupportedLanguage, type SupportedLanguage } from '@/lib/languages';
import { loadFirstTrustedOgImageDataUrl } from '@/lib/og/assets';
import { getOgBrandMarkDataUrl } from '@/lib/og/brand-mark';
import { PUBLIC_OG_CACHE_HEADERS } from '@/lib/og/cache';
import { OgArtworkFallback, OgFrame, OgPill } from '@/lib/og/components';
import { loadOgFonts } from '@/lib/og/fonts';
import {
  fitOgFontSize,
  normalizeOgTcgSetId,
  sanitizeOgText,
  truncateOgText,
} from '@/lib/og/input';
import { optimizeOgImageResponse } from '@/lib/og/optimize-png';
import { OG_SIZE, OG_THEME } from '@/lib/og/theme';
import { getServerTForLanguage } from '@/lib/server-i18n';
import { SITE_URL } from '@/lib/site';
import { getTCGSetImageCandidates } from '@/lib/tcg-images';
import {
  normalizeTCGCardLanguage,
  suggestTCGCardLanguage,
} from '@/lib/tcg-language';

export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<Response> {
  const search = request.nextUrl.searchParams;
  const id = normalizeOgTcgSetId(search.get('set'));
  const langParam = search.get('lang') ?? 'en';
  const lang: SupportedLanguage = isSupportedLanguage(langParam) ? langParam : 'en';
  const tcgLang = normalizeTCGCardLanguage(
    search.get('tcgLang'),
    suggestTCGCardLanguage(lang),
  ) ?? 'en';
  const t = getServerTForLanguage(lang);

  const set = id ? await getTCGSetCached(id, tcgLang).catch(() => null) : null;

  const badge = t('nav.tcg', { defaultValue: 'TCG' });
  const name = truncateOgText(sanitizeOgText(set?.name ?? null, 'Pokémon TCG set', 96), 60);
  const total = set?.cardCount?.total ?? set?.totalCards ?? 0;
  const releaseDate = sanitizeOgText(set?.releaseDate ?? null, '', 32);
  const label = t('tcg.set_landing_checklist', { defaultValue: 'Pokémon TCG set checklist' });
  const totalLabel = total > 0
    ? t('tcg.activation.card_total', { count: total, defaultValue: `${total} cards` })
    : '';
  const host = new URL(SITE_URL).host;

  const subsetText = [
    'Lunidex',
    badge,
    name,
    label,
    totalLabel,
    releaseDate,
    host,
  ].join(' ');

  const [fonts, brandMarkSrc, imageUrl] = await Promise.all([
    loadOgFonts(lang, subsetText),
    getOgBrandMarkDataUrl(),
    loadFirstTrustedOgImageDataUrl(set ? getTCGSetImageCandidates(set) : []),
  ]);

  // Preserve absolute URL resolution for relative local paths returned by tests/helpers.
  const imageSrc = imageUrl
    ? (imageUrl.startsWith('data:') ? imageUrl : new URL(imageUrl, SITE_URL).toString())
    : '';

  const titleSize = fitOgFontSize(
    name,
    [
      { maxLen: 18, size: 54 },
      { maxLen: 34, size: 46 },
    ],
    40,
  );

  const image = new ImageResponse(
    (
      <OgFrame
        brandMarkSrc={brandMarkSrc}
        badge={badge}
        footerLeft={releaseDate || undefined}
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
          {/* Left set logo mat */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '320px',
              height: '320px',
              flexShrink: 0,
              borderRadius: '18px',
              background: OG_THEME.surfaceMuted,
              border: `1px solid ${OG_THEME.border}`,
              padding: '24px',
            }}
          >
            {imageSrc ? (
              // eslint-disable-next-line @next/next/no-img-element -- satori requires a raw img element.
              <img
                src={imageSrc}
                alt={name}
                width={272}
                height={272}
                style={{ objectFit: 'contain' }}
              />
            ) : (
              <OgArtworkFallback
                brandMarkSrc={brandMarkSrc}
                width={272}
                height={272}
              />
            )}
          </div>

          {/* Right set details */}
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
                fontSize: `${titleSize}px`,
                fontWeight: 800,
                lineHeight: 1.08,
                letterSpacing: '-0.02em',
                color: OG_THEME.text,
              }}
            >
              {name}
            </div>

            <div
              style={{
                display: 'flex',
                fontFamily: 'Nunito',
                fontSize: '23px',
                fontWeight: 700,
                lineHeight: 1.35,
                color: OG_THEME.textSecondary,
              }}
            >
              {label}
            </div>

            {(totalLabel || releaseDate) ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '6px' }}>
                {totalLabel ? (
                  <OgPill
                    background={OG_THEME.primarySoft}
                    color={OG_THEME.primaryInk}
                    borderColor={OG_THEME.border}
                  >
                    {totalLabel}
                  </OgPill>
                ) : null}
                {releaseDate ? (
                  <OgPill
                    background={OG_THEME.surfaceMuted}
                    color={OG_THEME.textSecondary}
                    borderColor={OG_THEME.border}
                  >
                    {releaseDate}
                  </OgPill>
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
