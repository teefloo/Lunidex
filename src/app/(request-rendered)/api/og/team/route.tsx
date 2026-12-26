import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';

import type { TypeRelations } from '@/lib/api';
import { getPokemonDetailCached, getTypeRelationsCached } from '@/lib/api/server-cache';
import { getPokemonDisplayName } from '@/lib/form-names';
import { isSupportedLanguage, type SupportedLanguage } from '@/lib/languages';
import { loadTrustedOgImageDataUrl } from '@/lib/og/assets';
import { getOgBrandMarkDataUrl } from '@/lib/og/brand-mark';
import { PUBLIC_OG_CACHE_HEADERS } from '@/lib/og/cache';
import { OgFrame, OgPill } from '@/lib/og/components';
import { loadOgFonts } from '@/lib/og/fonts';
import { optimizeOgImageResponse } from '@/lib/og/optimize-png';
import {
  getTypeBadgeTextColor,
  OG_SIZE,
  OG_THEME,
  OG_TYPE_COLORS,
  synergyColor,
} from '@/lib/og/theme';
import { getServerTForLanguage } from '@/lib/server-i18n';
import { SITE_URL } from '@/lib/site';
import { analyzeTeam, calculateSynergyScore } from '@/lib/team-analysis';
import type { PokemonDetail } from '@/types/pokemon';

export const runtime = 'nodejs';

const MAX_TEAM_QUERY_LENGTH = 128;
const MAX_POKEMON_ID = 1025;

// Accepts `?code=25-6-9` and `?ids=25,6,9`.
function parseTeamIds(raw: string | null): number[] {
  if (!raw || raw.length > MAX_TEAM_QUERY_LENGTH) return [];
  return raw
    .split(/[-,]/)
    .map((value) => value.trim())
    .filter((value) => /^\d{1,4}$/.test(value))
    .map((value) => Number(value))
    .filter((id) => Number.isInteger(id) && id > 0 && id <= MAX_POKEMON_ID)
    .slice(0, 6);
}

function spriteUrl(pokemon: PokemonDetail): string {
  return (
    pokemon.sprites?.front_default
    || pokemon.sprites?.other?.['official-artwork']?.front_default
    || ''
  );
}

function synergyBackground(score: number): string {
  if (score > 70) return OG_THEME.positiveSoft;
  if (score > 40) return OG_THEME.warningSoft;
  return OG_THEME.negativeSoft;
}

function synergyBorder(score: number): string {
  if (score > 70) return OG_THEME.positiveBorder;
  if (score > 40) return OG_THEME.warningBorder;
  return OG_THEME.negativeBorder;
}

