import apiClient, { REST_API_BASE } from './client';
import { getCachedData, setCachedData } from './cache';
import { PokemonDetail, PokemonForm, PokemonListResponse, PokemonSpecies, PokemonEncounter } from '@/types/pokemon';
import { reportFallback, reportHttpFailure } from '@/lib/sentry-observability';
import { isPokemonDetailResponse, normalizePokemonName } from '@/lib/pokemon-route';

export const getPokemonList = async ({ pageParam = 0 }) => {
  const cacheKey = `pokemon-list-${pageParam}`;
  const cached = await getCachedData<PokemonListResponse & { nextParam?: number }>(cacheKey);
  if (cached) return cached;

  const { data } = await apiClient.get<PokemonListResponse>(`/pokemon?offset=${pageParam}&limit=20`);
  if (!Array.isArray(data.results)) {
    reportFallback('invalid-response', {
      feature: 'pokemon',
      service: 'pokeapi',
      operation: 'pokemon-list',
    });
    throw new Error('Invalid PokéAPI list response');
  }
  
  // Extract offset from next URL if it exists
  let nextParam: number | undefined;
  if (data.next) {
    const url = new URL(data.next);
    nextParam = parseInt(url.searchParams.get('offset') || '0');
  }

  const result = { ...data, nextParam };
  await setCachedData(cacheKey, result);
  return result;
};

export const getPokemonDetail = async (name: string): Promise<PokemonDetail> => {
  const normalizedName = normalizePokemonName(name);
  if (!normalizedName) throw new Error('Invalid Pokémon name');

  const cacheKey = `pokemon-detail-${normalizedName}`;
  try {
    const { data } = await apiClient.get<PokemonDetail>(`/pokemon/${normalizedName}`);
    if (!isPokemonDetailResponse(data)) {
      reportFallback('invalid-response', {
        feature: 'pokemon',
        service: 'pokeapi',
        operation: 'pokemon-detail',
      });
      throw new Error('Invalid PokéAPI Pokémon detail response');
    }
    await setCachedData(cacheKey, data);
    return data;
  } catch (error) {
    const cached = await getCachedData<PokemonDetail>(cacheKey, true);
    if (cached) return cached;
    throw error;
  }
};

export const getPokemonSpecies = async (name: string): Promise<PokemonSpecies> => {
  const cacheKey = `pokemon-species-${name}`;
  try {
    const { data } = await apiClient.get<PokemonSpecies>(`/pokemon-species/${name}`);
    await setCachedData(cacheKey, data);
    return data;
  } catch (error) {
    const cached = await getCachedData<PokemonSpecies>(cacheKey, true);
    if (cached) return cached;
    throw error;
  }
};

export const getPokemonForm = async (name: string): Promise<PokemonForm> => {
  const cacheKey = `pokemon-form-${name}`;
  try {
    const { data } = await apiClient.get<PokemonForm>(`/pokemon-form/${name}`);
    await setCachedData(cacheKey, data);
    return data;
  } catch (error) {
    const cached = await getCachedData<PokemonForm>(cacheKey, true);
    if (cached) return cached;
    throw error;
  }
};

export const getPokemonEncounters = async (id: number): Promise<PokemonEncounter[]> => {
  const cacheKey = `pokemon-encounters-${id}`;
  try {
    const { data } = await apiClient.get<PokemonEncounter[]>(`/pokemon/${id}/encounters`);
    await setCachedData(cacheKey, data);
    return data;
  } catch (error) {
    const cached = await getCachedData<PokemonEncounter[]>(cacheKey, true);
    if (cached) return cached;
    throw error;
  }
};

export const getAllPokemonNames = async (): Promise<{ name: string; url: string }[]> => {
  const cacheKey = 'all-pokemon-names';
  const cached = await getCachedData<{ name: string; url: string }[]>(cacheKey);
  if (cached) return cached;

  try {
    const { data } = await apiClient.get<PokemonListResponse>('/pokemon?limit=2000', {
      timeout: 30000,
      'axios-retry': { retries: 3 },
    });
    await setCachedData(cacheKey, data.results);
    return data.results;
  } catch (error) {
    const stale = await getCachedData<{ name: string; url: string }[]>(cacheKey, true);
    if (stale) return stale;
    throw error;
  }
};

/** Live, no-fallback listing used to timestamp indexable sitemap source data. */
export const getAllPokemonNamesForSitemap = async (): Promise<{ name: string; url: string }[]> => {
  const { data } = await apiClient.get<PokemonListResponse>('/pokemon?limit=2000', {
    timeout: 30000,
    'axios-retry': { retries: 3 },
  });
  if (!Array.isArray(data.results)) throw new Error('Invalid PokéAPI Pokémon name list response');
  return data.results.filter((entry) => (
    typeof entry?.name === 'string' && entry.name.length > 0 && typeof entry.url === 'string'
  ));
};

type NamedResource = 'move' | 'ability' | 'item';

