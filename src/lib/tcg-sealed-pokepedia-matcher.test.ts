import { describe, expect, it } from 'vitest';
import {
  classifyCardmarketCategory,
  classifyPokepediaCategory,
  matchPokepediaToCardmarket,
  normalizeSealedName,
} from './tcg-sealed-pokepedia-matcher';
import type { ParsedPokepediaProduct } from './tcg-sealed-pokepedia';

function makePokeProduct(overrides: Partial<ParsedPokepediaProduct>): ParsedPokepediaProduct {
  return {
    pokepediaPageId: 100,
    pokepediaRevisionId: 1,
    pokepediaTitle: 'Test Product',
    sourceUrl: 'https://www.pokepedia.fr/Test_Product',
    license: 'CC BY-NC-SA 3.0',
    variantKey: 'default',
    nameFr: 'Test Product',
    nameEn: null,
    productType: 'coffret',
    ean: null,
    releaseDateFr: null,
    releaseDatePrecision: 'unknown',
    releaseDateAmNordRaw: null,
    expansions: [],
    boosterCount: null,
    boosters: [],
    promoCards: [],
    isFrenchExclusive: false,
    hasJumboCard: false,
    hasStampedCard: false,
    notes: [],
    rawInfoboxCount: 1,
    revisionTimestamp: null,
    ...overrides,
  };
}

describe('normalizeSealedName & category classification', () => {
  it('strips accents and unifies punctuation while preserving variant tokens', () => {
    expect(normalizeSealedName('Collection Ultra-Premium 30ᵉ Anniversaire Journée')).toBe(
      'collection ultra premium 30e anniversaire journee',
    );
    expect(normalizeSealedName('Mega Evolution: Elite Trainer Box (Lucario)')).toBe(
      'mega evolution elite trainer box lucario',
    );
  });

  it('classifies Cardmarket and Poképédia categories consistently', () => {
    expect(classifyCardmarketCategory({ categoryId: 1016, categoryName: 'Elite Trainer Box', name: 'Pokémon GO Elite Trainer Box' })).toBe('etb');
    expect(classifyCardmarketCategory({ categoryId: 1015, categoryName: 'Box Set', name: '30th Celebration Ultra-Premium Collection Day' })).toBe('upc');
    expect(classifyPokepediaCategory({ productType: 'coffret', nameFr: "Coffret Dresseur d'élite Pokémon GO", nameEn: 'Pokémon GO Elite Trainer Box', pokepediaTitle: "Coffret Dresseur d'élite Pokémon GO" })).toBe('etb');
    expect(classifyPokepediaCategory({ productType: 'coffret', nameFr: 'Collection Ultra-Premium 30e Anniversaire Journée', nameEn: '30th Celebration Ultra-Premium Collection Day', pokepediaTitle: 'Collection Ultra-Premium 30e Anniversaire Journée' })).toBe('upc');
  });
});

