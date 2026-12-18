import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';

import {
  analyzeGsc,
  analyzePostHog,
  buildRecommendations,
  collectDataLimits,
  parseArgs,
  renderMonthlyReport,
} from './generate-monthly-report.mjs';

const execFileAsync = promisify(execFile);
const SCRIPT_PATH = path.resolve(import.meta.dirname, 'generate-monthly-report.mjs');

test('parseArgs handles flags and validates month format', () => {
  const parsed = parseArgs([
    '--posthog',
    'ph.json',
    '--gsc=gsc.json',
    '--month',
    '2026-12',
    '--output',
    'report.md',
  ]);

  assert.deepEqual(parsed, {
    posthog: 'ph.json',
    gsc: 'gsc.json',
    month: '2026-12',
    output: 'report.md',
    help: false,
  });

  assert.throws(() => parseArgs(['--month', '2026-13']), /Invalid --month/);
  assert.throws(() => parseArgs(['--unknown']), /Unknown argument/);
  assert.throws(() => parseArgs(['--posthog']), /Missing value/);
});

test('analyzePostHog computes funnel, device rates, and sorted top errors', () => {
  const result = analyzePostHog({
    funnel: {
      visitors: 200,
      consented: 120,
      signed_up: 40,
      first_card_persisted: 16,
    },
    devices: {
      mobile: { visitors: 120, consented: 60, signed_up: 20, first_card_persisted: 6 },
      desktop: { visitors: 80, consented: 60, signed_up: 20, first_card_persisted: 10 },
    },
    topErrors: [
      { name: 'minor_error', count: 2, route: '/fr/pokedex' },
      { name: 'tcg_sync_timeout', count: 15, route: '/fr/tcg/collection' },
    ],
  });

  assert.equal(result.funnel.consentRate, 0.6);
  assert.equal(result.funnel.signupRateFromVisitors, 0.2);
  assert.equal(result.funnel.activationRateFromSignups, 0.4);
  assert.equal(result.mobile.activationRateFromVisitors, 0.05);
  assert.equal(result.desktop.activationRateFromVisitors, 0.125);
  assert.equal(result.topErrors[0].name, 'tcg_sync_timeout');
  assert.equal(result.topErrors[0].count, 15);
});

test('analyzeGsc identifies FR long-tail, low-CTR, striking-distance, and indexing issues', () => {
  const result = analyzeGsc({
    queries: [
      {
        query: 'classeur cartes pokemon gratuit',
        clicks: 4,
        impressions: 200,
        ctr: 0.02,
        position: 9.2,
        page: 'https://lunidex.app/fr/tcg/collection',
        country: 'fra',
      },
      {
        query: 'pokemon',
        clicks: 10,
        impressions: 500,
        ctr: 0.02,
        position: 22.4,
        page: 'https://lunidex.app/en/pokedex',
        country: 'usa',
      },
      {
        query: 'tableau des types pokemon',
        clicks: 18,
        impressions: 120,
        position: 11.5,
        page: 'https://lunidex.app/fr/types',
      },
      {
        query: 'low volume query fr',
        clicks: 1,
        impressions: 10,
        ctr: 0.1,
        position: 4.1,
        country: 'fra',
      },
    ],
    indexingIssues: [
      { issue: 'Crawled - currently not indexed', count: 14, exampleUrl: 'https://lunidex.app/fr/tcg/a' },
      { issue: 'Duplicate without canonical', count: 3, exampleUrl: 'https://lunidex.app/fr/tcg/b' },
    ],
  });

  assert.equal(result.totalQueries, 4);
  assert.equal(result.totalClicks, 33);
  assert.equal(result.totalImpressions, 830);
  assert.deepEqual(
    result.frLongTail.map((q) => q.query),
    ['classeur cartes pokemon gratuit', 'tableau des types pokemon', 'low volume query fr'],
  );
  assert.deepEqual(
    result.highImpressionLowCtr.map((q) => q.query),
    ['pokemon', 'classeur cartes pokemon gratuit'],
  );
  assert.deepEqual(
    result.strikingDistance.map((q) => q.query),
    ['classeur cartes pokemon gratuit', 'tableau des types pokemon'],
  );
  assert.equal(result.indexingIssues[0].issue, 'Crawled - currently not indexed');
  assert.equal(result.indexingIssues[0].count, 14);
});

