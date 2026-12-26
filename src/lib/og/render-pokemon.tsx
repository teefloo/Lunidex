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
  hexToRgba,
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
  const typeColor = OG_TYPE_COLORS[primaryTypeKey] ?? OG_THEME.primarySolid;
  const bst = calculateBaseStatTotal(pokemon);
  const heightMeters = typeof pokemon.height === 'number' && pokemon.height > 0
    ? `${(pokemon.height / 10).toFixed(1)} m`
    : '';
  const weightKg = typeof pokemon.weight === 'number' && pokemon.weight > 0
    ? `${(pokemon.weight / 10).toFixed(1)} kg`
    : '';

  const bstLabel = t('og.bst', { defaultValue: 'BST' });
  const heightLabel = t('og.height', { defaultValue: 'Height' });
  const weightLabel = t('og.weight', { defaultValue: 'Weight' });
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
      { maxLen: 12, size: 68 },
      { maxLen: 20, size: 56 },
      { maxLen: 30, size: 48 },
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
        accentColor={typeColor}
        watermarkText={dexNumber}
        host={host}
      >
        <div
          style={{
            display: 'flex',
            flex: 1,
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '28px',
          }}
        >
          {/* Left specimen details */}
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
                fontSize: '28px',
                fontWeight: 800,
                color: typeColor,
                letterSpacing: '0.02em',
                lineHeight: 1,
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
                    borderColor="rgba(255, 255, 255, 0.16)"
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
                  gap: '14px',
                  marginTop: '12px',
                }}
              >
                {metrics.map((metric) => (
                  <div
                    key={metric.label}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      padding: '14px 20px',
                      borderRadius: '14px',
                      background: OG_THEME.surface,
                      border: `1px solid ${OG_THEME.border}`,
                      gap: '4px',
                      minWidth: '112px',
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
                        fontSize: '26px',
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

          {/* Right floating official artwork over type-tinted radial glow */}
          <div
            style={{
              display: 'flex',
              position: 'relative',
              width: '440px',
              height: '420px',
              flexShrink: 0,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <div
              style={{
                position: 'absolute',
                top: '10px',
                left: '20px',
                width: '400px',
                height: '400px',
                display: 'flex',
                borderRadius: '999px',
                backgroundImage: `radial-gradient(circle at 50% 50%, ${hexToRgba(typeColor, 0.34)} 0%, ${hexToRgba(typeColor, 0.12)} 46%, transparent 72%)`,
              }}
            />
            {artworkSrc ? (
              // eslint-disable-next-line @next/next/no-img-element -- satori requires a raw img element.
              <img
                src={artworkSrc}
                alt={displayName}
                width={400}
                height={400}
                style={{
                  position: 'relative',
                  width: '400px',
                  height: '400px',
                  objectFit: 'contain',
                  filter: 'drop-shadow(0 24px 36px rgba(0, 0, 0, 0.55))',
                }}
              />
            ) : (
              <OgArtworkFallback
                brandMarkSrc={brandMarkSrc}
                width={300}
                height={300}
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
      ...(includeCacheHeaders ? { headers: PUBLIC_OG_CACHE_HEADERS } : {}),
    },
  );
}
