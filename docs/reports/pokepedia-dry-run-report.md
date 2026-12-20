# Poképédia Sealed Enrichment — Dry-Run Report

- **Generated at**: `2026-12-20T23:25:43.418Z`
- **Poképédia API**: `https://www.pokepedia.fr/api.php` (`Modèle:Infobox Produit JCC`)
- **License**: `CC BY-NC-SA 3.0`
- **Cardmarket catalogue**: `https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_6.json` (source date: `2026-12-20T09:48:14+0100`)

## Summary Metrics (Before → Pass 1 → Final)

| Metric | Before | Pass 1 | Final | Total Delta |
| --- | ---: | ---: | ---: | ---: |
| Physical products extracted | 803 | 849 | 849 | +46 |
| **Certain matches** | **203** (25.3%) | **415** (48.9%) | **455** (53.6%) | **+252** |
| **Ambiguous matches** | 12 | 12 | 12 (1.4%) | +0 |
| **Unmatched** | 588 | 422 | 382 (45.0%) | -206 |
| **Reference products matched** | 5/8 | **8/8** | **8/8** | +3 |
| Poképédia pages fetched | — | 803 | 803 | — |
| Redirects followed | — | 0 | 0 | — |
| Multi-infobox pages | — | 0 | 0 | — |
| Cardmarket sealed products | — | 4565 | 4565 | — |
| Extraction errors | — | 0 | 0 | — |
| Avoided false positives / collisions | — | 15 | 15 | — |

## Field Coverage (All Extracted Poképédia Products)

| Field | Count | % |
| --- | ---: | ---: |
| French name (`nameFr`) | 849 | 100.0% |
| English name (`nameEn`) | 770 | 90.7% |
| Valid EAN/UPC (`ean`) | 744 | 87.6% |
| FR release date (any precision) | 784 | 92.3% |
| FR release date (day precision) | 718 | 84.6% |
| Booster count (`boosterCount`) | 827 | 97.4% |
| Booster breakdown (`boosters`) | 754 | 88.8% |
| Promo cards (`promoCards`) | 729 | 85.9% |
| Jumbo card detected | 237 | 27.9% |
| Stamped card detected | 13 | 1.5% |
| French exclusive cue | 20 | 2.4% |

## Coverage by Canonical Category (Raw % vs Matchable %)

> **Estimated absent/FR-only**: unmatched products flagged as `isFrenchExclusive` or missing `nomen` (no English title on Poképédia). **Matchable**: `total - estimated absent/FR-only`.

| Category | Total | Certain | Ambiguous | Unmatched | Est. Absent / No-EN | Matchable | Raw % | Matchable % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `etb` | 54 | 45 | 0 | 9 | 0 | 54 | 83.3% | 83.3% |
| `upc` | 7 | 7 | 0 | 0 | 0 | 7 | 100.0% | 100.0% |
| `tin` | 112 | 82 | 0 | 30 | 0 | 112 | 73.2% | 73.2% |
| `mini-tin` | 57 | 10 | 0 | 47 | 0 | 57 | 17.5% | 17.5% |
| `box` | 411 | 237 | 12 | 162 | 58 | 353 | 57.7% | 67.1% |
| `blister` | 26 | 11 | 0 | 15 | 11 | 15 | 42.3% | 73.3% |
| `tripack` | 116 | 39 | 0 | 77 | 2 | 114 | 33.6% | 34.2% |
| `duopack` | 36 | 8 | 0 | 28 | 10 | 26 | 22.2% | 30.8% |
| `deck` | 6 | 3 | 0 | 3 | 1 | 5 | 50.0% | 60.0% |
| `trainer-kit` | 11 | 7 | 0 | 4 | 0 | 11 | 63.6% | 63.6% |
| `other` | 13 | 6 | 0 | 7 | 0 | 13 | 46.2% | 46.2% |

## Coverage by Era (Raw % vs Matchable %)

