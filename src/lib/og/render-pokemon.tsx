import { ImageResponse } from 'next/og';

import {
  getPokemonFormCached,
  getPokemonSpeciesCached,
} from '@/lib/api/server-cache';
import { getBaseSpeciesName, getPokemonDisplayName } from '@/lib/form-names';
import type { SupportedLanguage } from '@/lib/languages';
import { loadTrustedOgImageDataUrl } from '@/lib/og/assets';
import { getOgBrandMarkDataUrl } from '@/lib/og/brand-mark';
import { PUBLIC_OG_CACHE_HEADERS } from '@/lib/og/cache';
import { OgArtworkFallback, OgFrame, OgPill } from '@/lib/og/components';
import { loadOgFonts } from '@/lib/og/fonts';
import { fitOgFontSize, sanitizeOgText, truncateOgText } from '@/lib/og/input';
import {
  getTypeBadgeTextColor,
  OG_SIZE,
  OG_THEME,
  OG_TYPE_COLORS,
} from '@/lib/og/theme';
import { getServerTForLanguage } from '@/lib/server-i18n';
import { SITE_URL } from '@/lib/site';
import type { PokemonDetail } from '@/types/pokemon';

function formatDexNumber(id: number): string {
  return `#${String(id).padStart(3, '0')}`;
}

function resolveArtworkUrl(pokemon: PokemonDetail): string {
  return (
    pokemon.sprites?.other?.['official-artwork']?.front_default
    || pokemon.sprites?.front_default
    || ''
  );
}

function calculateBaseStatTotal(pokemon: PokemonDetail): number {
  return (pokemon.stats ?? []).reduce((sum, stat) => sum + stat.base_stat, 0);
}

export interface RenderPokemonOgOptions {
  pokemon: PokemonDetail;
  requestedName: string;
  lang: SupportedLanguage;
  includeCacheHeaders?: boolean;
}

