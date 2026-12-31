import Image from 'next/image';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { Sparkles, BrainCircuit } from 'lucide-react';
import { getServerTForLanguage } from '@/lib/server-i18n';
import { getPokemonDetailCached, getPokemonSpeciesCached, getLocalizedPokemonDataCached } from '@/lib/api/server-cache';
import { getPokemonApiLanguageCode, languageToPokemonLanguageId, type SupportedLanguage } from '@/lib/languages';
import { TYPE_COLORS } from '@/types/pokemon';
import { getBaseSpeciesName, getPokemonDisplayName } from '@/lib/form-names';
import { localeHref } from '@/lib/seo';

const NATIONAL_DEX_SIZE = 1025;

function dailyPokemonId(size: number): number {
  const now = new Date();
  const startOfYear = Date.UTC(now.getUTCFullYear(), 0, 0);
  const dayOfYear = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - startOfYear) / 86400000);
  return (dayOfYear % size) + 1;
}

export default async function PokemonOfTheDay({ lang }: { lang: SupportedLanguage }) {
  const t = getServerTForLanguage(lang);
  const speciesLangCode = getPokemonApiLanguageCode(lang);
  const langId = languageToPokemonLanguageId[lang];

  const id = dailyPokemonId(NATIONAL_DEX_SIZE);
  const name = String(id);

  let pokemon;
  let species;
  let localized;
  try {
    [pokemon, species] = await Promise.all([
      getPokemonDetailCached(name),
      getPokemonSpeciesCached(getBaseSpeciesName(name)),
    ]);
    localized = await getLocalizedPokemonDataCached(pokemon.species.name, langId).catch(() => null);
  } catch {
    return null;
  }

  const baseLocalizedName = localized?.pokemon_v2_pokemonspeciesnames?.[0]?.name
    || species?.names?.find((n) => n.language.name === speciesLangCode)?.name
    || species?.names?.find((n) => n.language.name === 'en')?.name
    || getBaseSpeciesName(pokemon.name);
  const displayName = getPokemonDisplayName({
    name: pokemon.name,
    baseLocalizedName,
    baseSpeciesName: pokemon.species.name,
    lang,
  });

  const artwork = pokemon.sprites.other?.['official-artwork']?.front_default || pokemon.sprites.front_default;
  const mainType = pokemon.types[0]?.type.name;
  const color = mainType ? TYPE_COLORS[mainType] : '#A8A77A';

  return (
    <section className="mx-auto w-full max-w-6xl px-5 md:px-8 mb-8">
      <div
        className="pokedex-daily-card relative overflow-hidden rounded-[var(--radius-surface)] border border-border bg-card p-5 md:p-6 flex items-center gap-5 md:gap-8"
        style={{ '--pokemon-type': color } as CSSProperties}
      >
        <div className="pokedex-daily-card__line absolute inset-x-0 top-0 h-1" />

        <Link
          href={localeHref(`/pokemon/${pokemon.name}`, lang)}
          className="pokedex-daily-card__art relative shrink-0 h-24 w-24 md:h-32 md:w-32 group rounded-[var(--radius-control)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {artwork && (
            <Image
              src={artwork}
              alt={displayName}
              width={128}
              height={128}
              className="h-full w-full object-contain transition-transform duration-300 group-hover:scale-110"
              unoptimized
            />
          )}
        </Link>

        <div className="pokedex-daily-card__content min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-primary">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            {t('pokedex_page.pokemon_of_the_day', { defaultValue: 'Pokémon of the Day' })}
          </p>
          <Link
            href={localeHref(`/pokemon/${pokemon.name}`, lang)}
            className="mt-1 inline-flex min-h-11 items-center rounded-[var(--radius-control)] text-2xl md:text-3xl font-bold tracking-tight text-foreground hover:text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {displayName}
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {pokemon.types.map((typeItem) => (
              <span
                key={typeItem.type.name}
                className="rounded-[var(--radius-control)] px-2.5 py-0.5 text-xs font-semibold text-white"
                style={{ backgroundColor: TYPE_COLORS[typeItem.type.name] || '#6B7280' }}
              >
                {t(`types.${typeItem.type.name}`, { defaultValue: typeItem.type.name })}
              </span>
            ))}
            <Link
              href={localeHref('/quiz', lang)}
              className="ml-1 inline-flex min-h-11 items-center gap-1.5 rounded-[var(--radius-control)] border border-border/60 bg-background/40 px-3 text-xs font-semibold text-foreground/70 transition-colors hover:border-primary/40 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <BrainCircuit className="h-3.5 w-3.5" aria-hidden="true" />
              {t('pokedex_page.play_daily_quiz', { defaultValue: 'Play the daily quiz' })}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