| Era | Total | Certain | Ambiguous | Unmatched | Est. Absent / No-EN | Matchable | Raw % | Matchable % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `DP/HGSS` | 26 | 12 | 0 | 14 | 3 | 23 | 46.2% | 52.2% |
| `BW/NB` | 45 | 19 | 0 | 26 | 19 | 26 | 42.2% | 73.1% |
| `XY` | 118 | 40 | 2 | 76 | 13 | 105 | 33.9% | 38.1% |
| `SM/SL` | 158 | 72 | 4 | 82 | 24 | 134 | 45.6% | 53.7% |
| `SWSH/EB` | 190 | 107 | 2 | 81 | 7 | 183 | 56.3% | 58.5% |
| `SV/EV` | 191 | 126 | 0 | 65 | 4 | 187 | 66.0% | 67.4% |
| `ME/30th` | 87 | 66 | 0 | 21 | 8 | 79 | 75.9% | 83.5% |
| `other` | 34 | 13 | 4 | 17 | 4 | 30 | 38.2% | 43.3% |

## Match Method Breakdown (Certain Only)

| Method | Count |
| --- | ---: |
| `exact-en-canonical` | 55 |
| `exact-en-name` | 216 |
| `exact-en-tokens` | 169 |
| `exact-fr-name` | 1 |
| `manual` | 14 |

## Reference Products Verification (8 Products)

| Cardmarket ID | Label | Cardmarket Name | Match Status | Poképédia Page | Method | EAN | FR Date | Boosters | Promos |
| ---: | --- | --- | --- | --- | --- | --- | --- | ---: | ---: |
| 825503 | Florizarre-ex et Tortank-ex Premium | Venusaur ex & Blastoise ex Premium Collection | **certain** | Collection Premium Florizarre-ex et Tortank-ex | `exact-en-name` | 196214129900 | 2025-12-02 (day) | 10 | 3 |
| 653700 | ETB Pokémon GO | Pokémon GO Elite Trainer Box | **certain** | Coffret Dresseur d'élite Pokémon GO | `exact-en-name` | 0820650555015 | 2022-07 (month) | 10 | 1 |
| 834830 | ETB ME01 Lucario | Mega Evolution: Mega Lucario Elite Trainer Box | **certain** | Coffret Dresseur d'élite Méga-Évolution | `manual` | 0196214114852 | 2025-10-10 (day) | 9 | 1 |
| 834831 | ETB ME01 Gardevoir | Mega Evolution: Mega Gardevoir Elite Trainer Box | **certain** | Coffret Dresseur d'élite Méga-Évolution | `manual` | 0196214114852 | 2025-10-10 (day) | 9 | 1 |
| 895551 | ETB 30e Anniversaire | 30th Celebration Elite Trainer Box | **certain** | Coffret Dresseur d'élite 30e Anniversaire | `exact-en-name` | 0196214144835 | 2026-09-16 (day) | 9 | 1 |
| 895572 | Mini Tin Pikachu et Prismillon | 30th Celebration: Pikachu & Vivillon Mini Tin | **certain** | Mini-boîte 30e Anniversaire | `manual` | 0196214146297 | 2026-10-02 (day) | 2 | 0 |
| 895577 | UPC 30e Anniversaire Journée | 30th Celebration: Espeon ex Ultra-Premium Collection | **certain** | Collection Ultra-Premium 30e Anniversaire Journée | `manual` | 0196214155336 | 2026-11-06 (day) | 30 | 2 |
| 895578 | UPC 30e Anniversaire Soirée | 30th Celebration: Umbreon ex Ultra-Premium Collection | **certain** | Collection Ultra-Premium 30e Anniversaire Soirée | `manual` | 0196214155398 | 2026-11-06 (day) | 30 | 2 |

## 30th Celebration Mini Tins Verification (10 Products)