async function getAllNamedResourceNames(
  resource: NamedResource,
  limit: number,
  options: { noStore?: boolean } = {},
): Promise<string[]> {
  const route = `/${resource}`;
  let status: number | undefined;
  try {
    const response = await fetch(`${REST_API_BASE}/${resource}?limit=${limit}`, options.noStore
      ? { cache: 'no-store' }
      : { next: { revalidate: 3600 } });
    status = response.status;
    if (!response.ok) {
      reportHttpFailure(new Error('PokéAPI name list request failed'), {
        feature: resource,
        service: 'pokeapi',
        route,
        method: 'GET',
        status,
        operation: 'name-list',
      });
      throw new Error('PokéAPI name list request failed');
    }

    const data = await response.json() as {
      results?: { name?: unknown }[];
    };

    if (!Array.isArray(data.results)) {
      reportFallback('invalid-response', {
        feature: resource,
        service: 'pokeapi',
        route,
        operation: 'name-list',
      });
      return [];
    }

    const names = data.results.flatMap((entry) => typeof entry.name === 'string' && entry.name ? [entry.name] : []);
    if (names.length === 0) {
      reportFallback('empty-required-list', {
        feature: resource,
        service: 'pokeapi',
        route,
        operation: 'name-list',
      });
    }
    return names;
  } catch (error) {
    reportHttpFailure(error, {
      feature: resource,
      service: 'pokeapi',
      route,
      method: 'GET',
      status,
      operation: 'name-list',
    });
    throw error;
  }
}

/** Lightweight name listings used by server-side discovery surfaces such as the sitemap. */
export const getAllMoveNames = () => getAllNamedResourceNames('move', 2000);
export const getAllAbilityNames = () => getAllNamedResourceNames('ability', 1000);
export const getAllItemNames = () => getAllNamedResourceNames('item', 2000);
export const getAllMoveNamesForSitemap = () => getAllNamedResourceNames('move', 2000, { noStore: true });
export const getAllAbilityNamesForSitemap = () => getAllNamedResourceNames('ability', 1000, { noStore: true });
export const getAllItemNamesForSitemap = () => getAllNamedResourceNames('item', 2000, { noStore: true });

export const getPokemonByGeneration = async (id: string): Promise<{ name: string; url: string }[]> => {
  const cacheKey = `gen-pokemon-${id}`;
  const cached = await getCachedData<{ name: string; url: string }[]>(cacheKey);
  if (cached) return cached;

  const { data } = await apiClient.get<{ pokemon_species: { name: string; url: string }[] }>(`/generation/${id}`);
  const results = data.pokemon_species;
  await setCachedData(cacheKey, results);
  return results;
};

export const getPokemonByType = async (type: string): Promise<{ name: string; url: string }[]> => {
  const cacheKey = `type-pokemon-${type}`;
  const cached = await getCachedData<{ name: string; url: string }[]>(cacheKey);
  if (cached) return cached;

  const { data } = await apiClient.get<{ pokemon: { pokemon: { name: string; url: string } }[] }>(`/type/${type}`);
  const results = data.pokemon.map((p) => p.pokemon);
  await setCachedData(cacheKey, results);
  return results;
};

export interface TypeRelations {
  damage_relations: {
    double_damage_from: { name: string; url: string }[];
    double_damage_to: { name: string; url: string }[];
    half_damage_from: { name: string; url: string }[];
    half_damage_to: { name: string; url: string }[];
    no_damage_from: { name: string; url: string }[];
    no_damage_to: { name: string; url: string }[];
  };
}

export const getTypeRelations = async (type: string): Promise<TypeRelations> => {
  const cacheKey = `type-relations-${type}`;
  const cached = await getCachedData<TypeRelations>(cacheKey);
  if (cached) return cached;

  const { data } = await apiClient.get<TypeRelations>(`/type/${type}`);
  await setCachedData(cacheKey, data);
  return data;
};

export interface MoveDetail {
  id: number;
  name: string;
  accuracy: number;
  pp: number;
  priority: number;
  power: number;
  type: { name: string; url: string };
  damage_class: { name: string; url: string };
  effect_entries: { effect: string; short_effect: string; language: { name: string } }[];
  names: { name: string; language: { name: string } }[];
}

export const getMoveDetail = async (name: string): Promise<MoveDetail> => {
  const cacheKey = `move-detail-${name}`;
  const cached = await getCachedData<MoveDetail>(cacheKey);
  if (cached) return cached;

  const { data } = await apiClient.get<MoveDetail>(`/move/${name}`);
  await setCachedData(cacheKey, data);
  return data;
};

export interface AbilityDetail {
  id: number;
  name: string;
  is_main_series: boolean;
  names: { name: string; language: { name: string } }[];
  effect_entries: { effect: string; short_effect: string; language: { name: string } }[];
  flavor_text_entries: { flavor_text: string; language: { name: string }; version_group: { name: string } }[];
}

export const getAbilityDetail = async (name: string): Promise<AbilityDetail> => {
  const cacheKey = `ability-detail-${name}`;
  try {
    const { data } = await apiClient.get<AbilityDetail>(`/ability/${name}`);
    await setCachedData(cacheKey, data);
    return data;
  } catch (error) {
    const cached = await getCachedData<AbilityDetail>(cacheKey, true);
    if (cached) return cached;
    throw error;
  }
};