test('collectDataLimits flags missing inputs and small sample sizes (< 30)', () => {
  const missingLimits = collectDataLimits(null, null);
  assert.equal(missingLimits.length, 2);
  assert.match(missingLimits[0], /PostHog input was not supplied/);
  assert.match(missingLimits[1], /Google Search Console input was not supplied/);

  const smallPostHog = analyzePostHog({
    funnel: { visitors: 12, consented: 8, signed_up: 3, first_card_persisted: 1 },
    devices: {
      mobile: { visitors: 7, consented: 4, signed_up: 1, first_card_persisted: 0 },
      desktop: { visitors: 5, consented: 4, signed_up: 2, first_card_persisted: 1 },
    },
  });
  const smallGsc = analyzeGsc({
    queries: [{ query: 'test query', clicks: 1, impressions: 10, ctr: 0.1, position: 10 }],
  });

  const smallLimits = collectDataLimits(smallPostHog, smallGsc);
  assert.equal(smallLimits.length, 4);
  assert.match(smallLimits[0], /below 30 visitors \(12\)/);
  assert.match(smallLimits[3], /GSC sample size is limited/);
});

test('buildRecommendations ranks reliability, indexing, activation, and SEO actions', () => {
  const posthog = analyzePostHog({
    funnel: { visitors: 200, consented: 120, signed_up: 40, first_card_persisted: 12 },
    devices: {
      mobile: { visitors: 120, consented: 60, signed_up: 20, first_card_persisted: 4 },
      desktop: { visitors: 80, consented: 60, signed_up: 20, first_card_persisted: 8 },
    },
    topErrors: [{ name: 'api_timeout', count: 9, route: '/fr/tcg' }],
  });
  const gsc = analyzeGsc({
    queries: [
      {
        query: 'classeur cartes pokemon en ligne',
        clicks: 1,
        impressions: 120,
        ctr: 0.008,
        position: 10.5,
        country: 'fra',
      },
    ],
    indexingIssues: [{ issue: 'Soft 404', count: 5 }],
  });

  const recs = buildRecommendations(posthog, gsc);
  assert.equal(recs[0].area, 'Reliability');
  assert.equal(recs[1].area, 'Technical SEO');
  assert.equal(recs[2].area, 'Activation');
  assert.ok(recs.some((r) => r.area === 'Mobile UX'));
  assert.ok(recs.some((r) => r.area === 'SEO CTR'));
  assert.ok(recs.some((r) => r.area === 'SEO Ranking'));
});

test('renderMonthlyReport works with no inputs and keeps advisory banner', () => {
  const markdown = renderMonthlyReport({ month: '2026-12' });
  assert.match(markdown, /# Lunidex Monthly Analytics Report — 2026-12/);
  assert.match(markdown, /Advisory report only/);
  assert.match(markdown, /PostHog input was not supplied/);
  assert.match(markdown, /Google Search Console input was not supplied/);
  assert.match(markdown, /## 4\. Ranked Advisory Recommendations/);
});

test('CLI writes markdown report to --output path', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'lunidex-analytics-'));
  try {
    const posthogPath = path.join(tempDir, 'posthog.json');
    const gscPath = path.join(tempDir, 'gsc.json');
    const outputPath = path.join(tempDir, 'out', 'monthly-report.md');

    await writeFile(
      posthogPath,
      JSON.stringify({
        funnel: { visitors: 100, consented: 65, signed_up: 20, first_card_persisted: 8 },
        topErrors: [{ name: 'hydration_warn', count: 4, route: '/fr' }],
      }),
      'utf8',
    );
    await writeFile(
      gscPath,
      JSON.stringify({
        queries: [
          {
            query: 'prix coffret pokemon scelle',
            clicks: 2,
            impressions: 95,
            ctr: 0.021,
            position: 12.1,
            page: 'https://lunidex.app/fr/tcg/sealed/market',
            country: 'fra',
          },
        ],
        indexingIssues: [],
      }),
      'utf8',
    );

    await execFileAsync(process.execPath, [
      SCRIPT_PATH,
      '--posthog',
      posthogPath,
      '--gsc',
      gscPath,
      '--month',
      '2026-12',
      '--output',
      outputPath,
    ]);

    const report = await readFile(outputPath, 'utf8');
    assert.match(report, /# Lunidex Monthly Analytics Report — 2026-12/);
    assert.match(report, /hydration_warn/);
    assert.match(report, /prix coffret pokemon scelle/);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
