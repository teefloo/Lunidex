import { describe, expect, it, vi } from 'vitest';
import {
  computePokepediaContentHash,
  downloadPokepediaSealedCatalog,
  extractInfoboxTemplates,
  fetchWithRetry,
  parsePokepediaBoosterCount,
  parsePokepediaBoosters,
  parsePokepediaEan,
  parsePokepediaFrenchDate,
  parsePokepediaPage,
  parsePokepediaPromoCards,
  resolveTcgdexPromoCardId,
} from './tcg-sealed-pokepedia';

describe('extractInfoboxTemplates', () => {
  it('handles nested templates, wikilinks, comments, and refs', () => {
    const wikitext = `
{{DISPLAYTITLE:Test}}
<!-- {{Infobox Produit JCC|nom=Commented Out}} -->
{{Infobox Produit JCC
| nom=Collection Premium Florizarre{{Symbole JCC|ex}} et Tortank{{Symbole JCC|ex}}<ref>Source</ref>
| nomen=Venusaur{{Symbole JCC|ex}} & Blastoise{{Symbole JCC|ex}} Premium Collection
| extension=[[Pokémon GO (JCC)|Pokémon GO]]
| nombre de cartes promo=2 + 1 [[Carte Jumbo|Jumbo]]
| nombre de boosters=10
| date-france={{#time:d F Y|2025-12-02}}
| EAN=196214129900
| type=coffret
}}
`;
    const templates = extractInfoboxTemplates(wikitext);
    expect(templates).toHaveLength(1);
    expect(templates[0]?.['nom']).toContain('Florizarre{{Symbole JCC|ex}}');
    expect(templates[0]?.['ean']).toBe('196214129900');
    expect(templates[0]?.['type']).toBe('coffret');
  });

  it('extracts multiple infoboxes from a multi-product page', () => {
    const wikitext = `
{{Infobox Produit JCC
| nom=Coffret Lucario
| type=coffret
}}
{{Infobox Produit JCC
| nom=Coffret Gardevoir
| type=coffret
}}
`;
    const templates = extractInfoboxTemplates(wikitext);
    expect(templates).toHaveLength(2);
    expect(templates[0]?.['nom']).toBe('Coffret Lucario');
    expect(templates[1]?.['nom']).toBe('Coffret Gardevoir');
  });
});

describe('parsePokepediaFrenchDate', () => {
  it('parses full French dates and #time expressions including single-digit days', () => {
    expect(parsePokepediaFrenchDate('22 septembre 2023')).toEqual({
      value: '2023-09-22',
      precision: 'day',
    });
    expect(parsePokepediaFrenchDate('{{#time:d F Y|2022-07-1}}')).toEqual({
      value: '2022-07-01',
      precision: 'day',
    });
    expect(parsePokepediaFrenchDate('{{Date|17|janvier|2025}}')).toEqual({
      value: '2025-01-17',
      precision: 'day',
    });
  });

  it('preserves partial precision without inventing day or month', () => {
    expect(parsePokepediaFrenchDate('Juillet 2022')).toEqual({
      value: '2022-07',
      precision: 'month',
    });
    expect(parsePokepediaFrenchDate('4e trimestre 2026')).toEqual({
      value: '2026-Q4',
      precision: 'quarter',
    });
    expect(parsePokepediaFrenchDate('2025')).toEqual({
      value: '2025',
      precision: 'year',
    });
    expect(parsePokepediaFrenchDate("''Inconnue''")).toEqual({
      value: null,
      precision: 'unknown',
    });
  });
});

describe('parsePokepediaEan & parsePokepediaBoosterCount', () => {
  it('cleans and validates EAN/UPC barcodes', () => {
    expect(parsePokepediaEan('0820650 555015')).toBe('0820650555015');
    expect(parsePokepediaEan('196214-129900')).toBe('196214129900');
    expect(parsePokepediaEan('12345')).toBeNull();
    expect(parsePokepediaEan('inconnu')).toBeNull();
  });

  it('parses integer and additive booster counts', () => {
    expect(parsePokepediaBoosterCount('10')).toBe(10);
    expect(parsePokepediaBoosterCount('29 + 1 booster [[30e Anniversaire#Collection Classique|Collection Classique]]')).toBe(30);
    expect(parsePokepediaBoosterCount('quatre boosters')).toBe(4);
    expect(parsePokepediaBoosterCount('')).toBeNull();
  });
});

