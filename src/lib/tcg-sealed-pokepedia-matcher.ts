import type { SealedMetadataMatchStatus, SealedProduct } from '@primedex/core/types/sealed';
import type { ParsedPokepediaProduct } from './tcg-sealed-pokepedia';

export type CanonicalSealedCategory =
  | 'etb'
  | 'upc'
  | 'tin'
  | 'mini-tin'
  | 'box'
  | 'blister'
  | 'tripack'
  | 'duopack'
  | 'booster'
  | 'display'
  | 'deck'
  | 'trainer-kit'
  | 'other';

export interface ManualPokepediaCardmarketMatch {
  cardmarketProductId: number;
  market?: string;
  variantKey?: string;
  note: string;
}

/**
 * Curated exact overrides verified against Cardmarket product IDs.
 * Key format: `${pokepediaTitle}::${variantKey}` or `${pokepediaTitle}`.
 */
export const MANUAL_POKEPEDIA_CARDMARKET_MATCHES: Readonly<Record<string, ManualPokepediaCardmarketMatch>> = {
  'Collection Ultra-Premium 30e Anniversaire Journée': {
    cardmarketProductId: 895577,
    market: 'FR',
    note: 'Verified via Poképédia page (Mentali / Espeon-ex promo ME 108)',
  },
  'Collection Ultra-Premium 30e Anniversaire Soirée': {
    cardmarketProductId: 895578,
    market: 'FR',
    note: 'Verified via Poképédia page (Noctali / Umbreon-ex)',
  },
  "Coffret Dresseur d'élite Méga-Évolution::mega-lucario": {
    cardmarketProductId: 834830,
    market: 'FR',
    variantKey: 'mega-lucario',
    note: 'Verified multi-variant ETB (Riolu Promo ME 010)',
  },
  "Coffret Dresseur d'élite Méga-Évolution::mega-gardevoir": {
    cardmarketProductId: 834831,
    market: 'FR',
    variantKey: 'mega-gardevoir',
    note: 'Verified multi-variant ETB (Alakazam Promo ME 009)',
  },
  'Mini-boîte 30e Anniversaire::mew-noadkoko-d-alola': {
    cardmarketProductId: 895564,
    market: 'FR',
    variantKey: 'mew-noadkoko-d-alola',
    note: 'Verified 30th Celebration Mini Tin (Mew & Alolan Exeggutor)',
  },
  'Mini-boîte 30e Anniversaire::mentali-miaouss': {
    cardmarketProductId: 895565,
    market: 'FR',
    variantKey: 'mentali-miaouss',
    note: 'Verified 30th Celebration Mini Tin (Espeon & Meowth)',
  },
  'Mini-boîte 30e Anniversaire::amphinobi-lumivole': {
    cardmarketProductId: 895566,
    market: 'FR',
    variantKey: 'amphinobi-lumivole',
    note: 'Verified 30th Celebration Mini Tin (Greninja & Volbeat)',
  },
  'Mini-boîte 30e Anniversaire::lokhlass-famignol-baudrive': {
    cardmarketProductId: 895567,
    market: 'FR',
    variantKey: 'lokhlass-famignol-baudrive',
    note: 'Verified 30th Celebration Mini Tin (Lapras & Drifloon)',
  },
  'Mini-boîte 30e Anniversaire::mewtwo-baggiguane': {
    cardmarketProductId: 895568,
    market: 'FR',
    variantKey: 'mewtwo-baggiguane',
    note: 'Verified 30th Celebration Mini Tin (Mewtwo & Scraggy)',
  },
  'Mini-boîte 30e Anniversaire::sulfura-artikodin': {
    cardmarketProductId: 895569,
    market: 'FR',
    variantKey: 'sulfura-artikodin',
    note: 'Verified 30th Celebration Mini Tin (Moltres & Articuno)',
  },
  'Mini-boîte 30e Anniversaire::salarsen-pikachu': {
    cardmarketProductId: 895570,
    market: 'FR',
    variantKey: 'salarsen-pikachu',
    note: 'Verified 30th Celebration Mini Tin (Pikachu & Toxtricity)',
  },
  'Mini-boîte 30e Anniversaire::noctali-miaouss-d-alola': {
    cardmarketProductId: 895571,
    market: 'FR',
    variantKey: 'noctali-miaouss-d-alola',
    note: 'Verified 30th Celebration Mini Tin (Umbreon & Alolan Meowth)',
  },
  'Mini-boîte 30e Anniversaire::prismillon-pikachu': {
    cardmarketProductId: 895572,
    market: 'FR',
    variantKey: 'prismillon-pikachu',
    note: 'Verified 30th Celebration Mini Tin (Pikachu & Vivillon)',
  },
  'Mini-boîte 30e Anniversaire::electhor-zorua-de-hisui': {
    cardmarketProductId: 895573,
    market: 'FR',
    variantKey: 'electhor-zorua-de-hisui',
    note: 'Verified 30th Celebration Mini Tin (Zapdos & Hisuian Zorua)',
  },
};

