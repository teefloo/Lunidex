#!/usr/bin/env node
/**
 * Live dry-run for Poképédia sealed product ingestion & Cardmarket matching.
 * Writes a full markdown report to docs/reports/pokepedia-dry-run-report.md.
 *
 * Read-only: does NOT touch any database or commit anything.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const CARDMARKET_CATALOGUE_URL =
  'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_6.json';
const SEALED_CATEGORY_IDS = new Set([52, 53, 54, 1013, 1014, 1015, 1016, 1083, 1654]);

const REFERENCE_PRODUCTS = [
  { id: 825503, label: 'Florizarre-ex et Tortank-ex Premium' },
  { id: 653700, label: 'ETB Pokémon GO' },
  { id: 834830, label: 'ETB ME01 Lucario' },
  { id: 834831, label: 'ETB ME01 Gardevoir' },
  { id: 895551, label: 'ETB 30e Anniversaire' },
  { id: 895572, label: 'Mini Tin Pikachu et Prismillon' },
  { id: 895577, label: 'UPC 30e Anniversaire Journée' },
  { id: 895578, label: 'UPC 30e Anniversaire Soirée' },
];

const MINI_TIN_30TH_IDS = Array.from({ length: 10 }, (_, i) => 895564 + i);

const PREVIOUS_BASELINE = {
  totalProducts: 803,
  certainCount: 203,
  certainPct: '25.3%',
  ambiguousCount: 12,
  unmatchedCount: 588,
  referenceMatched: '5/8',
};

async function loadTsModules() {
  const workDir = path.join(tmpdir(), `lunidex-pokepedia-dryrun-${Date.now()}`);
  await mkdir(workDir, { recursive: true });
  const files = ['tcg-sealed-pokepedia.ts', 'tcg-sealed-pokepedia-matcher.ts'];
  for (const file of files) {
    const srcPath = path.join(REPO_ROOT, 'src', 'lib', file);
    const source = await readFile(srcPath, 'utf8');
    const out = ts.transpileModule(source, {
      fileName: file,
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
      },
    });
    const jsCode = out.outputText.replace(
      /from\s+(['"])(\.\/tcg-sealed-pokepedia)\1/g,
      'from "./tcg-sealed-pokepedia.mjs"',
    );
    const outPath = path.join(workDir, file.replace(/\.ts$/, '.mjs'));
    await writeFile(outPath, jsCode, 'utf8');
  }
  const pokepediaMod = await import(pathToFileURL(path.join(workDir, 'tcg-sealed-pokepedia.mjs')).href);
  const matcherMod = await import(pathToFileURL(path.join(workDir, 'tcg-sealed-pokepedia-matcher.mjs')).href);
  return { workDir, pokepediaMod, matcherMod };
}

function pct(part, total) {
  if (total === 0) return '0.0%';
  return `${((part / total) * 100).toFixed(1)}%`;
}

function findReferenceCandidates(pokepediaProducts, targetId, cmName, label) {
  const needles = [
    ...(label ? label.toLowerCase().split(/\s+/).filter((w) => w.length > 3) : []),
    ...(cmName ? cmName.toLowerCase().split(/\s+/).filter((w) => w.length > 3) : []),
  ];
  const uniqueNeedles = [...new Set(needles.filter((w) => !['premium', 'collection', 'elite', 'trainer'].includes(w)))];
  if (uniqueNeedles.length === 0) return [];
  return pokepediaProducts
    .map((p) => {
      const hay = `${p.pokepediaTitle} ${p.nameFr ?? ''} ${p.nameEn ?? ''}`.toLowerCase();
      const score = uniqueNeedles.filter((n) => hay.includes(n)).length;
      return { p, score };
    })
    .filter((entry) => entry.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((entry) => entry.p);
}

async function main() {
  const { workDir, pokepediaMod, matcherMod } = await loadTsModules();
  try {
    console.log('1/3 Downloading Poképédia sealed catalog...');
    const startedAt = new Date().toISOString();
    const pokeCatalog = await pokepediaMod.downloadPokepediaSealedCatalog({
      politeDelayMs: 100,
    });
    console.log(
      `    Pages: ${pokeCatalog.pageCount}, Products: ${pokeCatalog.products.length}, Redirects: ${pokeCatalog.redirectCount}, Errors: ${pokeCatalog.errorCount}`,
    );

    console.log('2/3 Downloading Cardmarket nonsingles catalogue...');
    const cmRes = await fetch(CARDMARKET_CATALOGUE_URL, {
      headers: { 'User-Agent': pokepediaMod.POKEPEDIA_USER_AGENT },
    });
    if (!cmRes.ok) {
      throw new Error(`Cardmarket catalogue HTTP ${cmRes.status}`);
    }
    const cmJson = await cmRes.json();
    const cmProducts = (cmJson.products || [])
      .filter((p) => SEALED_CATEGORY_IDS.has(p.idCategory))
      .map((p) => ({
        cardmarketProductId: p.idProduct,
        name: String(p.name || '').trim(),
        categoryId: p.idCategory,
        categoryName: String(p.categoryName || '').trim(),
        expansionId: p.idExpansion,
      }));
    const cmById = new Map(cmProducts.map((p) => [p.cardmarketProductId, p]));
    console.log(`    Cardmarket sealed products: ${cmProducts.length} (from ${cmJson.products?.length ?? 0} total)`);

    console.log('3/3 Matching Poképédia -> Cardmarket...');
    const summary = matcherMod.matchPokepediaToCardmarket(pokeCatalog.products, cmProducts);
    console.log(
      `    Certain: ${summary.certainCount}, Ambiguous: ${summary.ambiguousCount}, Unmatched: ${summary.unmatchedCount}`,
    );

    const multiInfoboxPages = new Map();
    for (const p of pokeCatalog.products) {
      if (p.rawInfoboxCount > 1) {
        multiInfoboxPages.set(p.pokepediaTitle, p.rawInfoboxCount);
      }
    }

    const lines = [];
    lines.push('# Poképédia Sealed Enrichment — Dry-Run Report');
    lines.push('');
    lines.push(`- **Generated at**: \`${startedAt}\``);
    lines.push(`- **Poképédia API**: \`${pokepediaMod.POKEPEDIA_API_URL}\` (\`${pokepediaMod.POKEPEDIA_INFOBOX_TITLE}\`)`);
    lines.push(`- **License**: \`${pokepediaMod.POKEPEDIA_LICENSE}\``);
    lines.push(`- **Cardmarket catalogue**: \`${CARDMARKET_CATALOGUE_URL}\` (source date: \`${cmJson.createdAt ?? 'unknown'}\`)`);
    lines.push('');
    lines.push('## Summary Metrics (Before vs After)');
    lines.push('');
    lines.push('| Metric | Before | After | Delta |');
    lines.push('| --- | ---: | ---: | ---: |');
    const certainDelta = summary.certainCount - PREVIOUS_BASELINE.certainCount;
    const ambigDelta = summary.ambiguousCount - PREVIOUS_BASELINE.ambiguousCount;
    const unmatchDelta = summary.unmatchedCount - PREVIOUS_BASELINE.unmatchedCount;
    const refMatchedCount = REFERENCE_PRODUCTS.filter((ref) =>
      summary.certain.some((m) => m.cardmarketProduct?.cardmarketProductId === ref.id),
    ).length;
    lines.push(`| Physical products extracted | ${PREVIOUS_BASELINE.totalProducts} | ${summary.totalProducts} | ${summary.totalProducts - PREVIOUS_BASELINE.totalProducts >= 0 ? '+' : ''}${summary.totalProducts - PREVIOUS_BASELINE.totalProducts} |`);
    lines.push(`| **Certain matches** | **${PREVIOUS_BASELINE.certainCount}** (${PREVIOUS_BASELINE.certainPct}) | **${summary.certainCount}** (${pct(summary.certainCount, summary.totalProducts)}) | **${certainDelta >= 0 ? '+' : ''}${certainDelta}** |`);
    lines.push(`| **Ambiguous matches** | ${PREVIOUS_BASELINE.ambiguousCount} | ${summary.ambiguousCount} (${pct(summary.ambiguousCount, summary.totalProducts)}) | ${ambigDelta >= 0 ? '+' : ''}${ambigDelta} |`);
    lines.push(`| **Unmatched** | ${PREVIOUS_BASELINE.unmatchedCount} | ${summary.unmatchedCount} (${pct(summary.unmatchedCount, summary.totalProducts)}) | ${unmatchDelta >= 0 ? '+' : ''}${unmatchDelta} |`);
    lines.push(`| **Reference products matched** | ${PREVIOUS_BASELINE.referenceMatched} | **${refMatchedCount}/${REFERENCE_PRODUCTS.length}** | +${refMatchedCount - 5} |`);
    lines.push(`| Poképédia pages fetched | — | ${pokeCatalog.pageCount} | — |`);
    lines.push(`| Redirects followed | — | ${pokeCatalog.redirectCount} | — |`);
    lines.push(`| Multi-infobox pages | — | ${multiInfoboxPages.size} | — |`);
    lines.push(`| Cardmarket sealed products | — | ${cmProducts.length} | — |`);
    lines.push(`| Extraction errors | — | ${pokeCatalog.errorCount} | — |`);
    lines.push(`| Avoided false positives / collisions | — | ${summary.avoidedFalsePositives.length} | — |`);
    lines.push('');

    if (multiInfoboxPages.size > 0) {
      lines.push('### Multi-Infobox Pages Detected');
      lines.push('');
      for (const [title, count] of [...multiInfoboxPages.entries()].slice(0, 20)) {
        lines.push(`- **${title}** (${count} infoboxes)`);
      }
      lines.push('');
    }

    lines.push('## Field Coverage (All Extracted Poképédia Products)');
    lines.push('');
    const fc = summary.fieldCoverage;
    lines.push('| Field | Count | % |');
    lines.push('| --- | ---: | ---: |');
    lines.push(`| French name (\`nameFr\`) | ${fc.withNameFr} | ${pct(fc.withNameFr, fc.total)} |`);
    lines.push(`| English name (\`nameEn\`) | ${fc.withNameEn} | ${pct(fc.withNameEn, fc.total)} |`);
    lines.push(`| Valid EAN/UPC (\`ean\`) | ${fc.withEan} | ${pct(fc.withEan, fc.total)} |`);
    lines.push(`| FR release date (any precision) | ${fc.withReleaseDateFr} | ${pct(fc.withReleaseDateFr, fc.total)} |`);
    lines.push(`| FR release date (day precision) | ${fc.withReleaseDateDay} | ${pct(fc.withReleaseDateDay, fc.total)} |`);
    lines.push(`| Booster count (\`boosterCount\`) | ${fc.withBoosterCount} | ${pct(fc.withBoosterCount, fc.total)} |`);
    lines.push(`| Booster breakdown (\`boosters\`) | ${fc.withBoostersList} | ${pct(fc.withBoostersList, fc.total)} |`);
    lines.push(`| Promo cards (\`promoCards\`) | ${fc.withPromoCards} | ${pct(fc.withPromoCards, fc.total)} |`);
    lines.push(`| Jumbo card detected | ${fc.withJumbo} | ${pct(fc.withJumbo, fc.total)} |`);
    lines.push(`| Stamped card detected | ${fc.withStamped} | ${pct(fc.withStamped, fc.total)} |`);
    lines.push(`| French exclusive cue | ${fc.frenchExclusive} | ${pct(fc.frenchExclusive, fc.total)} |`);
    lines.push('');

    lines.push('## Coverage by Canonical Category');
    lines.push('');
    lines.push('| Category | Total | Certain | Ambiguous | Unmatched | Match Rate |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');
    for (const [cat, stats] of Object.entries(summary.coverageByCategory)) {
      if (stats.total === 0) continue;
      lines.push(
        `| \`${cat}\` | ${stats.total} | ${stats.certain} | ${stats.ambiguous} | ${stats.unmatched} | ${pct(stats.certain, stats.total)} |`,
      );
    }
    lines.push('');

    lines.push('## Match Method Breakdown (Certain Only)');
    lines.push('');
    const methodCounts = {};
    for (const m of summary.certain) {
      methodCounts[m.method] = (methodCounts[m.method] || 0) + 1;
    }
    lines.push('| Method | Count |');
    lines.push('| --- | ---: |');
    for (const [method, count] of Object.entries(methodCounts)) {
      lines.push(`| \`${method}\` | ${count} |`);
    }
    lines.push('');

    lines.push('## Reference Products Verification (8 Products)');
    lines.push('');
    lines.push('| Cardmarket ID | Label | Cardmarket Name | Match Status | Poképédia Page | Method | EAN | FR Date | Boosters | Promos |');
    lines.push('| ---: | --- | --- | --- | --- | --- | --- | --- | ---: | ---: |');
    for (const ref of REFERENCE_PRODUCTS) {
      const cm = cmById.get(ref.id);
      const matched = summary.certain.find((m) => m.cardmarketProduct?.cardmarketProductId === ref.id);
      if (matched) {
        const p = matched.product;
        lines.push(
          `| ${ref.id} | ${ref.label} | ${cm?.name ?? '—'} | **certain** | ${p.pokepediaTitle} | \`${matched.method}\` | ${p.ean ?? '—'} | ${p.releaseDateFr ?? '—'} (${p.releaseDatePrecision}) | ${p.boosterCount ?? '—'} | ${p.promoCards.length} |`,
        );
      } else {
        const amb = summary.ambiguous.find((m) => m.candidateProductIds.includes(ref.id));
        if (amb) {
          lines.push(
            `| ${ref.id} | ${ref.label} | ${cm?.name ?? '—'} | **ambiguous** | ${amb.product.pokepediaTitle} | — | ${amb.product.ean ?? '—'} | ${amb.product.releaseDateFr ?? '—'} | ${amb.product.boosterCount ?? '—'} | ${amb.product.promoCards.length} |`,
          );
        } else {
          const candidates = findReferenceCandidates(pokeCatalog.products, ref.id, cm?.name, ref.label);
          const hint = candidates.length > 0
            ? `Candidates: ${candidates.map((c) => `\`${c.pokepediaTitle}\``).join(', ')}`
            : 'No Poképédia page found';
          lines.push(
            `| ${ref.id} | ${ref.label} | ${cm?.name ?? 'not in sealed catalogue'} | **unmatched** | ${hint} | — | — | — | — | — |`,
          );
        }
      }
    }
    lines.push('');

    lines.push('## 30th Celebration Mini Tins Verification (10 Products)');
    lines.push('');
    lines.push('| Cardmarket ID | Cardmarket Name | Match Status | Variant Key | Variant Label | Method |');
    lines.push('| ---: | --- | --- | --- | --- | --- |');
    for (const id of MINI_TIN_30TH_IDS) {
      const cm = cmById.get(id);
      const matched = summary.certain.find((m) => m.cardmarketProduct?.cardmarketProductId === id);
      if (matched) {
        lines.push(
          `| ${id} | ${cm?.name ?? '—'} | **certain** | \`${matched.variantKey}\` | ${matched.product.variantLabel ?? '—'} | \`${matched.method}\` |`,
        );
      } else {
        lines.push(`| ${id} | ${cm?.name ?? 'not found'} | **unmatched** | — | — | — |`);
      }
    }
    lines.push('');

    lines.push('## Unmatched Causes Breakdown');
    lines.push('');
    const missingNomen = summary.unmatched.filter((m) => !m.product.nameEn).length;
    const frenchExclusive = summary.unmatched.filter((m) => m.product.nameEn && m.product.isFrenchExclusive).length;
    const oldBlisterPack = summary.unmatched.filter(
      (m) => m.product.nameEn && !m.product.isFrenchExclusive && /\b(?:tripack|duopack|blister|checklane)\b/i.test(`${m.product.pokepediaTitle} ${m.product.nameEn}`),
    ).length;
    const otherWithEn = summary.unmatched.length - missingNomen - frenchExclusive - oldBlisterPack;
    lines.push('| Cause | Count | % of Unmatched |');
    lines.push('| --- | ---: | ---: |');
    lines.push(`| Missing \`nomen\` (no English name on Poképédia) | ${missingNomen} | ${pct(missingNomen, summary.unmatched.length)} |`);
    lines.push(`| Marked French-exclusive | ${frenchExclusive} | ${pct(frenchExclusive, summary.unmatched.length)} |`);
    lines.push(`| Blister / Tripack / Duopack naming divergence or absent on Cardmarket | ${oldBlisterPack} | ${pct(oldBlisterPack, summary.unmatched.length)} |`);
    lines.push(`| Other (grouped/different English title or absent on Cardmarket) | ${otherWithEn} | ${pct(otherWithEn, summary.unmatched.length)} |`);
    lines.push('');

    lines.push('## Audit Sample of Automatic Matches (30+ Across Categories)');
    lines.push('');
    lines.push('| Category | Method | Poképédia Title | EN Name | Cardmarket ID | Cardmarket Name |');
    lines.push('| --- | --- | --- | --- | ---: | --- |');
    const auditBuckets = ['etb', 'upc', 'box', 'tin', 'mini-tin', 'tripack', 'duopack', 'blister'];
    const autoMatches = summary.certain.filter((m) => m.method !== 'manual');
    const picked = new Set();
    for (const bucket of auditBuckets) {
      const candidates = autoMatches.filter(
        (m) => matcherMod.classifyPokepediaCategory(m.product) === bucket && !picked.has(m),
      );
      // Prefer sampling canonical/token/fr matches first for stricter FP inspection
      const ordered = [
        ...candidates.filter((m) => m.method === 'exact-en-tokens'),
        ...candidates.filter((m) => m.method === 'exact-en-canonical'),
        ...candidates.filter((m) => m.method === 'exact-fr-name'),
        ...candidates.filter((m) => m.method === 'exact-en-name'),
      ];
      for (const item of ordered.slice(0, 5)) {
        picked.add(item);
        lines.push(
          `| \`${bucket}\` | \`${item.method}\` | ${item.product.pokepediaTitle} | ${item.product.nameEn ?? '—'} | ${item.cardmarketProduct?.cardmarketProductId ?? '—'} | ${item.cardmarketProduct?.name ?? '—'} |`,
        );
      }
    }
    lines.push('');

    lines.push('## Examples of Avoided False Positives / Collisions');
    lines.push('');
    if (summary.avoidedFalsePositives.length === 0) {
      lines.push('_None recorded._');
    } else {
      for (const ex of summary.avoidedFalsePositives.slice(0, 20)) {
        lines.push(
          `- **${ex.pokepediaTitle}** (\`${ex.variantKey}\`): ${ex.reason} — candidates: ${ex.candidateNames.slice(0, 4).map((n) => `"${n}"`).join(', ')}`,
        );
      }
    }
    lines.push('');

    lines.push('## Extraction Errors');
    lines.push('');
    if (pokeCatalog.errors.length === 0) {
      lines.push('_No extraction errors._');
    } else {
      for (const err of pokeCatalog.errors.slice(0, 30)) {
        lines.push(`- \`${err.stage}\` on **${err.target}**: ${err.message}`);
      }
    }
    lines.push('');

    lines.push('## Cases Requiring Manual Decision (Sample)');
    lines.push('');
    if (summary.ambiguous.length === 0) {
      lines.push('_No ambiguous matches._');
    } else {
      for (const m of summary.ambiguous.slice(0, 25)) {
        lines.push(
          `- **${m.product.pokepediaTitle}** (\`${m.variantKey}\`, EN: \`${m.product.nameEn ?? '—'}\`) — ${m.reason} — candidate IDs: \`${m.candidateProductIds.join(', ')}\``,
        );
      }
    }
    lines.push('');

    const reportPath = path.join(REPO_ROOT, 'docs', 'reports', 'pokepedia-dry-run-report.md');
    await mkdir(path.dirname(reportPath), { recursive: true });
    await writeFile(reportPath, `${lines.join('\n')}\n`, 'utf8');
    console.log(`Report written to ${reportPath}`);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