describe('parsePokepediaBoosters & parsePokepediaPromoCards', () => {
  it('parses nested booster bullets with multipliers', () => {
    const content = `
* 4 [[Booster (JCC)|boosters]] des [[extension]]s :
** [[Diamant & Perle Trésors Mystérieux]] (×2) ;
** [[EX Île des Dragons]] (×2).
`;
    const boosters = parsePokepediaBoosters(content);
    expect(boosters).toHaveLength(2);
    expect(boosters[0]).toMatchObject({ setNameFr: 'Diamant & Perle Trésors Mystérieux', count: 2 });
    expect(boosters[1]).toMatchObject({ setNameFr: 'EX Île des Dragons', count: 2 });
  });

  it('parses inline booster bullets', () => {
    const content = `* 10 [[Booster (JCC)|boosters]] de l'extension [[Pokémon GO (JCC)|Pokémon GO]] ;`;
    const boosters = parsePokepediaBoosters(content);
    expect(boosters).toEqual([
      expect.objectContaining({ setNameFr: 'Pokémon GO', count: 10 }),
    ]);
  });

  it('detects promo cards, jumbo subsection, and extension logo stamps', () => {
    const wikitext = `
== Cartes promotionnelles ==
{{Carte JCC|image=Carte Écarlate et Violet Couronne Stellaire 001 (Logo extension).png|Florizarre-ex (Écarlate et Violet Couronne Stellaire 001)}}
{{Carte JCC|Mewtwo-V (Promo SWSH 229)}}

=== Carte Jumbo ===
{{Carte JCC|Florizarre-ex (Écarlate et Violet Couronne Stellaire 001)}}
`;
    const promos = parsePokepediaPromoCards(wikitext);
    expect(promos).toHaveLength(3);
    expect(promos[0]).toMatchObject({
      name: 'Florizarre-ex',
      cardNumber: '001',
      isJumbo: false,
      isStamped: true,
      stampText: "Logo de l'extension",
    });
    expect(promos[1]).toMatchObject({
      name: 'Mewtwo-V',
      setCode: 'SWSH',
      cardNumber: '229',
      isJumbo: false,
    });
    expect(promos[2]).toMatchObject({
      name: 'Florizarre-ex',
      isJumbo: true,
    });
  });
});