export interface CardmarketMatchCandidate {
  cardmarketProductId: number;
  name: string;
  categoryId: number;
  categoryName: string;
  expansionId: number;
}

export type MatchMethod =
  | 'manual'
  | 'ean'
  | 'exact-en-name'
  | 'exact-en-canonical'
  | 'exact-en-tokens'
  | 'exact-fr-name'
  | 'none';

export interface MatchedPokepediaProduct {
  product: ParsedPokepediaProduct;
  status: SealedMetadataMatchStatus;
  method: MatchMethod;
  confidence: number;
  market: string;
  variantKey: string;
  cardmarketProduct: CardmarketMatchCandidate | null;
  candidateProductIds: number[];
  reason: string;
}

export interface AvoidedFalsePositive {
  pokepediaTitle: string;
  variantKey: string;
  reason: string;
  candidateNames: string[];
}

export interface PokepediaFieldCoverage {
  total: number;
  withNameFr: number;
  withNameEn: number;
  withEan: number;
  withReleaseDateFr: number;
  withReleaseDateDay: number;
  withBoosterCount: number;
  withBoostersList: number;
  withPromoCards: number;
  withJumbo: number;
  withStamped: number;
  frenchExclusive: number;
}

export interface PokepediaMatchSummary {
  totalProducts: number;
  certainCount: number;
  ambiguousCount: number;
  unmatchedCount: number;
  certain: MatchedPokepediaProduct[];
  ambiguous: MatchedPokepediaProduct[];
  unmatched: MatchedPokepediaProduct[];
  avoidedFalsePositives: AvoidedFalsePositive[];
  coverageByCategory: Record<CanonicalSealedCategory, { total: number; certain: number; ambiguous: number; unmatched: number }>;
  fieldCoverage: PokepediaFieldCoverage;
}

export interface MatchOptions {
  market?: string;
  manualMatches?: Readonly<Record<string, ManualPokepediaCardmarketMatch>>;
  cardmarketEans?: ReadonlyMap<string, number[]>;
}

const MATCH_PRIORITY: Readonly<Record<MatchMethod, number>> = {
  manual: 6,
  ean: 5,
  'exact-en-name': 4,
  'exact-en-canonical': 3,
  'exact-en-tokens': 2,
  'exact-fr-name': 1,
  none: 0,
};

const ENGLISH_ERA_PREFIX_RE =
  /^(sun and moon|sword and shield|scarlet and violet|mega evolution|xy|black and white|diamond and pearl|heartgold and soulsilver|platinum)\s+/i;

const GENERIC_BARE_NAMES = new Set([
  'trainer kit',
  'elite trainer box',
  'ultra premium collection',
  'mini tin',
  'collector chest',
  'tin',
  'deck',
  'box',
  'booster',
  'blister',
]);

function extractEnglishEraPrefix(raw: string): string | null {
  const match = normalizeSealedName(raw).match(ENGLISH_ERA_PREFIX_RE);
  return match ? (match[1] ?? '').toLowerCase() : null;
}

const EXCLUDED_CM_EDITION_TOKENS = [
  'empty',
  'pokemon center',
  'simplified chinese',
  'japanese',
  'indonesian',
  'thai',
  'korean',
  'us version',
] as const;

const EXCLUDED_CM_WORD_RE = /\b(?:case|jp)\b/i;

/**
 * Verified FR -> EN expansion names derived from Lunidex's `CURATED_EXPANSIONS`
 * (src/lib/tcg-sealed-public-market.ts) plus standard official English set names.
 */