export async function renderPokemonOgImageResponse({
  pokemon,
  requestedName,
  lang,
  includeCacheHeaders = true,
}: RenderPokemonOgOptions): Promise<ImageResponse> {
  const t = getServerTForLanguage(lang);
  const baseName = pokemon.species?.name || getBaseSpeciesName(requestedName);

  const [species, form, artworkSrc, brandMarkSrc] = await Promise.all([
    getPokemonSpeciesCached(baseName).catch(() => null),
    getPokemonFormCached(requestedName).catch(() => null),
    loadTrustedOgImageDataUrl(resolveArtworkUrl(pokemon)),
    getOgBrandMarkDataUrl(),
  ]);

  const fallbackName = baseName.charAt(0).toUpperCase() + baseName.slice(1);
  const baseLocalizedName = species?.names?.find((entry) => entry.language.name === lang)?.name
    || species?.names?.find((entry) => entry.language.name === 'en')?.name
    || fallbackName;

  const localizedName = getPokemonDisplayName({
    name: requestedName,
    baseLocalizedName,
    baseSpeciesName: baseName,
    lang,
    form,
  });

  const displayName = truncateOgText(sanitizeOgText(localizedName, fallbackName, 80), 48);
  const dexNumber = formatDexNumber(pokemon.id);
  const types = (pokemon.types ?? []).map((entry) => {
    const key = entry.type.name;
    return {
      key,
      label: t(`types.${key}`, { defaultValue: key.charAt(0).toUpperCase() + key.slice(1) }),
      background: OG_TYPE_COLORS[key] ?? OG_THEME.primarySoft,
      color: getTypeBadgeTextColor(key),
    };
  });

  const primaryTypeKey = types[0]?.key ?? 'normal';
  const accentColor = OG_TYPE_COLORS[primaryTypeKey] ?? OG_THEME.primary;
  const bst = calculateBaseStatTotal(pokemon);
  const heightMeters = typeof pokemon.height === 'number' && pokemon.height > 0
    ? `${(pokemon.height / 10).toFixed(1)} m`
    : '';
  const weightKg = typeof pokemon.weight === 'number' && pokemon.weight > 0
    ? `${(pokemon.weight / 10).toFixed(1)} kg`
    : '';

  const bstLabel = t('pokemon.bst', { defaultValue: 'BST' });
  const heightLabel = t('pokemon.height', { defaultValue: 'Height' });
  const weightLabel = t('pokemon.weight', { defaultValue: 'Weight' });
  const badge = t('nav.pokedex', { defaultValue: 'Pokédex' });
  const host = new URL(SITE_URL).host;

  const subsetText = [
    'Lunidex',
    badge,
    displayName,
    dexNumber,
    bstLabel,
    heightLabel,
    weightLabel,
    String(bst),
    heightMeters,
    weightKg,
    host,
    ...types.map((typeItem) => typeItem.label),
  ].join(' ');
  const fonts = await loadOgFonts(lang, subsetText);

  const titleSize = fitOgFontSize(
    displayName,
    [
      { maxLen: 12, size: 64 },
      { maxLen: 20, size: 54 },
      { maxLen: 30, size: 46 },
    ],
    40,
  );

  const metrics: { label: string; value: string }[] = [];
  if (bst > 0) metrics.push({ label: bstLabel, value: String(bst) });
  if (heightMeters) metrics.push({ label: heightLabel, value: heightMeters });
  if (weightKg) metrics.push({ label: weightLabel, value: weightKg });

  return new ImageResponse(
    (
      <OgFrame
        brandMarkSrc={brandMarkSrc}
        badge={badge}
        accentColor={accentColor}
        footerLeft={dexNumber}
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
          {/* Left specimen artwork mat */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              width: '340px',
              height: '340px',
              flexShrink: 0,
              borderRadius: '18px',
              background: OG_THEME.surfaceMuted,
              border: `1px solid ${OG_THEME.border}`,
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
                flex: 1,
                alignItems: 'center',
                justifyContent: 'center',
                padding: '16px',
              }}
            >
              {artworkSrc ? (
                // eslint-disable-next-line @next/next/no-img-element -- satori requires a raw img element.
                <img
                  src={artworkSrc}
                  alt={displayName}
                  width={296}
                  height={296}
                  style={{ objectFit: 'contain' }}
                />
              ) : (
                <OgArtworkFallback
                  brandMarkSrc={brandMarkSrc}
                  width={296}
                  height={296}
                />
              )}
            </div>
          </div>

          {/* Right specimen details */}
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
                fontSize: '24px',
                fontWeight: 800,
                color: OG_THEME.textMuted,
                letterSpacing: '0.02em',
              }}
            >
              {dexNumber}
            </div>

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
              {displayName}
            </div>

            {types.length > 0 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                {types.map((typeItem) => (
                  <OgPill
                    key={typeItem.key}
                    background={typeItem.background}
                    color={typeItem.color}
                  >
                    {typeItem.label}
                  </OgPill>
                ))}
              </div>
            ) : null}

            {metrics.length > 0 ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '24px',
                  marginTop: '12px',
                  paddingTop: '18px',
                  borderTop: `1px solid ${OG_THEME.border}`,
                }}
              >
                {metrics.map((metric) => (
                  <div
                    key={metric.label}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '4px',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        fontFamily: 'Nunito',
                        fontSize: '14px',
                        fontWeight: 700,
                        color: OG_THEME.textMuted,
                      }}
                    >
                      {metric.label}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        fontFamily: 'Nunito',
                        fontSize: '28px',
                        fontWeight: 800,
                        color: OG_THEME.text,
                        lineHeight: 1.1,
                      }}
                    >
                      {metric.value}
                    </div>
                  </div>
                ))}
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
      ...(includeCacheHeaders ? { headers: PUBLIC_OG_CACHE_HEADERS } : {}),
    },
  );
}