describe('parsePokepediaPage', () => {
  it('emits distinct variantKeys for multi-infobox pages and computes deterministic hash', () => {
    const results = parsePokepediaPage({
      pageId: 42,
      revisionId: 1001,
      title: 'Duo Coffret Test',
      wikitext: `
{{Infobox Produit JCC
| nom=Coffret Lucario
| nomen=Lucario Box
| type=coffret
| EAN=1234567890123
| date-france=17 janvier 2025
}}
{{Infobox Produit JCC
| nom=Coffret Gardevoir
| nomen=Gardevoir Box
| type=coffret
| date-france=mars 2025
}}
`,
    });

    expect(results).toHaveLength(2);
    expect(results[0]?.variantKey).toBe('coffret-lucario');
    expect(results[1]?.variantKey).toBe('coffret-gardevoir');
    expect(results[0]?.releaseDateFr).toBe('2025-01-17');
    expect(results[0]?.releaseDatePrecision).toBe('day');
    expect(results[1]?.releaseDateFr).toBe('2025-03');
    expect(results[1]?.releaseDatePrecision).toBe('month');

    const hashA = computePokepediaContentHash(results[0]!);
    const hashB = computePokepediaContentHash(results[0]!);
    expect(hashA).toHaveLength(64);
    expect(hashA).toBe(hashB);
  });

  it('resolves exact TCGdex promo IDs and returns null for unknown codes', () => {
    expect(resolveTcgdexPromoCardId('ME', '009')).toBe('mep-009');
    expect(resolveTcgdexPromoCardId('MEP', '10')).toBe('mep-010');
    expect(resolveTcgdexPromoCardId('SV', '51')).toBe('svp-051');
    expect(resolveTcgdexPromoCardId('EV', '051')).toBe('svp-051');
    expect(resolveTcgdexPromoCardId('SVP', '108')).toBe('svp-108');
    expect(resolveTcgdexPromoCardId('SWSH', '229')).toBe('swshp-SWSH229');
    expect(resolveTcgdexPromoCardId('EB', '7')).toBe('swshp-SWSH007');
    expect(resolveTcgdexPromoCardId('SM', '5')).toBe('smp-SM05');
    expect(resolveTcgdexPromoCardId('SL', '142')).toBe('smp-SM142');
    expect(resolveTcgdexPromoCardId('XY', '12')).toBe('xyp-XY12');
    expect(resolveTcgdexPromoCardId('BW', '8')).toBe('bwp-BW08');
    expect(resolveTcgdexPromoCardId('NB', '101')).toBe('bwp-BW101');
    // Unknown codes must never be guessed
    expect(resolveTcgdexPromoCardId('DP', '12')).toBeNull();
    expect(resolveTcgdexPromoCardId('HGSS', '01')).toBeNull();
    expect(resolveTcgdexPromoCardId(undefined, '009')).toBeNull();
    expect(resolveTcgdexPromoCardId('ME', 'not-a-number')).toBeNull();
  });

  it('splits single-infobox multi-image ETB (604496) into 2 variants with matched promo cards', () => {
    const results = parsePokepediaPage({
      pageId: 604496,
      revisionId: 3625502,
      title: "Coffret Dresseur d'élite Méga-Évolution",
      wikitext: `
{{Infobox Produit JCC
| nom=Coffret Dresseur d'élite Méga-Évolution
| image=[[Fichier:Coffret Dresseur d'élite Méga-Évolution Méga-Gardevoir.png|125px]]
| image2=[[Fichier:Coffret Dresseur d'élite Méga-Évolution Méga-Lucario.png|125px]]
| nomen=Mega Evolution Elite Trainer Box
| extension=Méga-Évolution
| nombre de cartes promo=1
| nombre de boosters=9
| date-france={{#time:d F Y|2025-10-10}}
| EAN=0196214114852
| type=coffret
}}
== Carte promotionnelle ==
Le coffret Méga-Gardevoir contient la carte [[Alakazam (Promo ME 009)|Alakazam]], tandis que le coffret Méga-Lucario contient la carte [[Riolu (Promo ME 010)|Riolu]].
{{Carte JCC|Alakazam (Promo ME 009)}}
{{Carte JCC|Riolu (Promo ME 010)}}
`,
    });

    expect(results).toHaveLength(2);
    expect(results[0]?.variantKey).toBe('mega-gardevoir');
    expect(results[0]?.variantLabel).toBe('Méga-Gardevoir');
    expect(results[0]?.promoCards).toHaveLength(1);
    expect(results[0]?.promoCards[0]?.tcgdexCardId).toBe('mep-009');

    expect(results[1]?.variantKey).toBe('mega-lucario');
    expect(results[1]?.variantLabel).toBe('Méga-Lucario');
    expect(results[1]?.promoCards).toHaveLength(1);
    expect(results[1]?.promoCards[0]?.tcgdexCardId).toBe('mep-010');

    expect(computePokepediaContentHash(results[0]!)).not.toBe(
      computePokepediaContentHash(results[1]!),
    );
  });

  it('splits single-infobox Mini-boîte gallery (652409) into 10 physical variants', () => {
    const results = parsePokepediaPage({
      pageId: 652409,
      revisionId: 3614502,
      title: 'Mini-boîte 30e Anniversaire',
      wikitext: `
{{Infobox Produit JCC
| nom=Mini-boîte 30<sup>e</sup> Anniversaire
| nomen=30th Celebration Mini Tin
| extension=30e Anniversaire
| nombre de cartes promo=0
| nombre de boosters=2
| date-france={{#time:d F Y|2026-10-02}}
| EAN=0196214146297
| type=pokébox
}}
<gallery>
Mini-boîte 30e Anniversaire Mentali.png|Mini-boîte [[Mentali]] et [[Miaouss]].
Mini-boîte 30e Anniversaire Prismillon.png|Mini-boîte [[Prismillon]] et [[Pikachu]].
Mini-boîte 30e Anniversaire Mew.png|Mini-boîte [[Mew]] et [[Noadkoko d'Alola]].
Mini-boîte 30e Anniversaire Lokhlass.png|Mini-boîte [[Lokhlass]], [[Famignol]] et [[Baudrive]].
Mini-boîte 30e Anniversaire Sulfura.png|Mini-boîte [[Sulfura]] et [[Artikodin]].
Mini-boîte 30e Anniversaire Électhor.png|Mini-boîte [[Électhor]] et [[Zorua de Hisui]].
Mini-boîte 30e Anniversaire Noctali.png|Mini-boîte [[Noctali]] et [[Miaouss d'Alola]].
Mini-boîte 30e Anniversaire Mewtwo.png|Mini-boîte [[Mewtwo]] et [[Baggiguane]].
Mini-boîte 30e Anniversaire Salarsen.png|Mini-boîte [[Salarsen]] et [[Pikachu]].
Mini-boîte 30e Anniversaire Amphinobi.png|Mini-boîte [[Amphinobi]] et [[Lumivole]].
</gallery>
`,
    });

    expect(results).toHaveLength(10);
    expect(results.map((r) => r.variantKey)).toContain('prismillon-pikachu');
    expect(results.map((r) => r.variantKey)).toContain('mew-noadkoko-d-alola');
    expect(results.map((r) => r.variantKey)).toContain('electhor-zorua-de-hisui');
    expect(new Set(results.map((r) => computePokepediaContentHash(r))).size).toBe(10);
  });
});