export const SET_NAME_FR_TO_EN: ReadonlyArray<readonly [string, string]> = [
  ['foudre noire + flamme blanche', 'black bolt + white flare'],
  ['ecarlate et violet 151', 'scarlet and violet 151'],
  ['destinees de paldea', 'paldean fates'],
  ['forces temporelles', 'temporal forces'],
  ['mascarade crepusculaire', 'twilight masquerade'],
  ['fable nebuleuse', 'shrouded fable'],
  ['couronne stellaire', 'stellar crown'],
  ['etincelles deferlantes', 'surging sparks'],
  ['evolutions prismatiques', 'prismatic evolutions'],
  ['aventures ensemble', 'journey together'],
  ['rivalites destinees', 'destined rivals'],
  ['foudre noire', 'black bolt'],
  ['flamme blanche', 'white flare'],
  ['flammes fantasmagoriques', 'phantasmal flames'],
  ['heros transcendants', 'ascended heroes'],
  ['equilibre parfait', 'perfect order'],
  ['chaos ascendant', 'chaos rising'],
  ['nuit noire', 'pitch black'],
  ['30e anniversaire', '30th celebration'],
  ['mega evolution', 'mega evolution'],
  ['zenith supreme', 'crown zenith'],
  ['tempete argentee', 'silver tempest'],
  ['origine perdue', 'lost origin'],
  ['astres radieux', 'astral radiance'],
  ['stars etincelantes', 'brilliant stars'],
  ['poing de fusion', 'fusion strike'],
  ['evolutions celestes', 'evolving skies'],
  ['regne de glace', 'chilling reign'],
  ['styles de combat', 'battle styles'],
  ['destinees radieuses', 'shining fates'],
  ['voltage eclatant', 'vivid voltage'],
  ['la voie du maitre', 'champions path'],
  ['tenebres embrasees', 'darkness ablaze'],
  ['clashe des rebelles', 'rebel clash'],
  ['epee et bouclier', 'sword and shield'],
  ['soleil et lune', 'sun and moon'],
  ['ecarlate et violet', 'scarlet and violet'],
];

const STOP_WORDS = new Set(['the', 'and', 'of']);

function stripDiacritics(input: string): string {
  return input.normalize('NFKD').replace(/\p{Diacritic}/gu, '');
}

/**
 * Deterministic normalization for exact sealed-product matching.
 * Preserves distinguishing variant tokens (lucario, gardevoir, day/night,
 * pokemon center, jumbo, mini tin, display, bundle, deck, etc.).
 */