| Cardmarket ID | Cardmarket Name | Match Status | Variant Key | Variant Label | Method |
| ---: | --- | --- | --- | --- | --- |
| 895564 | 30th Celebration: Mew & Alolan Exeggutor Mini Tin | **certain** | `mew-noadkoko-d-alola` | Mew et Noadkoko d'Alola | `manual` |
| 895565 | 30th Celebration: Espeon & Meowth Mini Tin | **certain** | `mentali-miaouss` | Mentali et Miaouss | `manual` |
| 895566 | 30th Celebration: Greninja & Volbeat Mini Tin | **certain** | `amphinobi-lumivole` | Amphinobi et Lumivole | `manual` |
| 895567 | 30th Celebration: Lapras & Drifloon Mini Tin | **certain** | `lokhlass-famignol-baudrive` | Lokhlass, Famignol et Baudrive | `manual` |
| 895568 | 30th Celebration: Mewtwo & Scraggy Mini Tin | **certain** | `mewtwo-baggiguane` | Mewtwo et Baggiguane | `manual` |
| 895569 | 30th Celebration: Moltres & Articuno Mini Tin | **certain** | `sulfura-artikodin` | Sulfura et Artikodin | `manual` |
| 895570 | 30th Celebration: Pikachu & Toxtricity Mini Tin | **certain** | `salarsen-pikachu` | Salarsen et Pikachu | `manual` |
| 895571 | 30th Celebration: Umbreon & Alolan Meowth Mini Tin | **certain** | `noctali-miaouss-d-alola` | Noctali et Miaouss d'Alola | `manual` |
| 895572 | 30th Celebration: Pikachu & Vivillon Mini Tin | **certain** | `prismillon-pikachu` | Prismillon et Pikachu | `manual` |
| 895573 | 30th Celebration: Zapdos & Hisuian Zorua Mini Tin | **certain** | `electhor-zorua-de-hisui` | Électhor et Zorua de Hisui | `manual` |

## Unmatched Causes Breakdown

| Cause | Count | % of Unmatched |
| --- | ---: | ---: |
| Missing `nomen` (no English name on Poképédia) | 78 | 20.4% |
| Marked French-exclusive | 4 | 1.0% |
| Blister / Tripack / Duopack naming divergence or absent on Cardmarket | 94 | 24.6% |
| Other (grouped/different English title or absent on Cardmarket) | 206 | 53.9% |

### Why Remaining Unmatched Items Are Excluded (Reliability Over Coverage)

- **FR-exclusive store boxes & no-EN products**: Many older boxes (`Coffret Démétéros` Carrefour/Auchan/Casino/Intermarché/E.Leclerc/JouéClub/La Grande Récré, `Coffret 6 Boosters 2018–2021`, `Coffret spécial Noël 2014`) have no English name on Poképédia and no equivalent SKU on Cardmarket. Interlanguage link (`langlinks`) checks across all no-EN pages confirmed only 13 links: 12 point to generic `#section` Bulbapedia merchandise pages (not exact product titles) and 1 (`Pokémon Trading Card Game Classic`) already matches by title.
- **Grouped multi-art pages without individual Cardmarket SKUs**: Several ETBs (`Ultra Prism`, `Sword & Shield`, `Battle Styles`, `Evolving Skies`, `Paradox Rift`, `Temporal Forces`, `Chilling Reign`) and Mini Tins share one Poképédia infobox across multiple distinct Cardmarket SKUs. They are never auto-mapped to a single SKU to prevent false metadata attachment.
- **Legacy naming divergences**: Older tins/tripacks (`Legends of Hoenn`, `Hoenn Power`, `Kalos Power`, `Shiny Kalos`, `Powers Beyond`) include `-EX` in Poképédia titles while Cardmarket omits `EX`. We deliberately do not strip `-EX` globally to avoid colliding distinct products.

## Audit Sample of Automatic Matches (30+ Across Categories)

