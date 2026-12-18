import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SMALL_SAMPLE_THRESHOLD = 30;
const LOW_CTR_THRESHOLD = 0.03;
const HIGH_IMPRESSION_THRESHOLD = 50;
const STRIKING_DISTANCE_MIN = 8;
const STRIKING_DISTANCE_MAX = 15;
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

const FRENCH_QUERY_HINT =
  /[àâäçéèêëîïôöùûüÿœæ]|\b(carte|cartes|pok[eé]mon|pokedex|collection|classeur|deck|prix|scell[eé]|booster|gratuit|ligne|meilleur|comment|[eé]quipe|tableau|types|faiblesse|français|francais|fr)\b/i;

function defaultMonth(now = new Date()) {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function parseArgs(argv) {
  const options = {
    posthog: null,
    gsc: null,
    month: defaultMonth(),
    output: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }

    const eqIndex = arg.indexOf('=');
    const flag = eqIndex === -1 ? arg : arg.slice(0, eqIndex);
    const inlineValue = eqIndex === -1 ? null : arg.slice(eqIndex + 1);

    const readValue = () => {
      if (inlineValue !== null) {
        return inlineValue;
      }
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error(`Missing value for ${flag}`);
      }
      i += 1;
      return next;
    };

    switch (flag) {
      case '--posthog':
        options.posthog = readValue();
        break;
      case '--gsc':
        options.gsc = readValue();
        break;
      case '--month':
        options.month = readValue();
        break;
      case '--output':
        options.output = readValue();
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!options.help && !MONTH_PATTERN.test(options.month)) {
    throw new Error(`Invalid --month value "${options.month}". Expected YYYY-MM.`);
  }

  return options;
}

function toNonNegativeNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

function safeRate(numerator, denominator) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return null;
  }
  return numerator / denominator;
}

function formatPct(value) {
  if (value === null || !Number.isFinite(value)) {
    return 'N/A';
  }
  return `${(value * 100).toFixed(1)}%`;
}

function formatNumber(value) {
  return Number.isFinite(value) ? value.toLocaleString('en-US') : '0';
}

function normalizeFunnel(raw = {}) {
  const visitors = toNonNegativeNumber(raw.visitors);
  const consented = toNonNegativeNumber(raw.consented);
  const signedUp = toNonNegativeNumber(raw.signed_up ?? raw.signedUp);
  const firstCardPersisted = toNonNegativeNumber(
    raw.first_card_persisted ?? raw.firstCardPersisted,
  );

  return {
    visitors,
    consented,
    signed_up: signedUp,
    first_card_persisted: firstCardPersisted,
    consentRate: safeRate(consented, visitors),
    signupRateFromVisitors: safeRate(signedUp, visitors),
    signupRateFromConsented: safeRate(signedUp, consented),
    activationRateFromSignups: safeRate(firstCardPersisted, signedUp),
    activationRateFromVisitors: safeRate(firstCardPersisted, visitors),
  };
}