export function normalizeSealedName(raw: string): string {
  return stripDiacritics(raw)
    .toLowerCase()
    .replace(/[\u2018\u2019\u201A\u201B`]/g, "'")
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/&/g, ' and ')
    .replace(/['']/g, ' ')
    .replace(/\bpok[e]?mon\b/g, 'pokemon')
    .replace(/[-/:,;|()[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extended deterministic canonicalization used for era-prefix-stripped and
 * token-set exact matching. Never performs fuzzy similarity.
 */
export function normalizeCanonicalSealedName(raw: string): string {
  return normalizeSealedName(raw)
    .replace(ENGLISH_ERA_PREFIX_RE, '')
    .replace(/\bteracristal\b/g, '')
    .replace(/\bultra chimere\b/g, '')
    .replace(/\bmega\s+(ultra premium)\b/g, '$1')
    .replace(/\bthree pack blisters?\b/g, '3 pack blister')
    .replace(/\btwo pack blisters?\b/g, '2 pack blister')
    .replace(/\beraser blisters?\b/g, 'eraser 2 pack blister')
    .replace(/\bblisters\b/g, 'blister')
    .replace(/\bcollectors?\s+tins?\b/g, 'tin')
    .replace(/\btins\b/g, 'tin')
    .replace(/\beu version\b/g, '')
    .replace(/\blvl\s*\.?\s*x\b/g, 'lv x')
    .replace(/\blv\s*\.?\s*x\b/g, 'lv x')
    .replace(/\b(tin)\b(?=.*\b\1\b)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildCanonicalTokenKey(raw: string): string {
  const tokens = normalizeCanonicalSealedName(raw)
    .split(' ')
    .filter((token) => token && !STOP_WORDS.has(token));
  return [...new Set(tokens)].sort().join(' ');
}

function translateFrToEnNormalized(rawFr: string): string {
  let text = normalizeSealedName(rawFr);
  for (const [fr, en] of SET_NAME_FR_TO_EN) {
    if (text.includes(fr)) {
      text = text.replace(fr, en);
    }
  }
  return text
    .replace(/\bcoffret dresseur d elite\b/g, 'elite trainer box')
    .replace(/\bcollection ultra premium\b/g, 'ultra premium collection')
    .replace(/\bmini boite\b/g, 'mini tin')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isExcludedCardmarketCandidate(
  candidate: Pick<CardmarketMatchCandidate, 'name'>,
  pokeNormCombined: string,
  pokeCategory: CanonicalSealedCategory,
): boolean {
  const cmNorm = normalizeSealedName(candidate.name);
  for (const token of EXCLUDED_CM_EDITION_TOKENS) {
    if (cmNorm.includes(token) && !pokeNormCombined.includes(token)) {
      return true;
    }
  }
  if (EXCLUDED_CM_WORD_RE.test(cmNorm) && !EXCLUDED_CM_WORD_RE.test(pokeNormCombined)) {
    return true;
  }
  if (/\bdisplay\b/.test(cmNorm) && pokeCategory !== 'display' && !/\bdisplay\b/.test(pokeNormCombined)) {
    return true;
  }
  return false;
}
/**
 * Maps Cardmarket category ID/name and product name into a canonical bucket.
 */
export function classifyCardmarketCategory(
  product: Pick<CardmarketMatchCandidate, 'categoryId' | 'categoryName' | 'name'>,
): CanonicalSealedCategory {
  const name = normalizeSealedName(product.name);
  if (/ultra[\s-]?premium/.test(name)) return 'upc';
  if (/elite trainer box|\betb\b/.test(name)) return 'etb';
  if (/mini[\s-]?tin/.test(name)) return 'mini-tin';
  if (/tri[\s-]?pack|3[\s-]?pack blister|three[\s-]?pack/.test(name)) return 'tripack';
  if (/duo[\s-]?pack|2[\s-]?pack blister|two[\s-]?pack/.test(name)) return 'duopack';

  switch (product.categoryId) {
    case 1016:
      return 'etb';
    case 1014:
      return 'tin';
    case 1015:
      return 'box';
    case 1083:
      return 'blister';
    case 52:
      return 'booster';
    case 53:
      return 'display';
    case 54:
      return 'deck';
    case 1013:
      return 'trainer-kit';
    default:
      break;
  }

  const cat = normalizeSealedName(product.categoryName);
  if (cat.includes('elite trainer')) return 'etb';
  if (cat.includes('tin')) return 'tin';
  if (cat.includes('box')) return 'box';
  if (cat.includes('blister')) return 'blister';
  if (cat.includes('display')) return 'display';
  if (cat.includes('booster')) return 'booster';
  if (cat.includes('deck')) return 'deck';
  if (cat.includes('trainer kit')) return 'trainer-kit';
  return 'other';
}

/**
 * Maps a Poképédia `type` field + title/English name into a canonical bucket.
 */
export function classifyPokepediaCategory(
  product: Pick<ParsedPokepediaProduct, 'productType' | 'nameFr' | 'nameEn' | 'pokepediaTitle'>,
): CanonicalSealedCategory {
  const combined = normalizeSealedName(
    [product.nameFr ?? '', product.nameEn ?? '', product.pokepediaTitle].join(' '),
  );
  if (/ultra[\s-]?premium/.test(combined)) return 'upc';
  if (/dresseur d elite|elite trainer box|\betb\b/.test(combined)) return 'etb';
  if (/mini[\s-]?boite|mini[\s-]?tin/.test(combined)) return 'mini-tin';
  if (/tri[\s-]?pack|three[\s-]?pack/.test(combined)) return 'tripack';
  if (/duo[\s-]?pack|two[\s-]?pack/.test(combined)) return 'duopack';
  if (/display/.test(combined)) return 'display';
  if (/deck/.test(combined)) return 'deck';

  const typeNorm = normalizeSealedName(product.productType ?? '');
  if (typeNorm === 'coffret') return 'box';
  if (typeNorm === 'pokebox' || typeNorm === 'tin') return 'tin';
  if (typeNorm === 'pack') return 'blister';
  if (typeNorm === 'kit') return 'trainer-kit';
  if (typeNorm === 'booster') return 'booster';
  if (typeNorm === 'display') return 'display';
  if (typeNorm === 'deck') return 'deck';
  return 'other';
}

export function areCategoriesCompatible(
  pokeCategory: CanonicalSealedCategory,
  cmCategory: CanonicalSealedCategory,
  pokeNorm = '',
  cmNorm = '',
): boolean {
  if (pokeCategory === cmCategory) return true;
  if (pokeCategory === 'other' || cmCategory === 'other') return true;
  // UPC can be listed under Cardmarket "Box Set" (1015)
  if (pokeCategory === 'upc' && cmCategory === 'box') return true;
  if (cmCategory === 'upc' && pokeCategory === 'box') return true;
  // Mini-tin can be listed under Cardmarket "Tin" (1014)
  if (pokeCategory === 'mini-tin' && cmCategory === 'tin') return true;
  if (cmCategory === 'mini-tin' && pokeCategory === 'tin') return true;
  // Collector Chest can be listed as either Box Set or Tin
  if (
    ((pokeCategory === 'box' && cmCategory === 'tin') || (pokeCategory === 'tin' && cmCategory === 'box')) &&
    (pokeNorm.includes('collector chest') || cmNorm.includes('collector chest'))
  ) {
    return true;
  }
  // Mythical Pokémon Collection can be listed under Cardmarket Box Set vs Poképédia pack
  if (
    ((pokeCategory === 'blister' && cmCategory === 'box') || (pokeCategory === 'box' && cmCategory === 'blister')) &&
    (pokeNorm.includes('mythical') || cmNorm.includes('mythical'))
  ) {
    return true;
  }
  // Tripack / Duopack can be listed under Cardmarket "Blister" (1083)
  if ((pokeCategory === 'tripack' || pokeCategory === 'duopack') && cmCategory === 'blister') return true;
  if ((cmCategory === 'tripack' || cmCategory === 'duopack') && pokeCategory === 'blister') return true;
  // Box <-> Blister only when both explicitly mention blister, pin, or tech sticker
  if ((pokeCategory === 'box' && cmCategory === 'blister') || (pokeCategory === 'blister' && cmCategory === 'box')) {
    const hasSharedFormat = ['blister', 'pin', 'tech sticker'].some(
      (kw) => pokeNorm.includes(kw) && cmNorm.includes(kw),
    );
    if (hasSharedFormat) return true;
  }
  // ETB can occasionally be placed under Box Set
  if (pokeCategory === 'etb' && cmCategory === 'box') return true;
  return false;
}

const DISTINGUISHING_VARIANT_TOKENS = [
  'lucario',
  'gardevoir',
  'journee',
  'soiree',
  'day',
  'night',
  'evening',
  'dusk',
  'dawn',
  'single strike',
  'rapid strike',
  'shadow rider',
  'ice rider',
  'sword',
  'shield',
  'red',
  'blue',
  'gold',
  'silver',
  'black',
  'white',
  'violet',
  'scarlet',
  'sun',
  'moon',
  'spring',
  'fall',
  'summer',
  'winter',
  '2015',
  '2016',
  '2017',
  '2018',
  '2019',
  '2020',
  '2021',
  '2022',
  '2023',
  '2024',
  '2025',
  '2026',
  'pokemon center',
  'jumbo',
  'mini tin',
  'display',
  'bundle',
  'deck',
  'staff',
  'prerelease',
] as const;

function hasConflictingVariantToken(pokeNorm: string, cmNorm: string): boolean {
  for (const token of DISTINGUISHING_VARIANT_TOKENS) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`);
    const pHas = re.test(pokeNorm);
    const cHas = re.test(cmNorm);
    if (pHas !== cHas) return true;
  }
  return false;
}

