import type { ReactNode } from 'react';
import { hexToRgba, OG_SIZE, OG_THEME } from '@/lib/og/theme';
import type { OgShowcaseCards } from '@/lib/og/showcase-cards';

export interface OgPillProps {
  children: ReactNode;
  background?: string;
  color?: string;
  borderColor?: string;
  size?: 'sm' | 'md';
}

export function OgPill({
  children,
  background = OG_THEME.primarySoft,
  color = OG_THEME.text,
  borderColor = OG_THEME.primaryBorder,
  size = 'md',
}: OgPillProps) {
  const isSmall = size === 'sm';

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        borderRadius: '999px',
        background,
        color,
        border: borderColor ? `1px solid ${borderColor}` : 'none',
        padding: isSmall ? '6px 15px' : '8px 18px',
        fontFamily: 'Nunito',
        fontSize: isSmall ? '15px' : '18px',
        fontWeight: 700,
        lineHeight: 1.15,
      }}
    >
      {children}
    </div>
  );
}

export type OgGlowPosition = 'right' | 'center-right' | 'bottom-right';

export interface OgFrameProps {
  children: ReactNode;
  brandMarkSrc?: string;
  badge?: string;
  accentColor?: string;
  glowPosition?: OgGlowPosition;
  footerLeft?: ReactNode;
  host?: string;
  watermarkText?: string;
}

const GLOW_COORDINATES: Record<OgGlowPosition, string> = {
  right: '82% 48%',
  'center-right': '72% 44%',
  'bottom-right': '80% 72%',
};

export function OgFrame({
  children,
  brandMarkSrc,
  badge,
  accentColor = OG_THEME.primarySolid,
  glowPosition = 'right',
  footerLeft,
  host = 'lunidex.app',
  watermarkText,
}: OgFrameProps) {
  const primaryGlowCenter = GLOW_COORDINATES[glowPosition];
  const primaryGlow = hexToRgba(accentColor, 0.30);
  const secondaryGlow = 'rgba(99, 102, 241, 0.14)';

  return (
    <div
      style={{
        width: `${OG_SIZE.width}px`,
        height: `${OG_SIZE.height}px`,
        display: 'flex',
        position: 'relative',
        overflow: 'hidden',
        background: `linear-gradient(135deg, ${OG_THEME.bgDeep} 0%, ${OG_THEME.bgMid} 52%, ${OG_THEME.bgEdge} 100%)`,
        fontFamily: 'Nunito',
        color: OG_THEME.text,
      }}
    >
      {/* Background layer 1: atmospheric radial glows */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: `${OG_SIZE.width}px`,
          height: `${OG_SIZE.height}px`,
          display: 'flex',
          backgroundImage: [
            `radial-gradient(circle at ${primaryGlowCenter}, ${primaryGlow} 0%, ${hexToRgba(accentColor, 0.10)} 34%, transparent 66%)`,
            `radial-gradient(circle at 12% 88%, ${secondaryGlow} 0%, transparent 52%)`,
          ].join(', '),
        }}
      />

      {/* Background layer 2: ultra-subtle celestial / orbital geometry */}
      <svg
        width={OG_SIZE.width}
        height={OG_SIZE.height}
        viewBox="0 0 1200 630"
        fill="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
        }}
      >
        <circle cx="930" cy="315" r="190" stroke="rgba(165, 190, 255, 0.11)" strokeWidth="1.2" />
        <circle cx="930" cy="315" r="285" stroke="rgba(165, 190, 255, 0.08)" strokeWidth="1" strokeDasharray="6 10" />
        <circle cx="930" cy="315" r="390" stroke="rgba(196, 181, 253, 0.06)" strokeWidth="1" />
        <line x1="930" y1="68" x2="930" y2="562" stroke="rgba(165, 190, 255, 0.06)" strokeWidth="1" />
        <line x1="680" y1="315" x2="1180" y2="315" stroke="rgba(165, 190, 255, 0.06)" strokeWidth="1" />
        <circle cx="796" cy="181" r="3" fill="rgba(196, 181, 253, 0.28)" />
        <circle cx="1096" cy="156" r="2.5" fill="rgba(165, 190, 255, 0.24)" />
        <circle cx="1110" cy="436" r="3.5" fill="rgba(196, 181, 253, 0.22)" />
        <circle cx="678" cy="474" r="2" fill="rgba(165, 190, 255, 0.20)" />
        <circle cx="144" cy="148" r="2" fill="rgba(196, 181, 253, 0.18)" />
        <circle cx="292" cy="518" r="1.8" fill="rgba(165, 190, 255, 0.16)" />
        <circle cx="516" cy="96" r="2.2" fill="rgba(165, 190, 255, 0.18)" />
      </svg>

      {/* Optional background watermark */}
      {watermarkText ? (
        <div
          style={{
            position: 'absolute',
            right: '42px',
            bottom: '54px',
            display: 'flex',
            fontFamily: 'Nunito',
            fontSize: '160px',
            fontWeight: 800,
            lineHeight: 0.9,
            letterSpacing: '-0.04em',
            color: 'rgba(255, 255, 255, 0.055)',
          }}
        >
          {watermarkText}
        </div>
      ) : null}

      {/* Inner content wrapper */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          position: 'relative',
          padding: '44px 56px 36px 56px',
        }}
      >
        {/* Header row */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            {brandMarkSrc ? (
              <img
                src={brandMarkSrc}
                alt=""
                width={38}
                height={38}
                style={{
                  width: '38px',
                  height: '38px',
                  borderRadius: '10px',
                  border: '1px solid rgba(165, 190, 255, 0.24)',
                  objectFit: 'cover',
                }}
              />
            ) : (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '38px',
                  height: '38px',
                  borderRadius: '10px',
                  border: '1px solid rgba(165, 190, 255, 0.24)',
                  background: OG_THEME.primarySolid,
                  color: OG_THEME.text,
                  fontFamily: 'Nunito',
                  fontSize: '20px',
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
                letterSpacing: '-0.015em',
              }}
            >
              Lunidex
            </div>
          </div>

          {badge ? (
            <OgPill
              background={OG_THEME.surface}
              color={OG_THEME.primary}
              borderColor={OG_THEME.primaryBorder}
              size="sm"
            >
              {badge}
            </OgPill>
          ) : null}
        </div>

        {/* Main content slot */}
        <div
          style={{
            display: 'flex',
            flex: 1,
            alignItems: 'center',
            paddingTop: '24px',
            paddingBottom: '20px',
          }}
        >
          {children}
        </div>

        {/* Minimal footer row */}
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
              alignItems: 'center',
              gap: '12px',
              fontFamily: 'Nunito',
              fontSize: '17px',
              fontWeight: 600,
              color: OG_THEME.textSecondary,
            }}
          >
            {footerLeft ?? null}
          </div>
          <div
            style={{
              display: 'flex',
              fontFamily: 'Nunito',
              fontSize: '17px',
              fontWeight: 700,
              color: OG_THEME.textMuted,
              letterSpacing: '0.01em',
            }}
          >
            {host}
          </div>
        </div>
      </div>
    </div>
  );
}