export function analyzePostHog(data) {
  if (!data || typeof data !== 'object') {
    return null;
  }

  const funnel = normalizeFunnel(data.funnel ?? data);
  const rawDevices = data.devices && typeof data.devices === 'object' ? data.devices : {};
  const mobile = rawDevices.mobile ? normalizeFunnel(rawDevices.mobile) : null;
  const desktop = rawDevices.desktop ? normalizeFunnel(rawDevices.desktop) : null;

  const rawErrors = Array.isArray(data.topErrors)
    ? data.topErrors
    : Array.isArray(data.top_errors)
      ? data.top_errors
      : [];

  const topErrors = rawErrors
    .filter((entry) => entry && typeof entry === 'object' && typeof entry.name === 'string')
    .map((entry) => ({
      name: entry.name.trim(),
      count: toNonNegativeNumber(entry.count),
      route: typeof entry.route === 'string' && entry.route.trim() ? entry.route.trim() : null,
    }))
    .filter((entry) => entry.name.length > 0 && entry.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  return {
    funnel,
    mobile,
    desktop,
    topErrors,
  };
}

function isFrenchQuery(entry) {
  const country = typeof entry.country === 'string' ? entry.country.toLowerCase() : '';
  const locale = typeof entry.locale === 'string' ? entry.locale.toLowerCase() : '';
  const page = typeof entry.page === 'string' ? entry.page.toLowerCase() : '';

  if (country === 'fr' || country === 'fra') {
    return true;
  }
  if (locale === 'fr' || locale.startsWith('fr-')) {
    return true;
  }
  if (page.includes('/fr/') || page.endsWith('/fr')) {
    return true;
  }
  if (!country && !locale && !page) {
    return FRENCH_QUERY_HINT.test(entry.query);
  }
  return false;
}

function countWords(text) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function analyzeGsc(data) {
  if (!data || typeof data !== 'object') {
    return null;
  }

  const rawQueries = Array.isArray(data.queries) ? data.queries : [];
  const queries = rawQueries
    .filter((entry) => entry && typeof entry === 'object' && typeof entry.query === 'string')
    .map((entry) => {
      const impressions = toNonNegativeNumber(entry.impressions);
      const clicks = toNonNegativeNumber(entry.clicks);
      const rawCtr = Number(entry.ctr);
      const ctr =
        Number.isFinite(rawCtr) && rawCtr >= 0
          ? rawCtr
          : impressions > 0
            ? clicks / impressions
            : 0;
      const position = Number.isFinite(Number(entry.position)) ? Number(entry.position) : null;

      return {
        query: entry.query.trim(),
        clicks,
        impressions,
        ctr,
        position,
        page: typeof entry.page === 'string' && entry.page.trim() ? entry.page.trim() : null,
        country: typeof entry.country === 'string' ? entry.country : null,
        locale: typeof entry.locale === 'string' ? entry.locale : null,
      };
    })
    .filter((entry) => entry.query.length > 0);

  const totalClicks = queries.reduce((sum, q) => sum + q.clicks, 0);
  const totalImpressions = queries.reduce((sum, q) => sum + q.impressions, 0);

  const frLongTail = queries
    .filter((q) => countWords(q.query) >= 3 && isFrenchQuery(q))
    .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks)
    .slice(0, 15);

  const highImpressionLowCtr = queries
    .filter((q) => q.ctr < LOW_CTR_THRESHOLD && q.impressions >= HIGH_IMPRESSION_THRESHOLD)
    .sort((a, b) => b.impressions - a.impressions || a.ctr - b.ctr)
    .slice(0, 15);

  const strikingDistance = queries
    .filter(
      (q) =>
        q.position !== null &&
        q.position >= STRIKING_DISTANCE_MIN &&
        q.position <= STRIKING_DISTANCE_MAX,
    )
    .sort((a, b) => b.impressions - a.impressions || (a.position ?? 99) - (b.position ?? 99))
    .slice(0, 15);

  const rawIssues = Array.isArray(data.indexingIssues)
    ? data.indexingIssues
    : Array.isArray(data.indexing_issues)
      ? data.indexing_issues
      : [];

  const indexingIssues = rawIssues
    .filter((entry) => entry && typeof entry === 'object' && typeof entry.issue === 'string')
    .map((entry) => ({
      issue: entry.issue.trim(),
      count: toNonNegativeNumber(entry.count),
      exampleUrl:
        typeof entry.exampleUrl === 'string' && entry.exampleUrl.trim()
          ? entry.exampleUrl.trim()
          : typeof entry.example_url === 'string' && entry.example_url.trim()
            ? entry.example_url.trim()
            : null,
    }))
    .filter((entry) => entry.issue.length > 0 && entry.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 15);

  return {
    totalQueries: queries.length,
    totalClicks,
    totalImpressions,
    averageCtr: safeRate(totalClicks, totalImpressions),
    frLongTail,
    highImpressionLowCtr,
    strikingDistance,
    indexingIssues,
  };
}