function emptyCategoryStats(): Record<CanonicalSealedCategory, { total: number; certain: number; ambiguous: number; unmatched: number }> {
  return {
    etb: { total: 0, certain: 0, ambiguous: 0, unmatched: 0 },
    upc: { total: 0, certain: 0, ambiguous: 0, unmatched: 0 },
    tin: { total: 0, certain: 0, ambiguous: 0, unmatched: 0 },
    'mini-tin': { total: 0, certain: 0, ambiguous: 0, unmatched: 0 },
    box: { total: 0, certain: 0, ambiguous: 0, unmatched: 0 },
    blister: { total: 0, certain: 0, ambiguous: 0, unmatched: 0 },
    tripack: { total: 0, certain: 0, ambiguous: 0, unmatched: 0 },
    duopack: { total: 0, certain: 0, ambiguous: 0, unmatched: 0 },
    booster: { total: 0, certain: 0, ambiguous: 0, unmatched: 0 },
    display: { total: 0, certain: 0, ambiguous: 0, unmatched: 0 },
    deck: { total: 0, certain: 0, ambiguous: 0, unmatched: 0 },
    'trainer-kit': { total: 0, certain: 0, ambiguous: 0, unmatched: 0 },
    other: { total: 0, certain: 0, ambiguous: 0, unmatched: 0 },
  };
}

/**
 * Matches parsed Poképédia products against Cardmarket sealed products using
 * deterministic exact rules only (never auto-matches on fuzzy similarity).
 */
