import { describe, expect, it } from 'vitest';
import type { PokemonDetail, PokemonSpecies } from '@/types/pokemon';
import { trimPokemonForDetailClient, trimSpeciesForDetailClient } from './pokemon-detail-payload';

function createRawSpecies(): PokemonSpecies & Record<string, unknown> {
  return {
    flavor_text_entries: [
      { flavor_text: 'EN first flavor', language: { name: 'en' }, version: { name: 'red', url: 'https://pokeapi.co/api/v2/version/1/' } } as never,
      { flavor_text: 'EN second flavor', language: { name: 'en' }, version: { name: 'blue', url: 'https://pokeapi.co/api/v2/version/2/' } } as never,
      { flavor_text: 'FR first flavor', language: { name: 'fr' }, version: { name: 'red', url: 'https://pokeapi.co/api/v2/version/1/' } } as never,
      { flavor_text: 'FR second flavor', language: { name: 'fr' }, version: { name: 'x', url: 'https://pokeapi.co/api/v2/version/23/' } } as never,
      { flavor_text: 'DE flavor', language: { name: 'de' }, version: { name: 'red', url: 'https://pokeapi.co/api/v2/version/1/' } } as never,
      { flavor_text: 'JA flavor', language: { name: 'ja' }, version: { name: 'red', url: 'https://pokeapi.co/api/v2/version/1/' } } as never,
      { flavor_text: 'KO flavor', language: { name: 'ko' }, version: { name: 'red', url: 'https://pokeapi.co/api/v2/version/1/' } } as never,
      { flavor_text: 'ZH-HANS flavor', language: { name: 'zh-Hans' }, version: { name: 'sun', url: 'https://pokeapi.co/api/v2/version/27/' } } as never,
      { flavor_text: 'ZH-HANT flavor', language: { name: 'zh-Hant' }, version: { name: 'sun', url: 'https://pokeapi.co/api/v2/version/27/' } } as never,
    ],
    genera: [
      { genus: 'Mouse Pokémon', language: { name: 'en' } },
      { genus: 'Pokémon Souris', language: { name: 'fr' } },
      { genus: 'Maus-Pokémon', language: { name: 'de' } },
      { genus: '鼠宝可梦', language: { name: 'zh-Hans' } },
    ],
    names: [
      { name: 'Pikachu', language: { name: 'en' } },
      { name: 'Pikachu', language: { name: 'fr' } },
      { name: 'ピカチュウ', language: { name: 'ja' } },
      { name: '皮卡丘', language: { name: 'zh-Hans' } },
    ],
    color: { name: 'yellow', url: 'https://pokeapi.co/api/v2/pokemon-color/10/' } as never,
    habitat: { name: 'forest', url: 'https://pokeapi.co/api/v2/pokemon-habitat/2/' } as never,
    is_legendary: false,
    is_mythical: false,
    egg_groups: [
      { name: 'ground', url: 'https://pokeapi.co/api/v2/egg-group/5/' },
      { name: 'fairy', url: 'https://pokeapi.co/api/v2/egg-group/6/' },
    ],
    gender_rate: 4,
    capture_rate: 190,
    base_happiness: 50,
    growth_rate: { name: 'medium', url: 'https://pokeapi.co/api/v2/growth-rate/2/' },
    evolution_chain: { url: 'https://pokeapi.co/api/v2/evolution-chain/10/' },
    varieties: [
      { is_default: true, pokemon: { name: 'pikachu', url: 'https://pokeapi.co/api/v2/pokemon/25/' } },
      { is_default: false, pokemon: { name: 'pikachu-gmax', url: 'https://pokeapi.co/api/v2/pokemon/10199/' } },
    ],
    // Extra raw PokéAPI fields not declared on PokemonSpecies
    pokedex_numbers: Array.from({ length: 20 }, (_, i) => ({
      entry_number: i + 1,
      pokedex: { name: `dex-${i}`, url: `https://pokeapi.co/api/v2/pokedex/${i}/` },
    })),
    form_descriptions: [{ description: 'Huge unused description', language: { name: 'en' } }],
    pal_park_encounters: [{ area: { name: 'forest' }, base_score: 80, rate: 10 }],
  };
}

