import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';

import { isSupportedLanguage, type SupportedLanguage } from '@/lib/languages';
import { getOgBrandMarkDataUrl } from '@/lib/og/brand-mark';
import { PUBLIC_OG_CACHE_HEADERS } from '@/lib/og/cache';
import { OgFrame, OgPill } from '@/lib/og/components';
import { loadOgFonts } from '@/lib/og/fonts';
import { normalizeOgEnum, parseOgInteger } from '@/lib/og/input';
import { optimizeOgImageResponse } from '@/lib/og/optimize-png';
import { hexToRgba, OG_SIZE, OG_THEME } from '@/lib/og/theme';
import { getServerTForLanguage } from '@/lib/server-i18n';
import { SITE_URL } from '@/lib/site';

export const runtime = 'nodejs';

const CHALLENGE_LABELS: Record<string, string> = {
  classic: 'Classic',
  silhouette: 'Silhouette',
  stats: 'Stats',
};

const MODE_LABELS: Record<string, string> = {
  marathon: 'Marathon',
  survival: 'Survival',
  'time-attack': 'Time Attack',
};

const CHALLENGE_ACCENTS: Record<string, string> = {
  classic: '#6366F1',
  silhouette: '#A78BFA',
  stats: '#38BDF8',
};

export async function GET(request: NextRequest): Promise<Response> {
  const search = request.nextUrl.searchParams;

  const score = parseOgInteger(search.get('score'), 0, 0, 999);
  const total = parseOgInteger(search.get('total'), 10, 0, 999);
  const mode = normalizeOgEnum(search.get('mode'), ['marathon', 'survival', 'time-attack'] as const, 'marathon');
  const challenge = normalizeOgEnum(search.get('challenge'), ['classic', 'silhouette', 'stats'] as const, 'classic');
  const streak = parseOgInteger(search.get('streak'), 0, 0, 999);
  const badgesEarned = parseOgInteger(search.get('badges'), 0, 0, 99);
  const langParam = search.get('lang') ?? 'en';
  const lang: SupportedLanguage = isSupportedLanguage(langParam) ? langParam : 'en';
  const t = getServerTForLanguage(lang);

  const quizTitle = t('quiz.title', { defaultValue: "Who's That Pokémon?" });
  const challengeLabel = t(`quiz.${challenge === 'stats' ? 'stats_mode' : challenge}`, {
    defaultValue: CHALLENGE_LABELS[challenge] ?? challenge,
  });
  const modeLabel = t(`quiz.${mode.replace('-', '_')}`, {
    defaultValue: MODE_LABELS[mode] ?? mode,
  });
  const correctLabel = t('quiz.correct', { defaultValue: 'Correct' });
  const streakLabel = t('quiz.streak', { defaultValue: 'Streak' });
  const badgesLabel = t('quiz.achievements', { defaultValue: 'Badges' });
  const host = new URL(SITE_URL).host;

  const subsetText = [
    'Lunidex',
    quizTitle,
    String(score),
    String(total),
    String(streak),
    String(badgesEarned),
    challengeLabel,
    modeLabel,
    correctLabel,
    streakLabel,
    badgesLabel,
    host,
  ].join(' ');

  const [fonts, brandMarkSrc] = await Promise.all([
    loadOgFonts(lang, subsetText),
    getOgBrandMarkDataUrl(),
  ]);

  const challengeAccent = CHALLENGE_ACCENTS[challenge] ?? OG_THEME.primarySolid;
  const ratio = total > 0 ? score / total : 0;
  const scoreAccent = ratio >= 0.8
    ? OG_THEME.positive
    : ratio >= 0.5
      ? OG_THEME.primaryBright
      : OG_THEME.text;

  const image = new ImageResponse(
    (
      <OgFrame
        brandMarkSrc={brandMarkSrc}
        badge={quizTitle}
        accentColor={challengeAccent}
        host={host}
      >
        <div
          style={{
            display: 'flex',
            flex: 1,
            alignItems: 'stretch',
            gap: '28px',
          }}
        >
          {/* Left elevated score hero panel */}
          <div
            style={{
              display: 'flex',
              position: 'relative',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              flex: 1.35,
              padding: '40px 32px',
              borderRadius: '22px',
              background: OG_THEME.surface,
              border: `1px solid ${OG_THEME.borderStrong}`,
              gap: '14px',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                position: 'absolute',
                top: '-40px',
                left: '50%',
                width: '420px',
                height: '320px',
                marginLeft: '-210px',
                display: 'flex',
                borderRadius: '999px',
                backgroundImage: `radial-gradient(circle, ${hexToRgba(challengeAccent, 0.30)} 0%, transparent 70%)`,
              }}
            />

            <div
              style={{
                display: 'flex',
                position: 'relative',
                alignItems: 'baseline',
                gap: '10px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '124px',
                  fontWeight: 800,
                  lineHeight: 0.95,
                  letterSpacing: '-0.03em',
                  color: scoreAccent,
                }}
              >
                {score}
              </div>
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '56px',
                  fontWeight: 700,
                  lineHeight: 1,
                  color: OG_THEME.textMuted,
                }}
              >
                /{total}
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                position: 'relative',
                fontFamily: 'Nunito',
                fontSize: '22px',
                fontWeight: 700,
                color: OG_THEME.textSecondary,
              }}
            >
              {correctLabel}
            </div>

            <div
              style={{
                display: 'flex',
                position: 'relative',
                gap: '10px',
                marginTop: '10px',
              }}
            >
              <OgPill
                size="sm"
                background={hexToRgba(challengeAccent, 0.20)}
                color={OG_THEME.text}
                borderColor={hexToRgba(challengeAccent, 0.45)}
              >
                {challengeLabel}
              </OgPill>
              <OgPill
                size="sm"
                background={OG_THEME.surfaceStrong}
                color={OG_THEME.textSecondary}
                borderColor={OG_THEME.border}
              >
                {modeLabel}
              </OgPill>
            </div>
          </div>

          {/* Right elevated dark glass stat cards */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              flex: 0.7,
              justifyContent: 'center',
              gap: '20px',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                flex: 1,
                padding: '28px 32px',
                borderRadius: '20px',
                background: OG_THEME.surface,
                border: `1px solid ${OG_THEME.borderStrong}`,
                gap: '8px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '17px',
                  fontWeight: 700,
                  color: OG_THEME.textMuted,
                }}
              >
                {streakLabel}
              </div>
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '64px',
                  fontWeight: 800,
                  lineHeight: 1,
                  color: streak > 0 ? OG_THEME.warning : OG_THEME.textMuted,
                }}
              >
                {streak}
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                flex: 1,
                padding: '28px 32px',
                borderRadius: '20px',
                background: OG_THEME.surface,
                border: `1px solid ${OG_THEME.borderStrong}`,
                gap: '8px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '17px',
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
                  fontSize: '64px',
                  fontWeight: 800,
                  lineHeight: 1,
                  color: badgesEarned > 0 ? OG_THEME.primaryBright : OG_THEME.textMuted,
                }}
              >
                {badgesEarned}
              </div>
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