export function matchPokepediaToCardmarket(
  pokepediaProducts: readonly ParsedPokepediaProduct[],
  cardmarketProducts: readonly Pick<SealedProduct, 'cardmarketProductId' | 'name' | 'categoryId' | 'categoryName' | 'expansionId'>[],
  options: MatchOptions = {},
): PokepediaMatchSummary {
  const defaultMarket = options.market ?? 'FR';
  const manualMatches = options.manualMatches ?? MANUAL_POKEPEDIA_CARDMARKET_MATCHES;
  const cardmarketEans = options.cardmarketEans;

  const byId = new Map<number, CardmarketMatchCandidate>();
  const byNormalizedName = new Map<string, CardmarketMatchCandidate[]>();
  const byCanonicalName = new Map<string, CardmarketMatchCandidate[]>();
  const byTokenKey = new Map<string, CardmarketMatchCandidate[]>();

  const pushToMap = (map: Map<string, CardmarketMatchCandidate[]>, key: string, candidate: CardmarketMatchCandidate) => {
    if (!key) return;
    const list = map.get(key);
    if (list) {
      list.push(candidate);
    } else {
      map.set(key, [candidate]);
    }
  };

  for (const cm of cardmarketProducts) {
    const candidate: CardmarketMatchCandidate = {
      cardmarketProductId: cm.cardmarketProductId,
      name: cm.name,
      categoryId: cm.categoryId,
      categoryName: cm.categoryName,
      expansionId: cm.expansionId,
    };
    byId.set(cm.cardmarketProductId, candidate);

    pushToMap(byNormalizedName, normalizeSealedName(cm.name), candidate);
    pushToMap(byCanonicalName, normalizeCanonicalSealedName(cm.name), candidate);
    const tokKey = buildCanonicalTokenKey(cm.name);
    if (tokKey.split(' ').length >= 2) {
      pushToMap(byTokenKey, tokKey, candidate);
    }
  }

  const results: MatchedPokepediaProduct[] = [];
  const avoidedFalsePositives: AvoidedFalsePositive[] = [];

  for (const product of pokepediaProducts) {
    const pokeCat = classifyPokepediaCategory(product);
    const pokeNormCombined = normalizeSealedName(
      [product.pokepediaTitle, product.nameFr ?? '', product.nameEn ?? '', product.variantLabel ?? ''].join(' '),
    );
    const manualKeyWithVariant = `${product.pokepediaTitle}::${product.variantKey}`;
    const manual = manualMatches[manualKeyWithVariant] ?? manualMatches[product.pokepediaTitle];

    if (manual) {
      const target = byId.get(manual.cardmarketProductId) ?? null;
      if (target) {
        results.push({
          product,
          status: 'certain',
          method: 'manual',
          confidence: 1,
          market: manual.market ?? defaultMarket,
          variantKey: manual.variantKey ?? product.variantKey,
          cardmarketProduct: target,
          candidateProductIds: [target.cardmarketProductId],
          reason: `Manual override: ${manual.note}`,
        });
        continue;
      }
      results.push({
        product,
        status: 'unmatched',
        method: 'none',
        confidence: 0,
        market: manual.market ?? defaultMarket,
        variantKey: manual.variantKey ?? product.variantKey,
        cardmarketProduct: null,
        candidateProductIds: [manual.cardmarketProductId],
        reason: `Manual override target ${manual.cardmarketProductId} not found in Cardmarket catalogue`,
      });
      continue;
    }

    // 1. Exact EAN match (when Cardmarket EAN lookup map is provided)
    if (product.ean && cardmarketEans) {
      const ids = (cardmarketEans.get(product.ean) ?? []).filter((id) => byId.has(id));
      if (ids.length === 1) {
        const target = byId.get(ids[0]!)!;
        const cmCat = classifyCardmarketCategory(target);
        if (areCategoriesCompatible(pokeCat, cmCat)) {
          results.push({
            product,
            status: 'certain',
            method: 'ean',
            confidence: 0.99,
            market: defaultMarket,
            variantKey: product.variantKey,
            cardmarketProduct: target,
            candidateProductIds: [target.cardmarketProductId],
            reason: `Unique EAN match (${product.ean})`,
          });
          continue;
        }
        avoidedFalsePositives.push({
          pokepediaTitle: product.pokepediaTitle,
          variantKey: product.variantKey,
          reason: `EAN matched incompatible category (${pokeCat} vs ${cmCat})`,
          candidateNames: [target.name],
        });
      } else if (ids.length > 1) {
        const candidates = ids.map((id) => byId.get(id)!);
        results.push({
          product,
          status: 'ambiguous',
          method: 'none',
          confidence: 0,
          market: defaultMarket,
          variantKey: product.variantKey,
          cardmarketProduct: null,
          candidateProductIds: ids,
          reason: `Multiple Cardmarket products share EAN ${product.ean}`,
        });
        avoidedFalsePositives.push({
          pokepediaTitle: product.pokepediaTitle,
          variantKey: product.variantKey,
          reason: `Multiple products share EAN ${product.ean}`,
          candidateNames: candidates.map((c) => c.name),
        });
        continue;
      }
    }

    const tryLookup = (
      rawName: string | null,
      indexMap: Map<string, CardmarketMatchCandidate[]>,
      keyFn: (s: string) => string,
      method: Exclude<MatchMethod, 'manual' | 'ean' | 'none'>,
      confidence: number,
      requireMinTokens = 1,
    ): 'matched' | 'ambiguous' | 'none' => {
      if (!rawName) return 'none';
      const key = keyFn(rawName);
      if (!key) return 'none';
      if (requireMinTokens > 1 && key.split(' ').length < requireMinTokens) return 'none';
      const rawMatches = indexMap.get(key);
      if (!rawMatches || rawMatches.length === 0) return 'none';

      const normForCheck = normalizeSealedName(rawName);
      const canonForCheck = normalizeCanonicalSealedName(rawName);
      const pEra = extractEnglishEraPrefix(rawName);

      if (
        (method === 'exact-en-canonical' || method === 'exact-en-tokens') &&
        GENERIC_BARE_NAMES.has(canonForCheck)
      ) {
        return 'none';
      }

      const compatible = rawMatches.filter((candidate) => {
        if (isExcludedCardmarketCandidate(candidate, pokeNormCombined, pokeCat)) return false;
        const cmCat = classifyCardmarketCategory(candidate);
        const cmNorm = normalizeSealedName(candidate.name);
        if (!areCategoriesCompatible(pokeCat, cmCat, normForCheck, cmNorm)) return false;
        const cmEra = extractEnglishEraPrefix(candidate.name);
        if (pEra && cmEra && pEra !== cmEra) return false;
        const cmCompare = method === 'exact-en-name' || method === 'exact-fr-name'
          ? cmNorm
          : normalizeCanonicalSealedName(candidate.name);
        const pCompare = method === 'exact-en-name' || method === 'exact-fr-name'
          ? normForCheck
          : canonForCheck;
        if (hasConflictingVariantToken(pCompare, cmCompare)) return false;
        return true;
      });

      if (compatible.length === 0) {
        avoidedFalsePositives.push({
          pokepediaTitle: product.pokepediaTitle,
          variantKey: product.variantKey,
          reason: `${method} rejected excluded edition, incompatible category, or variant token`,
          candidateNames: rawMatches.map((c) => c.name),
        });
        return 'none';
      }

      if (compatible.length === 1) {
        const target = compatible[0]!;
        results.push({
          product,
          status: 'certain',
          method,
          confidence,
          market: defaultMarket,
          variantKey: product.variantKey,
          cardmarketProduct: target,
          candidateProductIds: [target.cardmarketProductId],
          reason: `Unique ${method} match`,
        });
        return 'matched';
      }

      results.push({
        product,
        status: 'ambiguous',
        method: 'none',
        confidence: 0,
        market: defaultMarket,
        variantKey: product.variantKey,
        cardmarketProduct: null,
        candidateProductIds: compatible.map((c) => c.cardmarketProductId),
        reason: `Multiple Cardmarket products match ${method} "${rawName}"`,
      });
      avoidedFalsePositives.push({
        pokepediaTitle: product.pokepediaTitle,
        variantKey: product.variantKey,
        reason: `Multiple candidates for ${method} "${rawName}"`,
        candidateNames: compatible.map((c) => c.name),
      });
      return 'ambiguous';
    };

    const enOutcome = tryLookup(product.nameEn, byNormalizedName, normalizeSealedName, 'exact-en-name', 0.96);
    if (enOutcome === 'matched' || enOutcome === 'ambiguous') continue;

    const enCanonOutcome = tryLookup(product.nameEn, byCanonicalName, normalizeCanonicalSealedName, 'exact-en-canonical', 0.93);
    if (enCanonOutcome === 'matched' || enCanonOutcome === 'ambiguous') continue;

    const enTokenOutcome = tryLookup(product.nameEn, byTokenKey, buildCanonicalTokenKey, 'exact-en-tokens', 0.90, 2);
    if (enTokenOutcome === 'matched' || enTokenOutcome === 'ambiguous') continue;

    const frOutcome = tryLookup(product.nameFr, byNormalizedName, normalizeSealedName, 'exact-fr-name', 0.94);
    if (frOutcome === 'matched' || frOutcome === 'ambiguous') continue;

    if (product.nameFr) {
      const translatedFr = translateFrToEnNormalized(product.nameFr);
      const frTransOutcome = tryLookup(translatedFr, byCanonicalName, normalizeCanonicalSealedName, 'exact-fr-name', 0.88);
      if (frTransOutcome === 'matched' || frTransOutcome === 'ambiguous') continue;
    }

    results.push({
      product,
      status: 'unmatched',
      method: 'none',
      confidence: 0,
      market: defaultMarket,
      variantKey: product.variantKey,
      cardmarketProduct: null,
      candidateProductIds: [],
      reason: 'No exact deterministic match found',
    });
  }

  // Deduplication pass: detect collisions on (cardmarketProductId, market, variantKey)
  const claims = new Map<string, MatchedPokepediaProduct[]>();
  for (const r of results) {
    if (r.status !== 'certain' || !r.cardmarketProduct) continue;
    const key = `${r.cardmarketProduct.cardmarketProductId}::${r.market}::${r.variantKey}`;
    const existing = claims.get(key);
    if (existing) {
      existing.push(r);
    } else {
      claims.set(key, [r]);
    }
  }

  for (const group of claims.values()) {
    if (group.length <= 1) continue;
    let bestPriority = -1;
    for (const item of group) {
      const p = MATCH_PRIORITY[item.method];
      if (p > bestPriority) bestPriority = p;
    }
    const winners = group.filter((item) => MATCH_PRIORITY[item.method] === bestPriority);
    const demoteAll = winners.length > 1;
    const targetName = group[0]?.cardmarketProduct?.name ?? 'unknown';

    for (const item of group) {
      if (!demoteAll && winners[0] === item) continue;
      const targetId = item.cardmarketProduct?.cardmarketProductId;
      item.status = 'ambiguous';
      item.method = 'none';
      item.confidence = 0;
      item.cardmarketProduct = null;
      item.candidateProductIds = targetId ? [targetId] : [];
      item.reason = demoteAll
        ? `Duplicate collision on Cardmarket product "${targetName}" (${targetId ?? '?'})`
        : `Lost collision tie-break on Cardmarket product "${targetName}"`;
      avoidedFalsePositives.push({
        pokepediaTitle: item.product.pokepediaTitle,
        variantKey: item.variantKey,
        reason: item.reason,
        candidateNames: [targetName],
      });
    }
  }

  // Compute summary stats
  const certain: MatchedPokepediaProduct[] = [];
  const ambiguous: MatchedPokepediaProduct[] = [];
  const unmatched: MatchedPokepediaProduct[] = [];
  const coverageByCategory = emptyCategoryStats();
  const fieldCoverage: PokepediaFieldCoverage = {
    total: results.length,
    withNameFr: 0,
    withNameEn: 0,
    withEan: 0,
    withReleaseDateFr: 0,
    withReleaseDateDay: 0,
    withBoosterCount: 0,
    withBoostersList: 0,
    withPromoCards: 0,
    withJumbo: 0,
    withStamped: 0,
    frenchExclusive: 0,
  };

  for (const item of results) {
    const cat = classifyPokepediaCategory(item.product);
    coverageByCategory[cat].total += 1;
    if (item.status === 'certain') {
      certain.push(item);
      coverageByCategory[cat].certain += 1;
    } else if (item.status === 'ambiguous') {
      ambiguous.push(item);
      coverageByCategory[cat].ambiguous += 1;
    } else {
      unmatched.push(item);
      coverageByCategory[cat].unmatched += 1;
    }

    const p = item.product;
    if (p.nameFr) fieldCoverage.withNameFr += 1;
    if (p.nameEn) fieldCoverage.withNameEn += 1;
    if (p.ean) fieldCoverage.withEan += 1;
    if (p.releaseDateFr) fieldCoverage.withReleaseDateFr += 1;
    if (p.releaseDatePrecision === 'day') fieldCoverage.withReleaseDateDay += 1;
    if (p.boosterCount !== null) fieldCoverage.withBoosterCount += 1;
    if (p.boosters.length > 0) fieldCoverage.withBoostersList += 1;
    if (p.promoCards.length > 0) fieldCoverage.withPromoCards += 1;
    if (p.hasJumboCard) fieldCoverage.withJumbo += 1;
    if (p.hasStampedCard) fieldCoverage.withStamped += 1;
    if (p.isFrenchExclusive) fieldCoverage.frenchExclusive += 1;
  }

  return {
    totalProducts: results.length,
    certainCount: certain.length,
    ambiguousCount: ambiguous.length,
    unmatchedCount: unmatched.length,
    certain,
    ambiguous,
    unmatched,
    avoidedFalsePositives,
    coverageByCategory,
    fieldCoverage,
  };
}
