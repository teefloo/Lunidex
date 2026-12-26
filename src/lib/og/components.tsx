import type { ReactNode } from 'react';
import { OG_SIZE, OG_THEME } from '@/lib/og/theme';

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
  color = OG_THEME.primaryInk,
  borderColor,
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
        padding: isSmall ? '5px 14px' : '7px 18px',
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

export interface OgFrameProps {
  children: ReactNode;
  brandMarkSrc?: string;
  badge?: string;
  accentColor?: string;
  footerLeft?: ReactNode;
  host?: string;
}

export function OgFrame({
  children,
  brandMarkSrc,
  badge,
  accentColor = OG_THEME.primary,
  footerLeft,
  host = 'lunidex.app',
}: OgFrameProps) {
  return (
    <div
      style={{
        width: `${OG_SIZE.width}px`,
        height: `${OG_SIZE.height}px`,
        display: 'flex',
        background: OG_THEME.canvas,
        padding: '36px',
        fontFamily: 'Nunito, "Noto CJK", sans-serif',
        color: OG_THEME.text,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          background: OG_THEME.surface,
          border: `1px solid ${OG_THEME.border}`,
          borderRadius: '20px',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            width: '100%',
            height: '6px',
            background: accentColor,
          }}
        />

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            flex: 1,
            padding: '28px 40px 26px',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingBottom: '18px',
              borderBottom: `1px solid ${OG_THEME.border}`,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              {brandMarkSrc ? (
                <img
                  src={brandMarkSrc}
                  alt=""
                  width={36}
                  height={36}
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '10px',
                    objectFit: 'cover',
                  }}
                />
              ) : (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '36px',
                    height: '36px',
                    borderRadius: '10px',
                    background: OG_THEME.primary,
                    color: '#FFFFFF',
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
                  letterSpacing: '-0.01em',
                }}
              >
                Lunidex
              </div>
            </div>

            {badge ? (
              <OgPill
                background={OG_THEME.primarySoft}
                color={OG_THEME.primaryInk}
                borderColor={OG_THEME.border}
                size="sm"
              >
                {badge}
              </OgPill>
            ) : null}
          </div>

          <div
            style={{
              display: 'flex',
              flex: 1,
              alignItems: 'center',
              paddingTop: '20px',
              paddingBottom: '20px',
            }}
          >
            {children}
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingTop: '14px',
              borderTop: `1px solid ${OG_THEME.border}`,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                fontFamily: 'Nunito',
                fontSize: '16px',
                fontWeight: 700,
                color: OG_THEME.textMuted,
              }}
            >
              {footerLeft}
            </div>
            <div
              style={{
                display: 'flex',
                fontFamily: 'Nunito',
                fontSize: '16px',
                fontWeight: 700,
                color: OG_THEME.textMuted,
              }}
            >
              {host}
            </div>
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
        borderRadius: '16px',
        background: OG_THEME.surfaceMuted,
        border: `1px solid ${OG_THEME.border}`,
        gap: '14px',
      }}
    >
      {brandMarkSrc ? (
        <img
          src={brandMarkSrc}
          alt=""
          width={72}
          height={72}
          style={{
            width: '72px',
            height: '72px',
            borderRadius: '18px',
            opacity: 0.55,
            objectFit: 'cover',
          }}
        />
      ) : (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '72px',
            height: '72px',
            borderRadius: '18px',
            background: OG_THEME.border,
            color: OG_THEME.textMuted,
            fontFamily: 'Nunito',
            fontSize: '34px',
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
            paddingLeft: '16px',
            paddingRight: '16px',
          }}
        >
          {label}
        </div>
      ) : null}
    </div>
  );
}