function createRawPokemon(): PokemonDetail & Record<string, unknown> {
  return {
    id: 25,
    name: 'pikachu',
    order: 35,
    is_default: true,
    weight: 60,
    height: 4,
    base_experience: 112,
    species: { name: 'pikachu', url: 'https://pokeapi.co/api/v2/pokemon-species/25/' },
    sprites: {
      front_default: 'https://img/front.png',
      back_default: 'https://img/back.png',
      front_shiny: 'https://img/front-shiny.png',
      back_shiny: 'https://img/back-shiny.png',
      front_female: 'https://img/front-female.png',
      other: {
        'official-artwork': {
          front_default: 'https://img/artwork.png',
          front_shiny: 'https://img/artwork-shiny.png',
        },
        dream_world: {
          front_default: 'https://img/dream.svg',
          front_female: null,
        } as never,
        home: {
          front_default: 'https://img/home.png',
          front_shiny: 'https://img/home-shiny.png',
          front_female: 'https://img/home-female.png',
        } as never,
        showdown: {
          front_default: 'https://img/showdown-front.gif',
          back_default: 'https://img/showdown-back.gif',
          front_shiny: 'https://img/showdown-front-shiny.gif',
        } as never,
      },
      versions: {
        'generation-i': {
          'red-blue': {
            front_default: 'https://img/rb-front.png',
            back_default: 'https://img/rb-back.png',
            front_shiny: null,
            back_shiny: null,
            front_gray: 'https://img/rb-front-gray.png',
            front_transparent: 'https://img/rb-front-trans.png',
          } as never,
        },
        'generation-v': {
          'black-white': {
            front_default: 'https://img/bw-front.png',
            back_default: 'https://img/bw-back.png',
            front_shiny: 'https://img/bw-front-shiny.png',
            back_shiny: 'https://img/bw-back-shiny.png',
            animated: {
              front_default: 'https://img/bw-anim-front.gif',
              back_default: 'https://img/bw-anim-back.gif',
            },
          } as never,
        },
        'generation-ix': {
          'scarlet-violet': {
            front_default: null,
            back_default: null,
            front_shiny: null,
            back_shiny: null,
          },
        },
      },
    } as never,
    types: [{ slot: 1, type: { name: 'electric', url: 'https://pokeapi.co/api/v2/type/13/' } }],
    stats: [
      { base_stat: 35, effort: 0, stat: { name: 'hp', url: 'https://pokeapi.co/api/v2/stat/1/' } },
      { base_stat: 55, effort: 0, stat: { name: 'attack', url: 'https://pokeapi.co/api/v2/stat/2/' } },
    ],
    abilities: [
      { ability: { name: 'static', url: 'https://pokeapi.co/api/v2/ability/9/' }, is_hidden: false, slot: 1 },
      { ability: { name: 'lightning-rod', url: 'https://pokeapi.co/api/v2/ability/31/' }, is_hidden: true, slot: 3 },
    ],
    moves: [
      {
        move: { name: 'thunder-shock', url: 'https://pokeapi.co/api/v2/move/84/' },
        version_group_details: [
          {
            level_learned_at: 0,
            move_learn_method: { name: 'machine', url: 'https://pokeapi.co/api/v2/move-learn-method/4/' },
            version_group: { name: 'scarlet-violet', url: 'https://pokeapi.co/api/v2/version-group/25/' },
          },
          {
            level_learned_at: 1,
            move_learn_method: { name: 'level-up', url: 'https://pokeapi.co/api/v2/move-learn-method/1/' },
            version_group: { name: 'red-blue', url: 'https://pokeapi.co/api/v2/version-group/1/' },
          },
          {
            level_learned_at: 5,
            move_learn_method: { name: 'level-up', url: 'https://pokeapi.co/api/v2/move-learn-method/1/' },
            version_group: { name: 'gold-silver', url: 'https://pokeapi.co/api/v2/version-group/3/' },
          },
        ],
      },
      {
        move: { name: 'mega-punch', url: 'https://pokeapi.co/api/v2/move/5/' },
        version_group_details: [
          {
            level_learned_at: 0,
            move_learn_method: { name: 'machine', url: 'https://pokeapi.co/api/v2/move-learn-method/4/' },
            version_group: { name: 'sword-shield', url: 'https://pokeapi.co/api/v2/version-group/20/' },
          },
        ],
      },
    ],
    game_indices: [
      { game_index: 84, version: { name: 'red', url: 'https://pokeapi.co/api/v2/version/1/' } },
    ],
    held_items: [
      {
        item: { name: 'light-ball', url: 'https://pokeapi.co/api/v2/item/213/' },
        version_details: [{ rarity: 5, version: { name: 'ruby', url: 'https://pokeapi.co/api/v2/version/7/' } }],
      },
    ],
    cries: { latest: 'https://cries/25.ogg', legacy: 'https://cries/legacy/25.ogg' },
    forms: [{ name: 'pikachu', url: 'https://pokeapi.co/api/v2/pokemon-form/25/' }],
    // Extra raw PokéAPI fields not declared on PokemonDetail
    past_values: [],
    past_abilities: [{ abilities: [] }],
    location_area_encounters: 'https://pokeapi.co/api/v2/pokemon/25/encounters',
  };
}

