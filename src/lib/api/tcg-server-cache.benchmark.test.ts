import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), getCachedData: vi.fn(), setCachedData: vi.fn() }));

vi.mock('axios', () => ({ default: { create: vi.fn(() => ({ get: mocks.get })) } }));
vi.mock('axios-retry', () => ({
  default: Object.assign(vi.fn(), {
    exponentialDelay: vi.fn(),
    isNetworkOrIdempotentRequestError: vi.fn(),
  }),
}));
vi.mock('@/lib/sentry-observability', () => ({
  attachAxiosSentryInstrumentation: vi.fn(),
  reportFallback: vi.fn(),
  reportHttpFailure: vi.fn(),
}));
vi.mock('./cache', () => ({
  getCachedData: mocks.getCachedData,
  setCachedData: mocks.setCachedData,
}));

interface BenchmarkSample {
  durationMs: number;
  upstreamCalls: number;
  resultDigest: string[];
}

type CacheMode = 'baseline' | 'optimized';
type Scenario = 'cold-miss' | 'warm-hits' | 'concurrent-burst';

const CARD = {
  id: 'base1-4',
  localId: '4',
  name: 'Charizard',
  category: 'Pokemon',
  rarity: 'Rare Holo',
  image: 'https://assets.tcgdex.net/en/base/base1/4',
  stage: 'Basic',
  types: ['Fire'],
};

const delay = (durationMs: number) => new Promise((resolve) => setTimeout(resolve, durationMs));

function percentile(samples: number[], fraction: number): number {
  const sorted = [...samples].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1);
  return Number(sorted[index]?.toFixed(2) ?? 0);
}

function summarize(samples: BenchmarkSample[]) {
  return {
    repetitions: samples.length,
    durationMs: {
      p50: percentile(samples.map((sample) => sample.durationMs), 0.5),
      p25: percentile(samples.map((sample) => sample.durationMs), 0.25),
      p75: percentile(samples.map((sample) => sample.durationMs), 0.75),
    },
    upstreamCalls: samples.map((sample) => sample.upstreamCalls),
    resultDigest: samples[0]?.resultDigest ?? [],
  };
}

async function runSample(mode: CacheMode, scenario: Scenario): Promise<BenchmarkSample> {
  vi.resetModules();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  mocks.getCachedData.mockResolvedValue(null);
  mocks.setCachedData.mockResolvedValue(undefined);
  mocks.get.mockImplementation(async () => {
    await delay(10);
    return { data: [CARD] };
  });

  // The baseline simulates the previous implementation, which had only the
  // browser IndexedDB cache and therefore did no process-local server reuse.
  if (mode === 'baseline') vi.stubGlobal('window', {});

  const { searchCards } = await import('./tcg');
  const filters = { searchTerm: 'Charizard', selectedSet: 'base1', sortBy: 'name' as const };
  const repeatCount = scenario === 'concurrent-burst'
    ? 10
    : scenario === 'cold-miss'
      ? 1
      : 5;

  if (scenario === 'warm-hits') await searchCards(filters, 'en', 1, 48);

  const startedAt = performance.now();
  const results = scenario === 'concurrent-burst'
    ? await Promise.all(Array.from({ length: repeatCount }, () => searchCards(filters, 'en', 1, 48)))
    : await (async () => {
        const sequentialResults = [];
        for (let index = 0; index < repeatCount; index += 1) {
          sequentialResults.push(await searchCards(filters, 'en', 1, 48));
        }
        return sequentialResults;
      })();
  const durationMs = performance.now() - startedAt;
  const resultDigest = results.map((result) => createHash('sha256')
    .update(JSON.stringify(result.cards))
    .digest('hex'));

  return {
    durationMs,
    upstreamCalls: mocks.get.mock.calls.length - (scenario === 'warm-hits' ? 1 : 0),
    resultDigest,
  };
}

describe.skipIf(process.env.LUNIDEX_PERF_BENCHMARK !== '1')('TCG server search cache benchmark', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('compares cold misses, warm hits and concurrent bursts over five repetitions', async () => {
    const report: Record<string, {
      baseline: ReturnType<typeof summarize>;
      optimized: ReturnType<typeof summarize>;
    }> = {};

    for (const scenario of ['cold-miss', 'warm-hits', 'concurrent-burst'] as const) {
      const baseline: BenchmarkSample[] = [];
      const optimized: BenchmarkSample[] = [];

      for (let repetition = 0; repetition < 5; repetition += 1) {
        baseline.push(await runSample('baseline', scenario));
        optimized.push(await runSample('optimized', scenario));
        expect(optimized.at(-1)?.resultDigest).toEqual(baseline.at(-1)?.resultDigest);
      }

      report[scenario] = {
        baseline: summarize(baseline),
        optimized: summarize(optimized),
      };
    }

    console.info(JSON.stringify({
      benchmark: 'tcg-server-search-cache',
      upstreamDelayMs: 10,
      report,
    }));
  });
});
