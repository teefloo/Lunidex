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

const PASS_1_BASELINE = {
  totalProducts: 849,
  certainCount: 415,
  certainPct: '48.9%',
  ambiguousCount: 12,
  unmatchedCount: 422,
  referenceMatched: '8/8',
};

function classifyEra(product) {
  const hay = `${product.pokepediaTitle ?? ''} ${product.nameFr ?? ''} ${product.nameEn ?? ''} ${(product.expansions ?? []).join(' ')}`.toLowerCase();
  if (/\b(?:me\d|mega[\s-]?evolution|méga[\s-]?évolution|30e\s+anniversaire|30th\s+celebration|phantasmal\s+flames|flammes\s+fantasmagoriques|perfect\s+order|équilibre\s+parfait|chaos\s+rising|chaos\s+ascendant|pitch\s+black|nuit\s+noire|delta\s+reign|règne\s+delta)\b/.test(hay)) {
    return 'ME/30th';
  }
  if (/\b(?:ev\d|sv\d|scarlet\s*(?:&|and)\s*violet|écarlate\s+et\s+violet|paldean\s+fates|destinées\s+de\s+paldea|temporal\s+forces|forces\s+temporelles|twilight\s+masquerade|mascarade\s+crépusculaire|shrouded\s+fable|fable\s+nébuleuse|stellar\s+crown|couronne\s+stellaire|surging\s+sparks|étincelles\s+déferlantes|prismatic\s+evolutions|évolutions\s+prismatiques|journey\s+together|aventures\s+ensemble|destined\s+rivals|rivalités\s+destinées|black\s+bolt|white\s+flare|foudre\s+noire|flamme\s+blanche|paradox\s+rift|faille\s+paradoxe|obsidian\s+flames|flammes\s+obsidiennes)\b/.test(hay)) {
    return 'SV/EV';
  }
  if (/\b(?:eb\d|swsh\d|sword\s*(?:&|and)\s*shield|épée\s+et\s+bouclier|crown\s+zenith|zénith\s+suprême|silver\s+tempest|tempête\s+argentée|lost\s+origin|origine\s+perdue|astral\s+radiance|astres\s+radieux|brilliant\s+stars|stars\s+étincelantes|fusion\s+strike|poing\s+de\s+fusion|evolving\s+skies|évolutions\s+célestes|chilling\s+reign|règne\s+de\s+glace|battle\s+styles|styles\s+de\s+combat|shining\s+fates|destinées\s+radieuses|vivid\s+voltage|voltage\s+éclatant|champion'?s?\s+path|darkness\s+ablaze|ténèbres\s+embrasées|rebel\s+clash|clash\s+des\s+rebelles|celebrations|célébrations|pok[eé]mon\s+go)\b/.test(hay)) {
    return 'SWSH/EB';
  }
  if (/\b(?:sl\d|sm\d|sun\s*(?:&|and)\s*moon|soleil\s+et\s+lune|ultra\s+prism|forbidden\s+light|celestial\s+storm|lost\s+thunder|team\s+up|unbroken\s+bonds|unified\s+minds|cosmic\s+eclipse|hidden\s+fates|guardians\s+rising|burning\s+shadows|crimson\s+invasion|shining\s+legends|légendes\s+brillantes|-gx\b|\bgx\b)\b/.test(hay)) {
    return 'SM/SL';
  }
  if (/\b(?:xy\d|\bxy\b|evolutions|évolutions|steam\s+siege|fates\s+collide|generations|générations|breakpoint|breakthrough|ancient\s+origins|roaring\s+skies|primal\s+clash|phantom\s+forces|furious\s+fists|flashfire)\b/.test(hay)) {
    return 'XY';
  }
  if (/\b(?:nb\d|bw\d|black\s*(?:&|and)\s*white|noir\s*(?:&|et)\s*blanc|plasma|dragons?\s+exalted|dark\s+explorers|next\s+destinies|noble\s+victories|emerging\s+powers|legendary\s+treasures|boundaries\s+crossed)\b/.test(hay)) {
    return 'BW/NB';
  }
  if (/\b(?:dp\d|hgss\d|diamond\s*(?:&|and)\s*pearl|diamant\s*(?:&|et)\s*perle|platinum|platine|heartgold|soulsilver|triumphant|undaunted|unleashed|lv\.?x|niv\.?x)\b/.test(hay)) {
    return 'DP/HGSS';
  }
  const yearMatch = (product.releaseDateFr ?? '').match(/^(\d{4})/);
  if (yearMatch) {
    const y = Number(yearMatch[1]);
    if (y >= 2026) return 'ME/30th';
    if (y >= 2023) return 'SV/EV';
    if (y >= 2020) return 'SWSH/EB';
    if (y >= 2017) return 'SM/SL';
    if (y >= 2014) return 'XY';
    if (y >= 2011) return 'BW/NB';
    if (y >= 2007) return 'DP/HGSS';
  }
  return 'other';
}

function isLikelyAbsentOrUnmatchable(product) {
  if (product.isFrenchExclusive) return true;
  if (!product.nameEn) return true;
  return false;
}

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
    lines.push('## Summary Metrics (Before → Pass 1 → Final)');
    lines.push('');
    lines.push('| Metric | Before | Pass 1 | Final | Total Delta |');
    lines.push('| --- | ---: | ---: | ---: | ---: |');
    const certainDelta = summary.certainCount - PREVIOUS_BASELINE.certainCount;
    const ambigDelta = summary.ambiguousCount - PREVIOUS_BASELINE.ambiguousCount;
    const unmatchDelta = summary.unmatchedCount - PREVIOUS_BASELINE.unmatchedCount;
    const refMatchedCount = REFERENCE_PRODUCTS.filter((ref) =>
      summary.certain.some((m) => m.cardmarketProduct?.cardmarketProductId === ref.id),
    ).length;
    lines.push(`| Physical products extracted | ${PREVIOUS_BASELINE.totalProducts} | ${PASS_1_BASELINE.totalProducts} | ${summary.totalProducts} | ${summary.totalProducts - PREVIOUS_BASELINE.totalProducts >= 0 ? '+' : ''}${summary.totalProducts - PREVIOUS_BASELINE.totalProducts} |`);
    lines.push(`| **Certain matches** | **${PREVIOUS_BASELINE.certainCount}** (${PREVIOUS_BASELINE.certainPct}) | **${PASS_1_BASELINE.certainCount}** (${PASS_1_BASELINE.certainPct}) | **${summary.certainCount}** (${pct(summary.certainCount, summary.totalProducts)}) | **${certainDelta >= 0 ? '+' : ''}${certainDelta}** |`);
    lines.push(`| **Ambiguous matches** | ${PREVIOUS_BASELINE.ambiguousCount} | ${PASS_1_BASELINE.ambiguousCount} | ${summary.ambiguousCount} (${pct(summary.ambiguousCount, summary.totalProducts)}) | ${ambigDelta >= 0 ? '+' : ''}${ambigDelta} |`);
    lines.push(`| **Unmatched** | ${PREVIOUS_BASELINE.unmatchedCount} | ${PASS_1_BASELINE.unmatchedCount} | ${summary.unmatchedCount} (${pct(summary.unmatchedCount, summary.totalProducts)}) | ${unmatchDelta >= 0 ? '+' : ''}${unmatchDelta} |`);
    lines.push(`| **Reference products matched** | ${PREVIOUS_BASELINE.referenceMatched} | **${PASS_1_BASELINE.referenceMatched}** | **${refMatchedCount}/${REFERENCE_PRODUCTS.length}** | +${refMatchedCount - 5} |`);
    lines.push(`| Poképédia pages fetched | — | 803 | ${pokeCatalog.pageCount} | — |`);
    lines.push(`| Redirects followed | — | 0 | ${pokeCatalog.redirectCount} | — |`);
    lines.push(`| Multi-infobox pages | — | 0 | ${multiInfoboxPages.size} | — |`);
    lines.push(`| Cardmarket sealed products | — | 4565 | ${cmProducts.length} | — |`);
    lines.push(`| Extraction errors | — | 0 | ${pokeCatalog.errorCount} | — |`);
    lines.push(`| Avoided false positives / collisions | — | 15 | ${summary.avoidedFalsePositives.length} | — |`);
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

    lines.push('## Coverage by Canonical Category (Raw % vs Matchable %)');
    lines.push('');
    lines.push('> **Estimated absent/FR-only**: unmatched products flagged as `isFrenchExclusive` or missing `nomen` (no English title on Poképédia). **Matchable**: `total - estimated absent/FR-only`.');
    lines.push('');
    lines.push('| Category | Total | Certain | Ambiguous | Unmatched | Est. Absent / No-EN | Matchable | Raw % | Matchable % |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
    const absentByCat = {};
    for (const m of summary.unmatched) {
      if (isLikelyAbsentOrUnmatchable(m.product)) {
        const c = matcherMod.classifyPokepediaCategory(m.product);
        absentByCat[c] = (absentByCat[c] || 0) + 1;
      }
    }
    for (const [cat, stats] of Object.entries(summary.coverageByCategory)) {
      if (stats.total === 0) continue;
      const absent = absentByCat[cat] || 0;
      const matchable = Math.max(stats.certain, stats.total - absent);
      lines.push(
        `| \`${cat}\` | ${stats.total} | ${stats.certain} | ${stats.ambiguous} | ${stats.unmatched} | ${absent} | ${matchable} | ${pct(stats.certain, stats.total)} | ${pct(stats.certain, matchable)} |`,
      );
    }
    lines.push('');

    lines.push('## Coverage by Era (Raw % vs Matchable %)');
    lines.push('');
    const eraOrder = ['DP/HGSS', 'BW/NB', 'XY', 'SM/SL', 'SWSH/EB', 'SV/EV', 'ME/30th', 'other'];
    const eraStats = Object.fromEntries(eraOrder.map((era) => [era, { total: 0, certain: 0, ambiguous: 0, unmatched: 0, absent: 0 }]));
    for (const m of [...summary.certain, ...summary.ambiguous, ...summary.unmatched]) {
      const era = classifyEra(m.product);
      const bucket = eraStats[era];
      bucket.total += 1;
      if (m.status === 'certain') bucket.certain += 1;
      else if (m.status === 'ambiguous') bucket.ambiguous += 1;
      else {
        bucket.unmatched += 1;
        if (isLikelyAbsentOrUnmatchable(m.product)) bucket.absent += 1;
      }
    }
    lines.push('| Era | Total | Certain | Ambiguous | Unmatched | Est. Absent / No-EN | Matchable | Raw % | Matchable % |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const era of eraOrder) {
      const s = eraStats[era];
      if (s.total === 0) continue;
      const matchable = Math.max(s.certain, s.total - s.absent);
      lines.push(`| \`${era}\` | ${s.total} | ${s.certain} | ${s.ambiguous} | ${s.unmatched} | ${s.absent} | ${matchable} | ${pct(s.certain, s.total)} | ${pct(s.certain, matchable)} |`);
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
    lines.push('### Why Remaining Unmatched Items Are Excluded (Reliability Over Coverage)');
    lines.push('');
    lines.push('- **FR-exclusive store boxes & no-EN products**: Many older boxes (`Coffret Démétéros` Carrefour/Auchan/Casino/Intermarché/E.Leclerc/JouéClub/La Grande Récré, `Coffret 6 Boosters 2018–2021`, `Coffret spécial Noël 2014`) have no English name on Poképédia and no equivalent SKU on Cardmarket. Interlanguage link (`langlinks`) checks across all no-EN pages confirmed only 13 links: 12 point to generic `#section` Bulbapedia merchandise pages (not exact product titles) and 1 (`Pokémon Trading Card Game Classic`) already matches by title.');
    lines.push('- **Grouped multi-art pages without individual Cardmarket SKUs**: Several ETBs (`Ultra Prism`, `Sword & Shield`, `Battle Styles`, `Evolving Skies`, `Paradox Rift`, `Temporal Forces`, `Chilling Reign`) and Mini Tins share one Poképédia infobox across multiple distinct Cardmarket SKUs. They are never auto-mapped to a single SKU to prevent false metadata attachment.');
    lines.push('- **Legacy naming divergences**: Older tins/tripacks (`Legends of Hoenn`, `Hoenn Power`, `Kalos Power`, `Shiny Kalos`, `Powers Beyond`) include `-EX` in Poképédia titles while Cardmarket omits `EX`. We deliberately do not strip `-EX` globally to avoid colliding distinct products.');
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