export interface OgArtworkFallbackProps {
  brandMarkSrc?: string;
  width?: number;
  height?: number;
  label?: string;
}

export function OgArtworkFallback({
  brandMarkSrc,
  width = 280,
  height = 280,
  label,
}: OgArtworkFallbackProps) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        width: `${width}px`,
        height: `${height}px`,
        borderRadius: '22px',
        background: OG_THEME.surface,
        border: `1px solid ${OG_THEME.border}`,
        gap: '14px',
      }}
    >
      {brandMarkSrc ? (
        <img
          src={brandMarkSrc}
          alt=""
          width={76}
          height={76}
          style={{
            width: '76px',
            height: '76px',
            borderRadius: '18px',
            border: `1px solid ${OG_THEME.borderStrong}`,
            opacity: 0.72,
            objectFit: 'cover',
          }}
        />
      ) : (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '76px',
            height: '76px',
            borderRadius: '18px',
            background: OG_THEME.surfacePedestal,
            border: `1px solid ${OG_THEME.borderStrong}`,
            color: OG_THEME.textSecondary,
            fontFamily: 'Nunito',
            fontSize: '36px',
            fontWeight: 800,
          }}
        >
          L
        </div>
      )}
      {label ? (
        <div
          style={{
            display: 'flex',
            fontFamily: 'Nunito',
            fontSize: '16px',
            fontWeight: 700,
            color: OG_THEME.textMuted,
            textAlign: 'center',
            paddingLeft: '18px',
            paddingRight: '18px',
          }}
        >
          {label}
        </div>
      ) : null}
    </div>
  );
}

export interface OgCardFanProps {
  cards: OgShowcaseCards;
  accentColor?: string;
  width?: number;
  height?: number;
}