export async function GET(request: NextRequest): Promise<Response> {
  const search = request.nextUrl.searchParams;
  const ids = parseTeamIds(search.get('code') ?? search.get('ids'));
  const langParam = search.get('lang') ?? 'en';
  const lang: SupportedLanguage = isSupportedLanguage(langParam) ? langParam : 'en';
  const t = getServerTForLanguage(lang);

  const team = (
    await Promise.all(ids.map((id) => getPokemonDetailCached(String(id)).catch(() => null)))
  ).filter((pokemon): pokemon is PokemonDetail => pokemon !== null);

  const teamTypes = [...new Set(team.flatMap((pokemon) => pokemon.types.map((ty) => ty.type.name)))];
  const relationEntries = await Promise.all(
    teamTypes.map(async (typeName) => {
      try {
        return [typeName, await getTypeRelationsCached(typeName)] as const;
      } catch {
        return null;
      }
    }),
  );
  const relations: Record<string, TypeRelations> = {};
  for (const entry of relationEntries) {
    if (entry) relations[entry[0]] = entry[1];
  }

  const analysis = team.length > 0 ? analyzeTeam(team, relations) : null;
  const synergy = analysis ? calculateSynergyScore(team, analysis) : 0;
  const coveredTypes = analysis ? [...analysis.typeCoverage] : [];

  const slots = Array.from({ length: 6 }, (_, index) => team[index] ?? null);
  const [brandMarkSrc, spriteDataUrls] = await Promise.all([
    getOgBrandMarkDataUrl(),
    Promise.all(
      slots.map((pokemon) =>
        pokemon ? loadTrustedOgImageDataUrl(spriteUrl(pokemon)) : Promise.resolve(''),
      ),
    ),
  ]);

  const title = t('team.title', { defaultValue: 'Team Builder' });
  const synergyLabel = t('team.synergy', { defaultValue: 'Synergy' });
  const coverageLabel = t('team.type_coverage', { defaultValue: 'Type coverage' });
  const emptyLabel = t('team.no_pokemon', { defaultValue: 'No Pokémon selected' });
  const typeLabels = coveredTypes.map((ty) => ({
    key: ty,
    label: t(`types.${ty}`, { defaultValue: ty.charAt(0).toUpperCase() + ty.slice(1) }),
    background: OG_TYPE_COLORS[ty] ?? OG_THEME.primarySoft,
    color: getTypeBadgeTextColor(ty),
  }));
  const host = new URL(SITE_URL).host;

  const subsetText = [
    'Lunidex',
    title,
    synergyLabel,
    coverageLabel,
    emptyLabel,
    String(synergy),
    `${coveredTypes.length}/18`,
    host,
    ...typeLabels.map((ty) => ty.label),
  ].join(' ');
  const fonts = await loadOgFonts(lang, subsetText);

  const frameAccent = team.length > 0 ? synergyColor(synergy) : OG_THEME.primarySolid;

  const image = new ImageResponse(
    (
      <OgFrame
        brandMarkSrc={brandMarkSrc}
        accentColor={frameAccent}
        footerLeft={team.length > 0 ? `${coverageLabel} · ${coveredTypes.length}/18` : emptyLabel}
        host={host}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            flex: 1,
            gap: '28px',
          }}
        >
          {/* Title & Synergy row */}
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
                fontSize: '46px',
                fontWeight: 800,
                letterSpacing: '-0.02em',
                color: OG_THEME.text,
              }}
            >
              {title}
            </div>

            {team.length > 0 ? (
              <OgPill
                background={synergyBackground(synergy)}
                color={synergyColor(synergy)}
                borderColor={synergyBorder(synergy)}
              >
                {synergyLabel}: {synergy}/100
              </OgPill>
            ) : null}
          </div>

          {/* 6-slot dark glass specimen strip */}
          <div style={{ display: 'flex', gap: '14px' }}>
            {slots.map((pokemon, index) => {
              const spriteSrc = spriteDataUrls[index];
              const primaryType = pokemon?.types?.[0]?.type?.name ?? '';
              const topBarColor = primaryType
                ? (OG_TYPE_COLORS[primaryType] ?? OG_THEME.primarySolid)
                : 'transparent';
              const pokemonLabel = pokemon
                ? getPokemonDisplayName({
                  name: pokemon.name,
                  baseLocalizedName: pokemon.species.name,
                  baseSpeciesName: pokemon.species.name,
                  lang,
                })
                : '';

              return (
                <div
                  key={index}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    flex: 1,
                    height: '184px',
                    borderRadius: '16px',
                    background: OG_THEME.surface,
                    border: `1px solid ${OG_THEME.border}`,
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      width: '100%',
                      height: '4px',
                      background: topBarColor,
                    }}
                  />
                  <div
                    style={{
                      display: 'flex',
                      flex: 1,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {pokemon && spriteSrc ? (
                      // eslint-disable-next-line @next/next/no-img-element -- satori requires a raw img element.
                      <img
                        src={spriteSrc}
                        alt={pokemonLabel}
                        width={136}
                        height={136}
                        style={{ objectFit: 'contain' }}
                      />
                    ) : (
                      <div
                        style={{
                          display: 'flex',
                          fontFamily: 'Nunito',
                          fontSize: '36px',
                          fontWeight: 800,
                          color: OG_THEME.borderStrong,
                        }}
                      >
                        +
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Covered types */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '16px',
              paddingTop: '14px',
              borderTop: `1px solid ${OG_THEME.border}`,
            }}
          >
            {team.length > 0 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {typeLabels.slice(0, 12).map((ty) => (
                  <OgPill
                    key={ty.key}
                    size="sm"
                    background={ty.background}
                    color={ty.color}
                    borderColor="rgba(255, 255, 255, 0.14)"
                  >
                    {ty.label}
                  </OgPill>
                ))}
                {typeLabels.length > 12 ? (
                  <OgPill
                    size="sm"
                    background={OG_THEME.surface}
                    color={OG_THEME.textSecondary}
                    borderColor={OG_THEME.border}
                  >
                    +{typeLabels.length - 12}
                  </OgPill>
                ) : null}
              </div>
            ) : (
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Nunito',
                  fontSize: '21px',
                  fontWeight: 600,
                  color: OG_THEME.textMuted,
                }}
              >
                {emptyLabel}
              </div>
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