describe('matchPokepediaToCardmarket', () => {
  const cmCatalogue = [
    { cardmarketProductId: 653700, name: 'Pokémon GO Elite Trainer Box', categoryId: 1016, categoryName: 'Elite Trainer Box', expansionId: 5000 },
    { cardmarketProductId: 834830, name: 'Mega Evolution Elite Trainer Box - Lucario', categoryId: 1016, categoryName: 'Elite Trainer Box', expansionId: 6000 },
    { cardmarketProductId: 834831, name: 'Mega Evolution Elite Trainer Box - Gardevoir', categoryId: 1016, categoryName: 'Elite Trainer Box', expansionId: 6000 },
    { cardmarketProductId: 895577, name: '30th Celebration Ultra-Premium Collection Day', categoryId: 1015, categoryName: 'Box Set', expansionId: 7000 },
    { cardmarketProductId: 895578, name: '30th Celebration Ultra-Premium Collection Night', categoryId: 1015, categoryName: 'Box Set', expansionId: 7000 },
    { cardmarketProductId: 999001, name: 'Duplicate Name Box', categoryId: 1015, categoryName: 'Box Set', expansionId: 7001 },
    { cardmarketProductId: 999002, name: 'Duplicate Name Box', categoryId: 1015, categoryName: 'Box Set', expansionId: 7002 },
  ];

  it('matches exact EN name uniquely and keeps Lucario vs Gardevoir and Day vs Night distinct', () => {
    const summary = matchPokepediaToCardmarket(
      [
        makePokeProduct({ pokepediaPageId: 1, pokepediaTitle: "Coffret Dresseur d'élite Pokémon GO", nameEn: 'Pokémon GO Elite Trainer Box' }),
        makePokeProduct({ pokepediaPageId: 2, pokepediaTitle: 'ETB Lucario', nameEn: 'Mega Evolution Elite Trainer Box - Lucario' }),
        makePokeProduct({ pokepediaPageId: 3, pokepediaTitle: 'ETB Gardevoir', nameEn: 'Mega Evolution Elite Trainer Box - Gardevoir' }),
        makePokeProduct({ pokepediaPageId: 4, pokepediaTitle: 'UPC Journée', nameEn: '30th Celebration Ultra-Premium Collection Day' }),
        makePokeProduct({ pokepediaPageId: 5, pokepediaTitle: 'UPC Soirée', nameEn: '30th Celebration Ultra-Premium Collection Night' }),
      ],
      cmCatalogue,
    );

    expect(summary.certainCount).toBe(5);
    expect(summary.ambiguousCount).toBe(0);
    expect(summary.unmatchedCount).toBe(0);
    expect(summary.certain.map((m) => m.cardmarketProduct?.cardmarketProductId)).toEqual([
      653700, 834830, 834831, 895577, 895578,
    ]);
  });

  it('prefers EAN match and marks ambiguous duplicates without guessing', () => {
    const eans = new Map<string, number[]>([['0820650555015', [653700]]]);
    const summary = matchPokepediaToCardmarket(
      [
        makePokeProduct({ pokepediaPageId: 1, pokepediaTitle: 'GO ETB via EAN', ean: '0820650555015', productType: 'coffret' }),
        makePokeProduct({ pokepediaPageId: 2, pokepediaTitle: 'Ambiguous Box', nameEn: 'Duplicate Name Box', productType: 'coffret' }),
      ],
      cmCatalogue,
      { cardmarketEans: eans },
    );

    expect(summary.certainCount).toBe(1);
    expect(summary.certain[0]?.method).toBe('ean');
    expect(summary.ambiguousCount).toBe(1);
    expect(summary.avoidedFalsePositives.length).toBeGreaterThan(0);
  });

  it('demotes duplicate collisions on the same Cardmarket product when tie strength is equal', () => {
    const summary = matchPokepediaToCardmarket(
      [
        makePokeProduct({ pokepediaPageId: 1, pokepediaTitle: 'Page A', nameEn: 'Pokémon GO Elite Trainer Box' }),
        makePokeProduct({ pokepediaPageId: 2, pokepediaTitle: 'Page B', nameEn: 'Pokémon GO Elite Trainer Box' }),
      ],
      cmCatalogue,
    );

    expect(summary.certainCount).toBe(0);
    expect(summary.ambiguousCount).toBe(2);
    expect(summary.avoidedFalsePositives.length).toBe(2);
  });

  it('resolves manual overrides with priority 1', () => {
    const summary = matchPokepediaToCardmarket(
      [
        makePokeProduct({ pokepediaPageId: 10, pokepediaTitle: 'Special Product FR', nameFr: 'Produit Spécial FR' }),
      ],
      cmCatalogue,
      {
        manualMatches: {
          'Special Product FR': {
            cardmarketProductId: 834830,
            note: 'Verified manually',
          },
        },
      },
    );

    expect(summary.certainCount).toBe(1);
    expect(summary.certain[0]?.method).toBe('manual');
    expect(summary.certain[0]?.confidence).toBe(1);
  });

  it('excludes Empty, Pokémon Center, and Case Cardmarket candidates', () => {
    const summary = matchPokepediaToCardmarket(
      [
        makePokeProduct({
          pokepediaPageId: 20,
          pokepediaTitle: 'Boîte Gardiens des Îles Tokotoro-GX',
          nameEn: 'Island Guardians Tin Tapu Bulu-GX',
          productType: 'pokébox',
        }),
        makePokeProduct({
          pokepediaPageId: 21,
          pokepediaTitle: 'ETB Test',
          nameEn: 'Test Set Elite Trainer Box',
          productType: 'coffret',
        }),
      ],
      [
        { cardmarketProductId: 1001, name: 'Empty Island Guardians Tins: Tapu Bulu GX Tin', categoryId: 1014, categoryName: 'Pokémon Tins', expansionId: 1 },
        { cardmarketProductId: 1002, name: 'Island Guardians Tins: Tapu Bulu GX Tin', categoryId: 1014, categoryName: 'Pokémon Tins', expansionId: 1 },
        { cardmarketProductId: 1003, name: 'Test Set Elite Trainer Box Case', categoryId: 1016, categoryName: 'Pokémon Elite Trainer Boxes', expansionId: 2 },
        { cardmarketProductId: 1004, name: 'Test Set Pokémon Center Elite Trainer Box', categoryId: 1016, categoryName: 'Pokémon Elite Trainer Boxes', expansionId: 2 },
      ],
    );

    expect(summary.certainCount).toBe(1);
    expect(summary.certain[0]?.cardmarketProduct?.cardmarketProductId).toBe(1002);
    expect(summary.certain[0]?.method).toBe('exact-en-tokens');
    expect(summary.unmatchedCount).toBe(1);
  });

  it('strips era prefixes and stray French Téracristal while blocking conflicting eras', () => {
    const summary = matchPokepediaToCardmarket(
      [
        makePokeProduct({
          pokepediaPageId: 30,
          pokepediaTitle: 'ETB Lumière Interdite',
          nameEn: 'Sun & Moon—Forbidden Light Elite Trainer Box',
          productType: 'coffret',
        }),
        makePokeProduct({
          pokepediaPageId: 31,
          pokepediaTitle: 'UPC Terapagos',
          nameEn: 'Terapagos ex Téracristal Ultra-Premium Collection',
          productType: 'coffret',
        }),
        makePokeProduct({
          pokepediaPageId: 32,
          pokepediaTitle: 'Noir & Blanc Kit du Dresseur',
          nameEn: 'Black & White Trainer Kit',
          productType: 'kit',
        }),
      ],
      [
        { cardmarketProductId: 316134, name: 'Forbidden Light Elite Trainer Box', categoryId: 1016, categoryName: 'Pokémon Elite Trainer Boxes', expansionId: 10 },
        { cardmarketProductId: 782517, name: 'Terapagos ex Ultra-Premium Collection', categoryId: 1015, categoryName: 'Pokémon Box Set', expansionId: 11 },
        { cardmarketProductId: 286803, name: 'XY Trainer Kit', categoryId: 1013, categoryName: 'Trainer Kit', expansionId: 12 },
      ],
    );

    expect(summary.certainCount).toBe(2);
    expect(summary.certain.map((m) => m.cardmarketProduct?.cardmarketProductId)).toEqual([316134, 782517]);
    expect(summary.unmatchedCount).toBe(1);
    expect(summary.unmatched[0]?.product.pokepediaTitle).toBe('Noir & Blanc Kit du Dresseur');
  });

  it('matches cross-category Collector Chest and Mythical Pokémon Collection cleanly', () => {
    const summary = matchPokepediaToCardmarket(
      [
        makePokeProduct({
          pokepediaPageId: 40,
          pokepediaTitle: 'Valisette Collector Chest 2024',
          nameEn: 'Collector Chest 2024',
          productType: 'coffret',
        }),
        makePokeProduct({
          pokepediaPageId: 41,
          pokepediaTitle: 'Collection Pokémon fabuleux Mew',
          nameEn: 'Mythical Pokémon Collection—Mew',
          productType: 'pack',
        }),
      ],
      [
        { cardmarketProductId: 5001, name: 'Collector Chest 2024', categoryId: 1014, categoryName: 'Pokémon Tins', expansionId: 20 },
        { cardmarketProductId: 288300, name: 'Mythical Pokémon Collection: Mew', categoryId: 1015, categoryName: 'Pokémon Box Set', expansionId: 21 },
      ],
    );

    expect(summary.certainCount).toBe(2);
    expect(summary.certain.map((m) => m.cardmarketProduct?.cardmarketProductId)).toEqual([5001, 288300]);
  });

  it('matches all 10 30th Celebration Mini Tins and both ME01 ETB variants via overrides', () => {
    const miniTinVariants = [
      'mew-noadkoko-d-alola',
      'mentali-miaouss',
      'amphinobi-lumivole',
      'lokhlass-famignol-baudrive',
      'mewtwo-baggiguane',
      'sulfura-artikodin',
      'salarsen-pikachu',
      'noctali-miaouss-d-alola',
      'prismillon-pikachu',
      'electhor-zorua-de-hisui',
    ];
    const pokeProducts = [
      ...miniTinVariants.map((variantKey, i) =>
        makePokeProduct({
          pokepediaPageId: 652409,
          pokepediaTitle: 'Mini-boîte 30e Anniversaire',
          variantKey,
          nameFr: 'Mini-boîte 30e Anniversaire',
          nameEn: '30th Celebration Mini Tin',
          productType: 'pokébox',
          rawInfoboxCount: 1,
          notes: [`Variante ${i + 1}`],
        }),
      ),
      makePokeProduct({
        pokepediaPageId: 604496,
        pokepediaTitle: "Coffret Dresseur d'élite Méga-Évolution",
        variantKey: 'mega-lucario',
        nameEn: 'Mega Evolution Elite Trainer Box',
      }),
      makePokeProduct({
        pokepediaPageId: 604496,
        pokepediaTitle: "Coffret Dresseur d'élite Méga-Évolution",
        variantKey: 'mega-gardevoir',
        nameEn: 'Mega Evolution Elite Trainer Box',
      }),
    ];
    const cmProducts = [
      ...Array.from({ length: 10 }, (_, i) => ({
        cardmarketProductId: 895564 + i,
        name: `30th Celebration Mini Tin #${i + 1}`,
        categoryId: 1014,
        categoryName: 'Pokémon Tins',
        expansionId: 6601,
      })),
      { cardmarketProductId: 834830, name: 'Mega Evolution: Mega Lucario Elite Trainer Box', categoryId: 1016, categoryName: 'Pokémon Elite Trainer Boxes', expansionId: 6209 },
      { cardmarketProductId: 834831, name: 'Mega Evolution: Mega Gardevoir Elite Trainer Box', categoryId: 1016, categoryName: 'Pokémon Elite Trainer Boxes', expansionId: 6209 },
    ];

    const summary = matchPokepediaToCardmarket(pokeProducts, cmProducts);
    expect(summary.certainCount).toBe(12);
    expect(summary.ambiguousCount).toBe(0);
    expect(summary.unmatchedCount).toBe(0);
  });

  it('matches plural blisters, Back to School eraser blisters, and EU Version tins while rejecting US Version', () => {
    const pokeProducts = [
      makePokeProduct({
        pokepediaPageId: 1001,
        pokepediaTitle: 'Tripack EV07 Latias',
        nameEn: 'Stellar Crown Three Pack Blisters Latias',
        productType: 'pack',
      }),
      makePokeProduct({
        pokepediaPageId: 1002,
        pokepediaTitle: 'Duopack avec gomme Pokémon 2024 - Ectoplasma',
        nameEn: '2024 Back to School Eraser Blisters Gengar',
        productType: 'pack',
      }),
      makePokeProduct({
        pokepediaPageId: 1003,
        pokepediaTitle: 'Boîte Destinée Paradoxe Feu-Perçant-ex',
        nameEn: 'Paradox Destinies Tin Gouging Fire-ex',
        productType: 'pokébox',
      }),
      makePokeProduct({
        pokepediaPageId: 1004,
        pokepediaTitle: 'Boîte Choc Paradoxe Serpente-Eau-ex',
        nameEn: 'Paradox Clash Tin Walking Wake-ex',
        productType: 'pokébox',
      }),
    ];
    const cmProducts = [
      { cardmarketProductId: 776334, name: 'Stellar Crown: Latias 3-Pack Blister', categoryId: 1083, categoryName: 'Pokémon Blisters', expansionId: 5800 },
      { cardmarketProductId: 766689, name: 'Back to School 2024 Gengar Eraser 2-Pack Blister', categoryId: 1083, categoryName: 'Pokémon Blisters', expansionId: 5700 },
      { cardmarketProductId: 775967, name: 'Paradox Destinies Tins: Gouging Fire ex Tin (EU Version)', categoryId: 1014, categoryName: 'Pokémon Tins', expansionId: 5801 },
      { cardmarketProductId: 761004, name: 'Paradox Clash Tins: Walking Wake ex Tin (US Version)', categoryId: 1014, categoryName: 'Pokémon Tins', expansionId: 5802 },
    ];

    const summary = matchPokepediaToCardmarket(pokeProducts, cmProducts);
    expect(summary.certainCount).toBe(3);
    expect(summary.certain.map((m) => m.cardmarketProduct?.cardmarketProductId)).toEqual([776334, 766689, 775967]);
    expect(summary.unmatchedCount).toBe(1);
    expect(summary.unmatched[0]?.product.pokepediaPageId).toBe(1004);
  });
});
