import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';

import { isSupportedLanguage, type SupportedLanguage } from '@/lib/languages';
import { getOgBrandMarkDataUrl } from '@/lib/og/brand-mark';
import { PUBLIC_OG_CACHE_HEADERS } from '@/lib/og/cache';
import { OgFrame, OgPill } from '@/lib/og/components';
import { loadOgFonts } from '@/lib/og/fonts';
import {
  fitOgFontSize,
  MAX_OG_TRAINER_NAME_LENGTH,
  parseOgInteger,
  sanitizeOgText,
} from '@/lib/og/input';
import { optimizeOgImageResponse } from '@/lib/og/optimize-png';
import { OG_SIZE, OG_THEME } from '@/lib/og/theme';
import { getServerTForLanguage } from '@/lib/server-i18n';
import { SITE_URL } from '@/lib/site';

export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<Response> {
  const search = request.nextUrl.searchParams;
  const langParam = search.get('lang') ?? 'en';
  const lang: SupportedLanguage = isSupportedLanguage(langParam) ? langParam : 'en';
  const t = getServerTForLanguage(lang);

  const trainerLabel = t('profile.trainer', { defaultValue: 'Trainer' });
  const levelLabel = t('profile.level', { defaultValue: 'Level' });
  const badgesLabel = t('profile.badges', { defaultValue: 'Badges' });
  const quizBestLabel = t('profile.quiz_best', { defaultValue: 'Quiz Best' });
  const dexCompletionLabel = t('profile.dex_completion', { defaultValue: 'Dex Completion' });

  const trainer = sanitizeOgText(search.get('trainer'), trainerLabel, MAX_OG_TRAINER_NAME_LENGTH);
  const level = parseOgInteger(search.get('level'), 1, 1, 100);
  const badgeCount = parseOgInteger(search.get('badges'), 0, 0, 999);
  const caughtPercent = parseOgInteger(search.get('caught'), 0, 0, 100);
  const quizBest = parseOgInteger(search.get('quiz'), 0, 0, 9999);

  const host = new URL(SITE_URL).host;
  const subsetText = [
    'Lunidex',
    trainer,
    trainerLabel,
    levelLabel,
    badgesLabel,
    quizBestLabel,
    dexCompletionLabel,
    String(level),
    String(badgeCount),
    String(quizBest),
    `${caughtPercent}%`,
    host,
  ].join(' ');

  const [fonts, brandMarkSrc] = await Promise.all([
    loadOgFonts(lang, subsetText),
    getOgBrandMarkDataUrl(),
  ]);

  const titleSize = fitOgFontSize(
    trainer,
    [
      { maxLen: 14, size: 64 },
      { maxLen: 20, size: 54 },
    ],
    46,
  );

  const image = new ImageResponse(
    (
      <OgFrame
        brandMarkSrc={brandMarkSrc}
        badge={trainerLabel}
        footerLeft={`${levelLabel} ${level}`}
        host={host}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            flex: 1,
            justifyContent: 'space-between',
            gap: '28px',
          }}
        >
          {/* Trainer identity + stat cards */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '32px',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1, gap: '12px' }}>
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '18px',
                  fontWeight: 700,
                  color: OG_THEME.textMuted,
                }}
              >
                {trainerLabel}
              </div>
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: `${titleSize}px`,
                  fontWeight: 800,
                  lineHeight: 1.05,
                  letterSpacing: '-0.02em',
                  color: OG_THEME.text,
                }}
              >
                {trainer}
              </div>
              <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
                <OgPill
                  background={OG_THEME.primarySoft}
                  color={OG_THEME.primaryInk}
                  borderColor={OG_THEME.border}
                >
                  {levelLabel} {level}
                </OgPill>
              </div>
            </div>

            {/* Collector dossier stat tiles */}
            <div style={{ display: 'flex', gap: '16px' }}>
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  width: '176px',
                  padding: '22px 24px',
                  borderRadius: '16px',
                  background: OG_THEME.surfaceMuted,
                  border: `1px solid ${OG_THEME.border}`,
                  gap: '6px',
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
                  {badgesLabel}
                </div>
                <div
                  style={{
                    display: 'flex',
                    fontFamily: 'Nunito',
                    fontSize: '46px',
                    fontWeight: 800,
                    lineHeight: 1,
                    color: badgeCount > 0 ? OG_THEME.primary : OG_THEME.textMuted,
                  }}
                >
                  {badgeCount}
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  width: '176px',
                  padding: '22px 24px',
                  borderRadius: '16px',
                  background: OG_THEME.surfaceMuted,
                  border: `1px solid ${OG_THEME.border}`,
                  gap: '6px',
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
                  {quizBestLabel}
                </div>
                <div
                  style={{
                    display: 'flex',
                    fontFamily: 'Nunito',
                    fontSize: '46px',
                    fontWeight: 800,
                    lineHeight: 1,
                    color: quizBest > 0 ? OG_THEME.text : OG_THEME.textMuted,
                  }}
                >
                  {quizBest}
                </div>
              </div>
            </div>
          </div>

          {/* Dex Completion bar */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              padding: '22px 24px',
              borderRadius: '16px',
              background: OG_THEME.surfaceMuted,
              border: `1px solid ${OG_THEME.border}`,
              gap: '12px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '18px',
                  fontWeight: 700,
                  color: OG_THEME.textSecondary,
                }}
              >
                {dexCompletionLabel}
              </div>
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '28px',
                  fontWeight: 800,
                  color: OG_THEME.primary,
                }}
              >
                {caughtPercent}%
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                width: '100%',
                height: '16px',
                borderRadius: '999px',
                background: OG_THEME.surface,
                border: `1px solid ${OG_THEME.border}`,
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  width: `${caughtPercent}%`,
                  height: '100%',
                  borderRadius: '999px',
                  background: OG_THEME.primary,
                }}
              />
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
