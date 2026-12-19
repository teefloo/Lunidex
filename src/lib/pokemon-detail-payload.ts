import { getPokemonApiLanguageCode, type SupportedLanguage } from './languages';
import type { PokemonDetail, PokemonSpecies } from '@/types/pokemon';

type SpriteVersionEntry = {
  front_default: string | null;
  back_default: string | null;
  front_shiny: string | null;
  back_shiny: string | null;
};

/**
 * Trim a raw PokéAPI `/pokemon-species/{name}` response to only the fields
 * consumed by `PokemonDetailClient` and its child components, keeping only the
 * active locale (and PokéAPI BCP-47 alias) plus the English fallback for
 * `flavor_text_entries`, `genera`, and `names`.
 *
 * Non-mutating: safe to call on objects stored in the server request cache.
 */
export function trimSpeciesForDetailClient(
  species: PokemonSpecies | null,
  lang: SupportedLanguage,
): PokemonSpecies | null {
  if (!species) return null;

  const pokemonLangCode = getPokemonApiLanguageCode(lang);
  const allowedLanguages = new Set<string>([lang, pokemonLangCode, 'en']);

  const seenFlavorLanguages = new Set<string>();
  const flavor_text_entries: PokemonSpecies['flavor_text_entries'] = [];
  for (const entry of species.flavor_text_entries ?? []) {
    const entryLang = entry.language?.name;
    if (!entryLang || !allowedLanguages.has(entryLang) || seenFlavorLanguages.has(entryLang)) {
      continue;
    }
    seenFlavorLanguages.add(entryLang);
    flavor_text_entries.push({
      flavor_text: entry.flavor_text,
      language: { name: entryLang },
    });
  }

  const genera: PokemonSpecies['genera'] = (species.genera ?? [])
    .filter((entry) => entry.language?.name && allowedLanguages.has(entry.language.name))
    .map((entry) => ({
      genus: entry.genus,
      language: { name: entry.language.name },
    }));

  const names: PokemonSpecies['names'] = (species.names ?? [])
    .filter((entry) => entry.language?.name && allowedLanguages.has(entry.language.name))
    .map((entry) => ({
      name: entry.name,
      language: { name: entry.language.name },
    }));

  return {
    flavor_text_entries,
    genera,
    names,
    color: { name: species.color.name },
    habitat: species.habitat ? { name: species.habitat.name } : null,
    is_legendary: species.is_legendary,
    is_mythical: species.is_mythical,
    egg_groups: (species.egg_groups ?? []).map((group) => ({
      name: group.name,
      url: '',
    })),
    gender_rate: species.gender_rate,
    capture_rate: species.capture_rate,
    base_happiness: species.base_happiness,
    growth_rate: { name: species.growth_rate.name, url: '' },
    evolution_chain: { url: species.evolution_chain.url },
    // EvolutionChain parses the alternate form ID from `variety.pokemon.url`.
    varieties: (species.varieties ?? []).map((variety) => ({
      is_default: variety.is_default,
      pokemon: {
        name: variety.pokemon.name,
        url: variety.pokemon.url,
      },
    })),
  };
}

/**
 * Trim a raw PokéAPI `/pokemon/{name}` response to only the fields consumed by
 * `PokemonDetailClient` and its child components (`SpriteGallery`,
 * `AdvancedInfo`, `HeightComparison`, `PokemonBuilds`, `CompetitiveMeta`).
 *
 * - Strips untyped raw PokéAPI fields (`past_values`, `past_abilities`, etc.).
 * - Keeps all visible `sprites.versions` URLs (`front_default`, `back_default`,
 *   `front_shiny`, `back_shiny`) while dropping unused keys (`animated`,
 *   female/gray/transparent variants) and empty version entries.
 * - Keeps `game_indices`, `held_items`, `forms`, `cries`, `stats`, `abilities`,
 *   `types` so no visible UI content is dropped.
 * - Keeps all `moves` in their original order (`PokemonBuilds`) and retains at
 *   most the first `level-up` detail per move (`CompetitiveMeta` Showdown export).
 *
 * Non-mutating: safe to call on objects stored in the server request cache.
 */