export function OgCardFan({
  cards,
  accentColor = OG_THEME.primarySolid,
  width = 430,
  height = 370,
}: OgCardFanProps) {
  const cardWidth = Math.round(width * 0.44);
  const cardHeight = Math.round(cardWidth * 1.39);
  const sideOffset = Math.round(width * 0.04);
  const centerLeft = Math.round((width - cardWidth) / 2);
  const topCenter = Math.round((height - cardHeight) / 2) - 4;
  const topSide = topCenter + 18;

  return (
    <div
      style={{
        display: 'flex',
        position: 'relative',
        width: `${width}px`,
        height: `${height}px`,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {/* Soft radial accent halo behind the center card */}
      <div
        style={{
          position: 'absolute',
          top: '10px',
          left: `${Math.round(width * 0.08)}px`,
          width: `${Math.round(width * 0.84)}px`,
          height: `${Math.round(height * 0.92)}px`,
          display: 'flex',
          borderRadius: '999px',
          backgroundImage: `radial-gradient(circle at 50% 50%, ${hexToRgba(accentColor, 0.34)} 0%, ${hexToRgba(OG_THEME.primaryBright, 0.12)} 42%, transparent 72%)`,
        }}
      />

      {cards.left ? (
        <img
          src={cards.left}
          alt=""
          width={cardWidth}
          height={cardHeight}
          style={{
            position: 'absolute',
            left: `${sideOffset}px`,
            top: `${topSide}px`,
            width: `${cardWidth}px`,
            height: `${cardHeight}px`,
            borderRadius: '14px',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            boxShadow: '0 22px 48px rgba(0, 0, 0, 0.58)',
            transform: 'rotate(-11deg)',
            objectFit: 'cover',
          }}
        />
      ) : null}

      {cards.right ? (
        <img
          src={cards.right}
          alt=""
          width={cardWidth}
          height={cardHeight}
          style={{
            position: 'absolute',
            right: `${sideOffset}px`,
            top: `${topSide}px`,
            width: `${cardWidth}px`,
            height: `${cardHeight}px`,
            borderRadius: '14px',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            boxShadow: '0 22px 48px rgba(0, 0, 0, 0.58)',
            transform: 'rotate(11deg)',
            objectFit: 'cover',
          }}
        />
      ) : null}

      {cards.center ? (
        <img
          src={cards.center}
          alt=""
          width={cardWidth}
          height={cardHeight}
          style={{
            position: 'absolute',
            left: `${centerLeft}px`,
            top: `${topCenter}px`,
            width: `${cardWidth}px`,
            height: `${cardHeight}px`,
            borderRadius: '14px',
            border: '1px solid rgba(255, 255, 255, 0.24)',
            boxShadow: '0 22px 48px rgba(0, 0, 0, 0.58)',
            transform: 'rotate(0deg)',
            objectFit: 'cover',
          }}
        />
      ) : null}
    </div>
  );
}

export interface OgCosmicEmblemProps {
  kind: 'guide' | 'tool';
  accentColor?: string;
}

export function OgCosmicEmblem({
  kind,
  accentColor = OG_THEME.primaryBright,
}: OgCosmicEmblemProps) {
  const ringAccent = hexToRgba(accentColor, 0.48);
  const ringSoft = hexToRgba(accentColor, 0.20);
  const haloGlow = hexToRgba(accentColor, 0.28);

  return (
    <div
      style={{
        display: 'flex',
        position: 'relative',
        width: '300px',
        height: '300px',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {/* Glowing dark halo */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '300px',
          height: '300px',
          display: 'flex',
          borderRadius: '999px',
          backgroundImage: `radial-gradient(circle at 50% 50%, ${haloGlow} 0%, rgba(15, 25, 62, 0.72) 48%, transparent 74%)`,
        }}
      />

      <svg
        width="260"
        height="260"
        viewBox="0 0 260 260"
        fill="none"
        style={{ position: 'relative' }}
      >
        <circle cx="130" cy="130" r="112" stroke={ringSoft} strokeWidth="1.5" />
        <circle cx="130" cy="130" r="88" stroke={ringAccent} strokeWidth="1.5" strokeDasharray="8 8" />
        <circle cx="130" cy="130" r="64" fill="rgba(15, 25, 62, 0.82)" stroke={ringAccent} strokeWidth="1.8" />

        {kind === 'tool' ? (
          <>
            {/* Orbital compass / precision instrument */}
            <ellipse
              cx="130"
              cy="130"
              rx="102"
              ry="38"
              transform="rotate(-28 130 130)"
              stroke={ringAccent}
              strokeWidth="1.6"
            />
            <line x1="130" y1="78" x2="130" y2="182" stroke="rgba(248, 250, 255, 0.25)" strokeWidth="1.2" />
            <line x1="78" y1="130" x2="182" y2="130" stroke="rgba(248, 250, 255, 0.25)" strokeWidth="1.2" />
            <path
              d="M130 88 L142 122 L172 130 L142 138 L130 172 L118 138 L88 130 L118 122 Z"
              fill={accentColor}
              fillOpacity="0.88"
            />
            <circle cx="130" cy="130" r="10" fill={OG_THEME.bgDeep} stroke={OG_THEME.text} strokeWidth="2.5" />
            <circle cx="212" cy="84" r="5.5" fill={OG_THEME.primary} />
            <circle cx="52" cy="176" r="4" fill={OG_THEME.text} fillOpacity="0.75" />
          </>
        ) : (
          <>
            {/* Lunar bookmark / editorial crest */}
            <path
              d="M102 82 H158 C163 82 167 86 167 91 V179 L130 156 L93 179 V91 C93 86 97 82 102 82 Z"
              fill={hexToRgba(accentColor, 0.22)}
              stroke={accentColor}
              strokeWidth="2.4"
              strokeLinejoin="round"
            />
            <path
              d="M135 104 A20 20 0 1 0 135 140 A15 15 0 1 1 135 104 Z"
              fill={OG_THEME.text}
            />
            <circle cx="144" cy="110" r="3.5" fill={accentColor} />
            <circle cx="204" cy="76" r="4.5" fill={OG_THEME.primary} />
            <circle cx="62" cy="186" r="3.5" fill={OG_THEME.text} fillOpacity="0.7" />
          </>
        )}
      </svg>
    </div>
  );
}