| Category | Method | Poképédia Title | EN Name | Cardmarket ID | Cardmarket Name |
| --- | --- | --- | --- | ---: | --- |
| `etb` | `exact-en-canonical` | Coffret Dresseur d'élite Soleil et Lune Lumière Interdite | Sun & Moon—Forbidden Light Elite Trainer Box | 316134 | Forbidden Light Elite Trainer Box |
| `etb` | `exact-en-canonical` | Coffret Dresseur d'élite Soleil et Lune Tempête Céleste | Sun & Moon—Celestial Storm Elite Trainer Box | 357062 | Celestial Storm Elite Trainer Box |
| `etb` | `exact-en-canonical` | Coffret Dresseur d'élite Soleil et Lune Tonnerre Perdu | Sun & Moon—Lost Thunder Elite Trainer Box | 363266 | Lost Thunder Elite Trainer Box |
| `etb` | `exact-en-canonical` | Coffret Dresseur d'élite Soleil et Lune Duo de Choc | Sun & Moon—Team Up Elite Trainer Box | 366885 | Team Up Elite Trainer Box |
| `etb` | `exact-en-canonical` | Coffret Dresseur d'élite Soleil et Lune Alliance Infaillible | Sun & Moon—Unbroken Bonds Elite Trainer Box | 370619 | Unbroken Bonds Elite Trainer Box |
| `upc` | `exact-en-canonical` | Collection Ultra-Premium Terapagos-ex | Terapagos ex Téracristal Ultra-Premium Collection | 782517 | Terapagos ex Ultra-Premium Collection |
| `upc` | `exact-en-canonical` | Collection Ultra-Premium Amphinobi-ex | Greninja ex Téracristal Ultra-Premium Collection | 784540 | Greninja ex Ultra-Premium Collection |
| `upc` | `exact-en-canonical` | Collection Ultra-Premium Méga-Dracaufeu X-ex | Mega Charizard X ex Méga Ultra-Premium Collection | 846718 | Mega Charizard X ex Ultra-Premium Collection |
| `upc` | `exact-en-name` | Collection Ultra-Premium Sulfura-ex de la Team Rocket | Team Rocket's Moltres-ex Ultra-Premium Collection | 844440 | Team Rocket's Moltres ex Ultra-Premium Collection |
| `upc` | `exact-en-name` | Collection Ultra-Premium Célébrations | Celebrations Ultra-Premium Collection | 570907 | Celebrations Ultra-Premium Collection |
| `box` | `exact-en-tokens` | Collection avec pin's Légendes Brillantes Mewtwo | Shining Legends Pin Collection—Mewtwo | 301161 | Shining Legends: Mewtwo Pin Collection |
| `box` | `exact-en-tokens` | Collection avec pin's Légendes Brillantes Pikachu | Shining Legends Pin Collection—Pikachu | 301160 | Shining Legends: Pikachu Pin Collection |
| `box` | `exact-en-tokens` | Coffret Évolution TURBO Arcanin | -BREAK Evolution Box: Arcanine | 295129 | BREAK Evolution Box: Arcanine BREAK |
| `box` | `exact-en-tokens` | Collection spéciale Légendes Brillantes Zoroark-GX | Shining Legends Special Collection—Zoroark-GX | 301678 | Shining Legends: Zoroark GX Special Collection |
| `box` | `exact-en-tokens` | Collection spéciale Légendes Brillantes Raichu-GX | Shining Legends Special Collection—Raichu-GX | 311204 | Shining Legends: Raichu GX Special Collection |
| `tin` | `exact-en-tokens` | Boîte Légendes de Kalos Xerneas-EX | Legends of Kalos Tin Xerneas-EX | 286831 | Legends of Kalos Tins: Xerneas EX Tin |
| `tin` | `exact-en-tokens` | Boîte Légendes d'Alola Solgaleo-GX | Legends of Alola Tin Solgaleo-GX | 295542 | Legends of Alola Tins: Solgaleo GX Tin |
| `tin` | `exact-en-tokens` | Boîte Légendes d'Alola Lunala-GX | Legends of Alola Tin Lunala-GX | 295543 | Legends of Alola Tins: Lunala GX Tin |
| `tin` | `exact-en-tokens` | Boîte Gardiens des Îles Tokotoro-GX | Island Guardians Tin Tapu Bulu-GX | 296841 | Island Guardians Tins: Tapu Bulu GX Tin |
| `tin` | `exact-en-tokens` | Boîte Gardiens des Îles Tokorico-GX | Island Guardians Tin Tapu Koko-GX | 296840 | Island Guardians Tins: Tapu Koko GX Tin |
| `tripack` | `exact-en-tokens` | Tripack SL01 Flamiaou | Sun & Moon Three Pack Blister Litten | 586018 | Sun & Moon: Litten 3-Pack Blister |
| `tripack` | `exact-en-tokens` | Tripack SL01 Togedemaru | Sun & Moon Three Pack Blister Togedemaru | 586017 | Sun & Moon: Togedemaru 3-Pack Blister |
| `tripack` | `exact-en-tokens` | Tripack SL02 Boumata | Guardians Rising Three Pack Blister Turtonator | 586007 | Guardians Rising: Turtonator 3-Pack Blister |
| `tripack` | `exact-en-tokens` | Tripack SL02 Lucanon | Guardians Rising Three Pack Blister Vikavolt | 586008 | Guardians Rising: Vikavolt 3-Pack Blister |
| `tripack` | `exact-en-tokens` | Duopack SL03 Cosmog | Burning Shadows Three Pack Blister Cosmog | 585991 | Burning Shadows: Cosmog 3-Pack Blister |
| `duopack` | `exact-en-tokens` | Duopack avec gomme Pokémon 2024 - Ampibidou | 2024 Back to School Eraser Blisters Bellibolt | 766690 | Back to School 2024 Bellibolt Eraser 2-Pack Blister |
| `duopack` | `exact-en-tokens` | Duopack avec gomme Pokémon 2024 - Ectoplasma | 2024 Back to School Eraser Blisters Gengar | 766689 | Back to School 2024 Gengar Eraser 2-Pack Blister |
| `duopack` | `exact-en-tokens` | Duopack avec gomme Pokémon 2023 - Gourmelet | 2023 Back to School Eraser Blisters Lechonk | 709523 | Back to School 2023 Lechonk Eraser 2-Pack Blister |
| `duopack` | `exact-en-tokens` | Duopack avec gomme Pokémon 2023 - Olivini | 2023 Back to School Eraser Blisters Smoliv | 709524 | Back to School 2023 Smoliv Eraser 2-Pack Blister |
| `duopack` | `exact-en-tokens` | Duopack Latios, Zekrom et Palkia | Enhanced Two Pack Blister: Latios, Zekrom & Palkia | 789509 | Enhanced 2-Pack Blister: Zekrom, Latios & Palkia |
| `blister` | `exact-en-name` | Collection Pokémon fabuleux Mew | Mythical Pokémon Collection—Mew | 288300 | Mythical Pokémon Collection: Mew |
| `blister` | `exact-en-name` | Collection Pokémon fabuleux Celebi | Mythical Pokémon Collection—Celebi | 288913 | Mythical Pokémon Collection: Celebi |
| `blister` | `exact-en-name` | Collection Pokémon fabuleux Jirachi | Mythical Pokémon Collection—Jirachi | 289039 | Mythical Pokémon Collection: Jirachi |
| `blister` | `exact-en-name` | Collection Pokémon fabuleux Manaphy | Mythical Pokémon Collection—Manaphy | 289582 | Mythical Pokémon Collection: Manaphy |
| `blister` | `exact-en-name` | Collection Pokémon fabuleux Darkrai | Mythical Pokémon Collection—Darkrai | 289040 | Mythical Pokémon Collection: Darkrai |