export function trimPokemonForDetailClient(pokemon: PokemonDetail): PokemonDetail {
  const rawVersions = pokemon.sprites.versions;
  let trimmedVersions: Record<string, Record<string, SpriteVersionEntry>> | undefined;

  if (rawVersions) {
    const generations: Record<string, Record<string, SpriteVersionEntry>> = {};
    for (const [genKey, genVersions] of Object.entries(rawVersions)) {
      if (!genVersions || typeof genVersions !== 'object') continue;
      const versions: Record<string, SpriteVersionEntry> = {};
      for (const [versionKey, spriteSet] of Object.entries(genVersions)) {
        if (!spriteSet || typeof spriteSet !== 'object') continue;
        const entry: SpriteVersionEntry = {
          front_default: spriteSet.front_default ?? null,
          back_default: spriteSet.back_default ?? null,
          front_shiny: spriteSet.front_shiny ?? null,
          back_shiny: spriteSet.back_shiny ?? null,
        };
        if (entry.front_default || entry.back_default || entry.front_shiny || entry.back_shiny) {
          versions[versionKey] = entry;
        }
      }
      if (Object.keys(versions).length > 0) {
        generations[genKey] = versions;
      }
    }
    if (Object.keys(generations).length > 0) {
      trimmedVersions = generations;
    }
  }

  const officialArtwork = pokemon.sprites.other?.['official-artwork'];
  const dreamWorld = pokemon.sprites.other?.dream_world;
  const home = pokemon.sprites.other?.home;
  const showdown = pokemon.sprites.other?.showdown;

  return {
    id: pokemon.id,
    name: pokemon.name,
    order: pokemon.order,
    is_default: pokemon.is_default,
    weight: pokemon.weight,
    height: pokemon.height,
    base_experience: pokemon.base_experience,
    species: {
      name: pokemon.species.name,
      url: '',
    },
    sprites: {
      front_default: pokemon.sprites.front_default,
      back_default: pokemon.sprites.back_default,
      front_shiny: pokemon.sprites.front_shiny,
      back_shiny: pokemon.sprites.back_shiny,
      other: {
        'official-artwork': {
          front_default: officialArtwork?.front_default ?? '',
          front_shiny: officialArtwork?.front_shiny ?? '',
        },
        ...(dreamWorld ? { dream_world: { front_default: dreamWorld.front_default ?? null } } : {}),
        ...(home
          ? {
              home: {
                front_default: home.front_default ?? null,
                front_shiny: home.front_shiny ?? null,
              },
            }
          : {}),
        showdown: {
          front_default: showdown?.front_default ?? '',
          back_default: showdown?.back_default ?? '',
        },
      },
      ...(trimmedVersions ? { versions: trimmedVersions } : {}),
    },
    types: (pokemon.types ?? []).map((entry) => ({
      slot: entry.slot,
      type: { name: entry.type.name, url: '' },
    })),
    stats: (pokemon.stats ?? []).map((entry) => ({
      base_stat: entry.base_stat,
      effort: entry.effort,
      stat: { name: entry.stat.name, url: '' },
    })),
    abilities: (pokemon.abilities ?? []).map((entry) => ({
      ability: { name: entry.ability.name, url: '' },
      is_hidden: entry.is_hidden,
      slot: entry.slot,
    })),
    moves: (pokemon.moves ?? []).map((entry) => {
      const firstLevelUp = entry.version_group_details?.find(
        (detail) => detail.move_learn_method?.name === 'level-up',
      );
      return {
        move: { name: entry.move.name, url: '' },
        version_group_details: firstLevelUp
          ? [
              {
                level_learned_at: firstLevelUp.level_learned_at,
                move_learn_method: { name: 'level-up', url: '' },
                version_group: { name: '', url: '' },
              },
            ]
          : [],
      };
    }),
    game_indices: (pokemon.game_indices ?? []).map((entry) => ({
      game_index: entry.game_index,
      version: { name: entry.version.name, url: '' },
    })),
    held_items: (pokemon.held_items ?? []).map((entry) => ({
      item: { name: entry.item.name, url: '' },
      version_details: (entry.version_details ?? []).map((detail) => ({
        rarity: detail.rarity,
        version: { name: detail.version.name, url: '' },
      })),
    })),
    cries: {
      latest: pokemon.cries?.latest ?? '',
      legacy: pokemon.cries?.legacy ?? '',
    },
    forms: (pokemon.forms ?? []).map((form) => ({
      name: form.name,
      url: '',
    })),
  };
}
