import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const root = process.cwd();
const temporaryDirectory = mkdtempSync(join(tmpdir(), 'lunidex-pokedex-search-'));
const bundlePath = join(temporaryDirectory, 'pokemon-filter-utils.mjs');

await build({
  entryPoints: [join(root, 'src/lib/pokemon-filter-utils.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: bundlePath,
});

const {
  getExactNumericPokemonId,
  matchesPokemonSearch,
  normalizeSearchText,
} = await import(pathToFileURL(bundlePath).href);
const languages = ['en', 'fr', 'es', 'de', 'it', 'ja', 'ko', 'zh'];
const pokemon = Array.from({ length: 1_025 }, (_, index) => {
  const id = index + 1;
  const number = String(id).padStart(4, '0');
  return {
    id,
    name: `Pokemon ${number}`,
    localizedNames: languages.map((language) => ({
      language,
      name: language === 'ja'
        ? `ポケモン${number}`
        : language === 'fr'
          ? `Pokémon ${number}`
          : `Pokemon ${number}`,
    })),
  };
});

const queries = Array.from({ length: 80 }, (_, index) => {
  const id = ((index * 127) % pokemon.length) + 1;
  return index % 4 === 0
    ? `pokemon ${String(id).slice(0, 2)}`
    : index % 4 === 1
      ? `émon ${String(id).padStart(4, '0')}`
      : index % 4 === 2
        ? `ポケモン${String(id).slice(0, 2)}`
        : `not found ${id}`;
});
queries.splice(0, 0, 'pokemon', 'pokemon 01', 'Pokémon 012', 'ポケモン12', '#0042', '0042', '42', 'no matching name');

function legacySearch(query) {
  const normalizedQuery = normalizeSearchText(query);
  const exactId = getExactNumericPokemonId(query);
  const partialIdSearch = query.trim();
  return pokemon.filter((entry) =>
    normalizeSearchText(entry.name).includes(normalizedQuery)
    || (exactId !== null ? entry.id === exactId : entry.id.toString().includes(partialIdSearch))
    || entry.localizedNames.some((localizedName) =>
      normalizeSearchText(localizedName.name).includes(normalizedQuery)),
  );
}

const cachedSearch = () => {
  const cache = new WeakMap();
  return (query) => {
    const normalizedQuery = normalizeSearchText(query);
    const exactId = getExactNumericPokemonId(query);
    const partialIdSearch = query.trim();
    return pokemon.filter((entry) => matchesPokemonSearch(
      entry,
      normalizedQuery,
      exactId,
      partialIdSearch,
      cache,
    ));
  };
};

function timeSearch(createSearch, queryCount) {
  const search = createSearch();
  const start = performance.now();
  const results = [];
  for (let index = 0; index < queryCount; index += 1) {
    results.push(search(queries[index % queries.length]).map(({ id }) => id));
  }
  return { durationMs: performance.now() - start, results };
}

for (let index = 0; index < 3; index += 1) {
  timeSearch(() => legacySearch, queries.length);
  timeSearch(cachedSearch, queries.length);
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const searchBenchmarks = [1, 5, 20, queries.length].map((queryCount) => {
  const runs = Array.from({ length: 7 }, (_, index) => {
    const legacy = timeSearch(() => legacySearch, queryCount);
    const cached = timeSearch(cachedSearch, queryCount);
    if (JSON.stringify(legacy.results) !== JSON.stringify(cached.results)) {
      throw new Error(`Ordered search result mismatch at run ${index + 1} for ${queryCount} queries`);
    }
    return { run: index + 1, legacyMs: legacy.durationMs, cachedMs: cached.durationMs };
  });
  const legacyMedianMs = median(runs.map(({ legacyMs }) => legacyMs));
  const cachedMedianMs = median(runs.map(({ cachedMs }) => cachedMs));
  return {
    queryCount,
    runs,
    medians: {
      legacyMs: legacyMedianMs,
      cachedMs: cachedMedianMs,
      speedup: legacyMedianMs / cachedMedianMs,
    },
  };
});

console.log(JSON.stringify({
  dataset: { pokemon: pokemon.length, localizedNamesPerPokemon: languages.length, queries: queries.length },
  search: { benchmarks: searchBenchmarks },
}, null, 2));

rmSync(temporaryDirectory, { recursive: true, force: true });