describe('fetchWithRetry & downloadPokepediaSealedCatalog', () => {
  it('retries on 429 and 503 with exponential backoff', async () => {
    const sleepImpl = vi.fn(async () => {});
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('rate limited', { status: 429, headers: { 'retry-after': '1' } }))
      .mockResolvedValueOnce(new Response('server error', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const res = await fetchWithRetry('https://www.pokepedia.fr/api.php', {}, {
      fetchImpl,
      sleepImpl,
      baseBackoffMs: 100,
      maxRetries: 3,
    });
    expect(res.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleepImpl).toHaveBeenNthCalledWith(1, 1000);
    expect(sleepImpl).toHaveBeenNthCalledWith(2, 200);
  });

  it('handles pagination, redirects, and parse gracefully', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.searchParams.get('list') === 'embeddedin') {
        if (!url.searchParams.get('eicontinue')) {
          return new Response(JSON.stringify({
            continue: { eicontinue: 'next' },
            query: { embeddedin: [{ pageid: 1, title: 'Old Title' }] },
          }));
        }
        return new Response(JSON.stringify({
          query: { embeddedin: [{ pageid: 2, title: 'New Title' }] },
        }));
      }
      return new Response(JSON.stringify({
        query: {
          redirects: [{ from: 'Old Title', to: 'New Title' }],
          pages: [{
            pageid: 2,
            title: 'New Title',
            revisions: [{
              revid: 99,
              timestamp: '2026-01-01T00:00:00Z',
              slots: {
                main: {
                  content: `{{Infobox Produit JCC\n| nom=Test Box\n| nomen=Test Box EN\n| type=coffret\n}}`,
                },
              },
            }],
          }],
        },
      }));
    });

    const catalog = await downloadPokepediaSealedCatalog({
      fetchImpl,
      politeDelayMs: 0,
      sleepImpl: async () => {},
    });

    expect(catalog.pageCount).toBe(1);
    expect(catalog.redirectCount).toBe(1);
    expect(catalog.errorCount).toBe(0);
    expect(catalog.products).toHaveLength(1);
    expect(catalog.products[0]?.nameEn).toBe('Test Box EN');
  });
});