describe('trimSpeciesForDetailClient', () => {
  it('returns null when species is null', () => {
    expect(trimSpeciesForDetailClient(null, 'fr')).toBeNull();
  });

  it('keeps only the first flavor text for the active locale and English fallback', () => {
    const raw = createRawSpecies();
    const trimmed = trimSpeciesForDetailClient(raw, 'fr');

    expect(trimmed).not.toBeNull();
    expect(trimmed!.flavor_text_entries).toEqual([
      { flavor_text: 'EN first flavor', language: { name: 'en' } },
      { flavor_text: 'FR first flavor', language: { name: 'fr' } },
    ]);
    expect(trimmed!.genera).toEqual([
      { genus: 'Mouse Pokémon', language: { name: 'en' } },
      { genus: 'Pokémon Souris', language: { name: 'fr' } },
    ]);
    expect(trimmed!.names).toEqual([
      { name: 'Pikachu', language: { name: 'en' } },
      { name: 'Pikachu', language: { name: 'fr' } },
    ]);
    // Untyped raw PokéAPI fields are stripped
    expect(trimmed).not.toHaveProperty('pokedex_numbers');
    expect(trimmed).not.toHaveProperty('form_descriptions');
    expect(trimmed).not.toHaveProperty('pal_park_encounters');
    // Required fields for EvolutionChain are preserved
    expect(trimmed!.evolution_chain).toEqual({ url: 'https://pokeapi.co/api/v2/evolution-chain/10/' });
    expect(trimmed!.varieties).toEqual([
      { is_default: true, pokemon: { name: 'pikachu', url: 'https://pokeapi.co/api/v2/pokemon/25/' } },
      { is_default: false, pokemon: { name: 'pikachu-gmax', url: 'https://pokeapi.co/api/v2/pokemon/10199/' } },
    ]);
    // Original object is not mutated
    expect(raw.flavor_text_entries).toHaveLength(9);
  });

  it('maps PokéAPI BCP-47 language codes for Chinese (zh -> zh-Hans)', () => {
    const trimmed = trimSpeciesForDetailClient(createRawSpecies(), 'zh');

    expect(trimmed!.flavor_text_entries).toEqual([
      { flavor_text: 'EN first flavor', language: { name: 'en' } },
      { flavor_text: 'ZH-HANS flavor', language: { name: 'zh-Hans' } },
    ]);
    expect(trimmed!.names.map((n) => n.language.name)).toEqual(['en', 'zh-Hans']);
    expect(trimmed!.genera.map((g) => g.language.name)).toEqual(['en', 'zh-Hans']);
  });
});

describe('trimPokemonForDetailClient', () => {
  it('preserves required sprites, game_indices, held_items, and trims unused raw fields', () => {
    const raw = createRawPokemon();
    const trimmed = trimPokemonForDetailClient(raw);

    // Untyped raw PokéAPI fields stripped
    expect(trimmed).not.toHaveProperty('past_abilities');
    expect(trimmed).not.toHaveProperty('location_area_encounters');
    expect(trimmed.sprites).not.toHaveProperty('front_female');

    // Visible sprites.versions kept without animated/gray/transparent variants
    expect(trimmed.sprites.versions).toEqual({
      'generation-i': {
        'red-blue': {
          front_default: 'https://img/rb-front.png',
          back_default: 'https://img/rb-back.png',
          front_shiny: null,
          back_shiny: null,
        },
      },
      'generation-v': {
        'black-white': {
          front_default: 'https://img/bw-front.png',
          back_default: 'https://img/bw-back.png',
          front_shiny: 'https://img/bw-front-shiny.png',
          back_shiny: 'https://img/bw-back-shiny.png',
        },
      },
    });
    // Empty generation-ix version dropped
    expect(trimmed.sprites.versions).not.toHaveProperty('generation-ix');

    // Required UI arrays preserved
    expect(trimmed.game_indices).toEqual([{ game_index: 84, version: { name: 'red', url: '' } }]);
    expect(trimmed.held_items).toEqual([
      { item: { name: 'light-ball', url: '' }, version_details: [{ rarity: 5, version: { name: 'ruby', url: '' } }] },
    ]);
    expect(trimmed.cries).toEqual(raw.cries);
    expect(trimmed.forms).toEqual([{ name: 'pikachu', url: '' }]);

    // Moves keep original order and at most the first level-up entry
    expect(trimmed.moves).toEqual([
      {
        move: { name: 'thunder-shock', url: '' },
        version_group_details: [
          {
            level_learned_at: 1,
            move_learn_method: { name: 'level-up', url: '' },
            version_group: { name: '', url: '' },
          },
        ],
      },
      {
        move: { name: 'mega-punch', url: '' },
        version_group_details: [],
      },
    ]);

    // Original object is not mutated
    expect(raw.moves[0].version_group_details).toHaveLength(3);
  });

  it('reduces serialized JSON size significantly on sample data', () => {
    const rawSpecies = createRawSpecies();
    const rawPokemon = createRawPokemon();
    const before = Buffer.byteLength(JSON.stringify({ rawPokemon, rawSpecies }));
    const after = Buffer.byteLength(
      JSON.stringify({
        pokemon: trimPokemonForDetailClient(rawPokemon),
        species: trimSpeciesForDetailClient(rawSpecies, 'fr'),
      }),
    );

    expect(after).toBeLessThan(before * 0.5);
  });
});