## Examples of Avoided False Positives / Collisions

- **Collection Range-deck Honor Pokémon GO Dracolosse-VSTAR** (`default`): exact-en-name rejected excluded edition, incompatible category, or variant token — candidates: "Pokémon GO Premier Deck Holder Collection—Dragonite VSTAR"
- **Collection Range-deck Honor Pokémon GO Dracolosse-VSTAR** (`default`): exact-en-canonical rejected excluded edition, incompatible category, or variant token — candidates: "Pokémon GO Premier Deck Holder Collection—Dragonite VSTAR"
- **Collection Range-deck Honor Pokémon GO Dracolosse-VSTAR** (`default`): exact-en-tokens rejected excluded edition, incompatible category, or variant token — candidates: "Pokémon GO Premier Deck Holder Collection—Dragonite VSTAR"
- **Coffret Némélios (Carrefour)** (`default`): Duplicate collision on Cardmarket product "Pyroar Box" (287008) — candidates: "Pyroar Box"
- **Coffret Némélios (Monoprix et Casino)** (`default`): Duplicate collision on Cardmarket product "Pyroar Box" (287008) — candidates: "Pyroar Box"
- **Coffret Némélios (Cora)** (`default`): Duplicate collision on Cardmarket product "Pyroar Box" (287008) — candidates: "Pyroar Box"
- **Coffret Némélios (Intermarché)** (`default`): Duplicate collision on Cardmarket product "Pyroar Box" (287008) — candidates: "Pyroar Box"
- **Coffret Lugia** (`default`): Duplicate collision on Cardmarket product "BREAK Evolution Box: Ho-Oh and Lugia" (289581) — candidates: "BREAK Evolution Box: Ho-Oh and Lugia"
- **Coffret Ho-Oh** (`default`): Duplicate collision on Cardmarket product "BREAK Evolution Box: Ho-Oh and Lugia" (289581) — candidates: "BREAK Evolution Box: Ho-Oh and Lugia"
- **Coffret Fulguris-GX** (`default`): Duplicate collision on Cardmarket product "Forces of Nature GX Premium Collection" (609602) — candidates: "Forces of Nature GX Premium Collection"
- **Coffret Boréas-GX** (`default`): Duplicate collision on Cardmarket product "Forces of Nature GX Premium Collection" (609602) — candidates: "Forces of Nature GX Premium Collection"
- **Coffret Melmetal-GX (Février 2019)** (`default`): Duplicate collision on Cardmarket product "Melmetal GX Box" (368289) — candidates: "Melmetal GX Box"
- **Coffret Melmetal-GX (Juin 2019)** (`default`): Duplicate collision on Cardmarket product "Melmetal GX Box" (368289) — candidates: "Melmetal GX Box"
- **Coffret Shifours Poing Final-V** (`default`): Duplicate collision on Cardmarket product "Single Strike Urshifu V Box" (546826) — candidates: "Single Strike Urshifu V Box"
- **Coffret Shifours Mille Poings-V** (`default`): Duplicate collision on Cardmarket product "Single Strike Urshifu V Box" (546826) — candidates: "Single Strike Urshifu V Box"