export function collectDataLimits(posthog, gsc) {
  const limits = [];

  if (!posthog) {
    limits.push(
      'PostHog input was not supplied (`--posthog`); activation funnel, device comparison, and error diagnostics are unavailable.',
    );
  } else {
    if (posthog.funnel.visitors < SMALL_SAMPLE_THRESHOLD) {
      limits.push(
        `PostHog sample size is below ${SMALL_SAMPLE_THRESHOLD} visitors (${posthog.funnel.visitors}); funnel conversion rates are directional only.`,
      );
    }
    if (posthog.mobile && posthog.mobile.visitors < SMALL_SAMPLE_THRESHOLD) {
      limits.push(
        `PostHog mobile segment has fewer than ${SMALL_SAMPLE_THRESHOLD} visitors (${posthog.mobile.visitors}); treat mobile rates with caution.`,
      );
    }
    if (posthog.desktop && posthog.desktop.visitors < SMALL_SAMPLE_THRESHOLD) {
      limits.push(
        `PostHog desktop segment has fewer than ${SMALL_SAMPLE_THRESHOLD} visitors (${posthog.desktop.visitors}); treat desktop rates with caution.`,
      );
    }
  }

  if (!gsc) {
    limits.push(
      'Google Search Console input was not supplied (`--gsc`); query opportunities and indexing diagnostics are unavailable.',
    );
  } else if (gsc.totalQueries < SMALL_SAMPLE_THRESHOLD || gsc.totalImpressions < SMALL_SAMPLE_THRESHOLD) {
    limits.push(
      `GSC sample size is limited (${gsc.totalQueries} queries, ${gsc.totalImpressions} impressions; threshold ${SMALL_SAMPLE_THRESHOLD}); SEO rankings and CTR conclusions are directional only.`,
    );
  }

  return limits;
}

export function buildRecommendations(posthog, gsc) {
  const items = [];

  if (posthog && posthog.topErrors.length > 0) {
    const top = posthog.topErrors[0];
    items.push({
      score: 95,
      area: 'Reliability',
      action: `Investigate top error \`${top.name}\` (${formatNumber(top.count)} events${top.route ? ` on \`${top.route}\`` : ''}) before running growth experiments.`,
    });
  }

  if (gsc && gsc.indexingIssues.length > 0) {
    const totalAffected = gsc.indexingIssues.reduce((sum, issue) => sum + issue.count, 0);
    items.push({
      score: 90,
      area: 'Technical SEO',
      action: `Resolve ${gsc.indexingIssues.length} indexing issue type(s) affecting ${formatNumber(totalAffected)} URL(s), starting with "${gsc.indexingIssues[0].issue}".`,
    });
  }

  if (
    posthog &&
    posthog.funnel.signed_up > 0 &&
    posthog.funnel.activationRateFromSignups !== null &&
    posthog.funnel.activationRateFromSignups < 0.5
  ) {
    items.push({
      score: 85,
      area: 'Activation',
      action: `Improve onboarding from sign-up to first persisted card (currently ${formatPct(posthog.funnel.activationRateFromSignups)} across ${formatNumber(posthog.funnel.signed_up)} sign-ups).`,
    });
  }

  if (posthog && posthog.mobile && posthog.desktop) {
    const mobileRate = posthog.mobile.activationRateFromVisitors;
    const desktopRate = posthog.desktop.activationRateFromVisitors;
    if (mobileRate !== null && desktopRate !== null && desktopRate - mobileRate >= 0.05) {
      items.push({
        score: 82,
        area: 'Mobile UX',
        action: `Close the mobile activation gap: mobile ${formatPct(mobileRate)} vs desktop ${formatPct(desktopRate)}. Audit mobile touch targets and first-card flows.`,
      });
    } else if (mobileRate !== null && desktopRate !== null && mobileRate - desktopRate >= 0.05) {
      items.push({
        score: 70,
        area: 'Desktop UX',
        action: `Review desktop activation (${formatPct(desktopRate)}) compared to mobile (${formatPct(mobileRate)}) to identify friction in catalog or collection entry points.`,
      });
    }
  }

  if (gsc && gsc.highImpressionLowCtr.length > 0) {
    const top = gsc.highImpressionLowCtr[0];
    items.push({
      score: 78,
      area: 'SEO CTR',
      action: `Rewrite title/meta snippets for ${gsc.highImpressionLowCtr.length} high-impression low-CTR query(ies), led by "${top.query}" (${formatNumber(top.impressions)} impressions, ${formatPct(top.ctr)} CTR).`,
    });
  }

  if (gsc && gsc.strikingDistance.length > 0) {
    const top = gsc.strikingDistance[0];
    items.push({
      score: 74,
      area: 'SEO Ranking',
      action: `Add internal links and focused content for ${gsc.strikingDistance.length} striking-distance query(ies) in positions 8–15, led by "${top.query}" (avg position ${top.position?.toFixed(1)}).`,
    });
  }

  if (gsc && gsc.frLongTail.length > 0) {
    items.push({
      score: 68,
      area: 'FR Content',
      action: `Expand French landing copy around ${gsc.frLongTail.length} identified long-tail FR query(ies) such as "${gsc.frLongTail[0].query}".`,
    });
  }

  if (
    posthog &&
    posthog.funnel.visitors >= SMALL_SAMPLE_THRESHOLD &&
    posthog.funnel.consentRate !== null &&
    posthog.funnel.consentRate < 0.4
  ) {
    items.push({
      score: 62,
      area: 'Measurement',
      action: `Review consent banner copy and mobile placement (consent rate is ${formatPct(posthog.funnel.consentRate)}). Keep dark-pattern-free opt-in parity.`,
    });
  }

  if (items.length === 0) {
    items.push({
      score: 50,
      area: 'Instrumentation',
      action:
        'Provide complete PostHog and GSC monthly exports with at least 30 visitors/queries to unlock prioritized product and SEO recommendations.',
    });
  }

  return items.sort((a, b) => b.score - a.score);
}

function escapeCell(value) {
  return String(value ?? '—').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function renderGscQueryTable(queries, includePosition = true) {
  if (queries.length === 0) {
    return '_No matching queries in this export._';
  }

  const header = includePosition
    ? '| Query | Impressions | Clicks | CTR | Avg Pos | Page |\n| --- | ---: | ---: | ---: | ---: | --- |'
    : '| Query | Impressions | Clicks | CTR | Page |\n| --- | ---: | ---: | ---: | --- |';

  const rows = queries.map((q) => {
    const base = `| ${escapeCell(q.query)} | ${formatNumber(q.impressions)} | ${formatNumber(q.clicks)} | ${formatPct(q.ctr)}`;
    if (includePosition) {
      const pos = q.position !== null ? q.position.toFixed(1) : 'N/A';
      return `${base} | ${pos} | ${escapeCell(q.page ?? '—')} |`;
    }
    return `${base} | ${escapeCell(q.page ?? '—')} |`;
  });

  return [header, ...rows].join('\n');
}

export function renderMonthlyReport({ month, posthogInput = null, gscInput = null }) {
  const posthog = analyzePostHog(posthogInput);
  const gsc = analyzeGsc(gscInput);
  const limits = collectDataLimits(posthog, gsc);
  const recommendations = buildRecommendations(posthog, gsc);

  const lines = [
    `# Lunidex Monthly Analytics Report — ${month}`,
    '',
    '> Advisory report only. Generated locally with zero external mutations or deployments.',
    '',
    '## 1. PostHog Activation Funnel',
    '',
  ];

  if (!posthog) {
    lines.push('_Not provided (`--posthog` omitted)._');
  } else {
    const f = posthog.funnel;
    lines.push(
      '| Step | Count | Rate vs Visitors | Step Conversion |',
      '| --- | ---: | ---: | ---: |',
      `| Visitors | ${formatNumber(f.visitors)} | 100.0% | — |`,
      `| Consented | ${formatNumber(f.consented)} | ${formatPct(f.consentRate)} | ${formatPct(f.consentRate)} |`,
      `| Signed up | ${formatNumber(f.signed_up)} | ${formatPct(f.signupRateFromVisitors)} | ${formatPct(f.signupRateFromConsented)} (of consented) |`,
      `| First card persisted | ${formatNumber(f.first_card_persisted)} | ${formatPct(f.activationRateFromVisitors)} | ${formatPct(f.activationRateFromSignups)} (of sign-ups) |`,
    );

    lines.push('', '### Mobile vs Desktop Rates', '');
    if (!posthog.mobile && !posthog.desktop) {
      lines.push('_No device breakdown provided._');
    } else {
      lines.push(
        '| Device | Visitors | Consented Rate | Sign-up Rate | First-card Activation Rate |',
        '| --- | ---: | ---: | ---: | ---: |',
      );
      if (posthog.mobile) {
        lines.push(
          `| Mobile | ${formatNumber(posthog.mobile.visitors)} | ${formatPct(posthog.mobile.consentRate)} | ${formatPct(posthog.mobile.signupRateFromVisitors)} | ${formatPct(posthog.mobile.activationRateFromVisitors)} |`,
        );
      }
      if (posthog.desktop) {
        lines.push(
          `| Desktop | ${formatNumber(posthog.desktop.visitors)} | ${formatPct(posthog.desktop.consentRate)} | ${formatPct(posthog.desktop.signupRateFromVisitors)} | ${formatPct(posthog.desktop.activationRateFromVisitors)} |`,
        );
      }
    }

    lines.push('', '### Top Errors', '');
    if (posthog.topErrors.length === 0) {
      lines.push('_No errors recorded in this export._');
    } else {
      lines.push('| Error | Count | Route |', '| --- | ---: | --- |');
      for (const err of posthog.topErrors) {
        lines.push(`| ${escapeCell(err.name)} | ${formatNumber(err.count)} | ${escapeCell(err.route ?? '—')} |`);
      }
    }
  }

  lines.push('', '## 2. Google Search Console Opportunities', '');
  if (!gsc) {
    lines.push('_Not provided (`--gsc` omitted)._');
  } else {
    lines.push(
      `- **Total queries:** ${formatNumber(gsc.totalQueries)}`,
      `- **Total impressions:** ${formatNumber(gsc.totalImpressions)}`,
      `- **Total clicks:** ${formatNumber(gsc.totalClicks)}`,
      `- **Average CTR:** ${formatPct(gsc.averageCtr)}`,
      '',
      '### FR Long-Tail Queries',
      '',
      renderGscQueryTable(gsc.frLongTail),
      '',
      `### High-Impression Low-CTR Queries (CTR < ${(LOW_CTR_THRESHOLD * 100).toFixed(0)}%, Impressions >= ${HIGH_IMPRESSION_THRESHOLD})`,
      '',
      renderGscQueryTable(gsc.highImpressionLowCtr),
      '',
      `### Striking-Distance Queries (Positions ${STRIKING_DISTANCE_MIN}–${STRIKING_DISTANCE_MAX})`,
      '',
      renderGscQueryTable(gsc.strikingDistance),
      '',
      '### Indexing Issues',
      '',
    );

    if (gsc.indexingIssues.length === 0) {
      lines.push('_No indexing issues reported in this export._');
    } else {
      lines.push('| Issue | Affected URLs | Example URL |', '| --- | ---: | --- |');
      for (const issue of gsc.indexingIssues) {
        lines.push(
          `| ${escapeCell(issue.issue)} | ${formatNumber(issue.count)} | ${escapeCell(issue.exampleUrl ?? '—')} |`,
        );
      }
    }
  }

  lines.push('', '## 3. Data Limits & Confidence Notes', '');
  if (limits.length === 0) {
    lines.push(`- Both PostHog and GSC inputs meet the minimum sample threshold (${SMALL_SAMPLE_THRESHOLD}).`);
  } else {
    for (const limit of limits) {
      lines.push(`- ${limit}`);
    }
  }

  lines.push('', '## 4. Ranked Advisory Recommendations', '');
  recommendations.forEach((rec, index) => {
    lines.push(`${index + 1}. **[${rec.area}]** ${rec.action}`);
  });
  lines.push('');

  return lines.join('\n');
}

async function readJsonFile(filePath) {
  const raw = await readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

function usageText() {
  return [
    'Usage: node scripts/analytics/generate-monthly-report.mjs [options]',
    '',
    'Options:',
    '  --posthog <path.json>   Optional PostHog funnel/device/errors JSON export',
    '  --gsc <path.json>       Optional Google Search Console JSON export',
    '  --month <YYYY-MM>       Report month (defaults to current UTC month)',
    '  --output <path.md>      Write Markdown report to file (defaults to stdout)',
    '  --help, -h              Show this help message',
  ].join('\n');
}

export async function runCli(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(`${usageText()}\n`);
    return;
  }

  const [posthogInput, gscInput] = await Promise.all([
    options.posthog ? readJsonFile(options.posthog) : Promise.resolve(null),
    options.gsc ? readJsonFile(options.gsc) : Promise.resolve(null),
  ]);

  const markdown = renderMonthlyReport({
    month: options.month,
    posthogInput,
    gscInput,
  });

  if (options.output) {
    await mkdir(path.dirname(options.output), { recursive: true });
    await writeFile(options.output, markdown, 'utf8');
  } else {
    process.stdout.write(markdown);
  }
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  runCli().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