## Extraction Errors

_No extraction errors._

## Cases Requiring Manual Decision (Sample)

- **Coffret Némélios (Carrefour)** (`default`, EN: `Pyroar Box`) — Duplicate collision on Cardmarket product "Pyroar Box" (287008) — candidate IDs: `287008`
- **Coffret Lugia** (`default`, EN: `BREAK Evolution Box: Ho-Oh and Lugia`) — Duplicate collision on Cardmarket product "BREAK Evolution Box: Ho-Oh and Lugia" (289581) — candidate IDs: `289581`
- **Coffret Ho-Oh** (`default`, EN: `BREAK Evolution Box: Ho-Oh and Lugia`) — Duplicate collision on Cardmarket product "BREAK Evolution Box: Ho-Oh and Lugia" (289581) — candidate IDs: `289581`
- **Coffret Fulguris-GX** (`default`, EN: `Forces of Nature -GX Premium Collection`) — Duplicate collision on Cardmarket product "Forces of Nature GX Premium Collection" (609602) — candidate IDs: `609602`
- **Coffret Boréas-GX** (`default`, EN: `Forces of Nature -GX Premium Collection`) — Duplicate collision on Cardmarket product "Forces of Nature GX Premium Collection" (609602) — candidate IDs: `609602`
- **Coffret Melmetal-GX (Février 2019)** (`default`, EN: `Melmetal-GX Box`) — Duplicate collision on Cardmarket product "Melmetal GX Box" (368289) — candidate IDs: `368289`
- **Coffret Melmetal-GX (Juin 2019)** (`default`, EN: `Melmetal-GX Box`) — Duplicate collision on Cardmarket product "Melmetal GX Box" (368289) — candidate IDs: `368289`
- **Coffret Némélios (Monoprix et Casino)** (`default`, EN: `Pyroar Box`) — Duplicate collision on Cardmarket product "Pyroar Box" (287008) — candidate IDs: `287008`
- **Coffret Némélios (Cora)** (`default`, EN: `Pyroar Box`) — Duplicate collision on Cardmarket product "Pyroar Box" (287008) — candidate IDs: `287008`
- **Coffret Némélios (Intermarché)** (`default`, EN: `Pyroar Box`) — Duplicate collision on Cardmarket product "Pyroar Box" (287008) — candidate IDs: `287008`
- **Coffret Shifours Poing Final-V** (`default`, EN: `Single Strike Urshifu-V Box`) — Duplicate collision on Cardmarket product "Single Strike Urshifu V Box" (546826) — candidate IDs: `546826`
- **Coffret Shifours Mille Poings-V** (`default`, EN: `Single Strike Urshifu-V Box`) — Duplicate collision on Cardmarket product "Single Strike Urshifu V Box" (546826) — candidate IDs: `546826`

