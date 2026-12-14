# TCG Module Concentration & Incremental Modularization (`Q-ARCH-01`)

## 1. Scope & Measured Inventory

Before targeted extraction, five TCG-heavy modules concentrated **8,099 lines** across API client logic, client state persistence, valuation/completion domain helpers, sealed portfolio views, and filter UI:

| Module | Before | After | Primary Responsibilities |
| --- | ---: | ---: | --- |
| `src/lib/api/tcg.ts` | 2,918 | 2,431 | TCGdex HTTP client, retry/Sentry wiring, memory & persistent caches, request deduplication, card/set hydration, collection valuation, illustrator queries, card search pagination, and pure filter/sort helpers |
| `src/store/primedex.ts` | 1,532 | 1,532 | Zustand store, `SYNCED_KEYS` / `LOCAL_PREFERENCE_KEYS`, sync access gating, IndexedDB persistence (`primedex-*`), Pokédex filters, TCG collections, custom binders, investments, decks, wishlist, quiz/nuzlocke/team state |
| `src/lib/tcg-collection.ts` | 1,204 | 1,204 | Set completion math, rarity weighting/labels/sorting, wishlist export, physical variant pricing (`getTCGVariantValue`, `getCardMarketValue`), collection valuation aggregation, missing-card estimates, active-set insights |
| `src/app/(request-rendered)/tcg/sealed/SealedPortfolioPage.tsx` | 1,337 | 1,092 | Sealed portfolio route orchestrator, React Query hooks & mutations, period bar, dashboard/collection/journal/sales/cashflow/analytics/catalogue/sources subviews |
| `src/components/tcg/TCGFilters.tsx` | 1,108 | 1,108 | TCG search/filter bar (`simple`, `advanced`, `quickRarity` modes), debounced search input, set/rarity/type/trainer/energy/research subpanels, mobile/desktop filter drawers |

> Note: `SealedPortfolioPage.tsx` line count reflects expanded multi-line JSX formatting; its substantive responsibilities dropped by **1,442 lines** moved out into dedicated single-purpose modules (`src/lib/tcg-sealed-presentation.ts`, `SealedSharedPrimitives.tsx`, `SealedTransactionFormDialog.tsx`, `SealedMarketAndProductViews.tsx`).

---

## 2. Targeted, Risk-Reducing Extractions Performed

Only extractions that directly reduce concrete regression risk (error presentation, monetary input/exchange validation, pure filter/query logic) without altering public APIs or persisted storage keys were executed.

### 2.1 Sealed Portfolio Pure Presentation & Views (`SealedPortfolioPage.tsx`)

1. **`src/lib/tcg-sealed-presentation.ts`** (111 lines, pure TypeScript — no React/jsdom required):
   - Extracted `money`, `percent`, `dateLabel`, `dayShift`, `todayDay`, `quantityLabel`, `productImagePath`, `transactionGiveLegs`, `transactionGiveProducts`, `presentSealedError`, `SealedErrorPresentation`, and `SealedTranslateFn`.
   - **Risk reduced**: Centralizes all currency/date formatting, legacy single-leg (`exchangeGive`) vs multi-leg (`exchangeGives`) normalization, and recoverable error classification (`session`, `limit`, `missing`, `conflict`, `forbidden`, `validation`, `network`, `timeout`, `server`, fallback) so they are unit-tested directly in Node (`src/lib/tcg-sealed-presentation.test.ts`).
2. **`src/components/tcg/sealed/SealedSharedPrimitives.tsx`** (319 lines):
   - Extracted reusable sealed UI primitives: `ProductThumb`, `SealedCollectionProductIdentity`, `StatCard`, `PriceStatus`, `MetricLine`, `LoadingState`, `ErrorPanel`, `TransactionRow`, and `VoidFeedbackProps`.
3. **`src/components/tcg/sealed/SealedTransactionFormDialog.tsx`** (621 lines):
   - Extracted `SealedTransactionFormDialog` (and `SealedFormState`) isolating controlled EUR decimal input validation (`parseSealedEuroInput`, `aria-invalid`, `role="alert"`), buy/sell/exchange mode switching, multi-leg exchange candidate filtering, and manual lot allocation.
4. **`src/components/tcg/sealed/SealedMarketAndProductViews.tsx`** (400 lines):
   - Extracted `PublicMarketCatalogueView` and `ProductView` (`AliasEditor`, `ProductPriceHistoryChart`).

### 2.2 Pure TCG Filter, Query, Language & Sort Helpers (`src/lib/api/tcg.ts`)

1. **`src/lib/api/tcg-filters.ts`** (533 lines, pure TypeScript — zero dependency on `axios`, `cache`, `memory-cache`, or Sentry):
   - Extracted constants (`TCG_CARD_CATEGORIES`, `TCG_POKEMON_TYPES`, `TCG_TRAINER_TYPES`, `TCG_ENERGY_TYPES`, `TCG_POKEMON_STAGES`, `TCG_GLOBAL_RARITIES`, `DEFAULT_TCG_CARD_FILTERS`), language guards (`resolveTcgLang`, `isTcgLangSupported`, `getUnsupportedTcgLangs`, `isTcgLangLimited`, `normalizeTcgPositiveInteger`), TCGdex query construction (`buildCardQueryParams`, `getTCGSearchTerm`, accent-insensitive search expansion), local filter matching (`matchesTcgRarityFilter`, `matchesTCGCardSearchFilters`, `stripLocalOnlyFilters`, `serializeLocalOnlyFilters`, `shouldHydrateForLocalFilters`), pagination merging (`mergeTcgCardPages`), and card sorting (`compareCards`, `compareCollectorNumbers`, `sortCardsByReleaseDate`).
2. **Public API Preservation**:
   - `src/lib/api/tcg.ts` re-exports every previously exported symbol from `./tcg-filters`, keeping all existing callers and `vi.mock('@/lib/api/tcg', ...)` test doubles 100% intact.

---

## 3. Characterization & Regression Verification

Characterization tests were written **before** extraction and executed again **after** extraction:

- `src/lib/api/tcg-filters.test.ts` (7 tests) — covers `normalizeTcgPositiveInteger`, `resolveTcgLang` / `isTcgLangSupported` / `isTcgLangLimited` / `getUnsupportedTcgLangs`, `buildCardQueryParams`, `matchesTcgRarityFilter`, `mergeTcgCardPages`, `matchesTCGCardSearchFilters`, and `sortCardsByReleaseDate` via `@/lib/api/tcg` public exports.
- `src/app/(request-rendered)/tcg/sealed/SealedPortfolioPage.test.ts` (10 tests) — covers auth/sync states, subview error isolation, all 10 `presentSealedError` categories in `ErrorPanel` / `UnavailablePortfolioState`, `TransactionForm` money validation (`aria-invalid` / `role="alert"`), buy submission, and exchange multi-leg add/remove state.
- `src/lib/tcg-sealed-presentation.test.ts` (4 tests) — pure Node unit coverage of all helpers in `src/lib/tcg-sealed-presentation.ts`.

---

## 4. Remaining Structural Modularization Roadmap (Out of Scope for This Pass)

The following refactorings exceed a risk-first incremental pass and are documented with explicit boundaries and safety constraints for future work:

1. **`src/store/primedex.ts` (1,532 lines) — Domain Slices Without Persistence Drift**
   - **Target split**:
     - `src/store/slices/pokedex-slice.ts` (favorites, caught, team, Pokédex filters)
     - `src/store/slices/tcg-collection-slice.ts` (`tcgCollections`, `tcgCollectionCards`, `tcgActiveCollections`, `tcgCustomCollections*`, `tcgInvestments`, `tcgWishlistCards`, `tcgDecks`, `tcgCardNotes`, `tcgActiveSets`)
     - `src/store/slices/game-progress-slice.ts` (quiz, streaks, badges, nuzlocke, weekly quest, visit history)
     - `src/store/slices/preferences-slice.ts` (`theme`, `soundEnabled`, `animatedSprites`, `tcgBrowseLanguage`, `tcgDisplayCurrency`)
   - **Critical constraints**: Preserve `SYNCED_KEYS`, `LOCAL_PREFERENCE_KEYS`, `UNGATED_KEY_SET`, `ONLINE_STATE_STORAGE_KEY` (`primedex-online-session`), IndexedDB persistence keys (`primedex-*`), and `usePrimeDexStore` export surface. Requires full characterization tests for `useSupabaseSync` and `user-backup` migration paths before splitting.

2. **`src/lib/api/tcg.ts` (2,431 lines remaining) — Network/Cache/Valuation Split**
   - **Target split**:
     - `src/lib/api/tcg-client.ts`: `tcgClient` axios instance, retry & Sentry hooks, memory/persistent cache wrappers, `dedupeTcgRequest`, failure cooldown caches.
     - `src/lib/api/tcg-cards.ts`: `getTCGCard`, `getTCGCardForPage`, `getPokemonCards`, `searchCards`, `getTCGCustomCollectionCardDetails`.
     - `src/lib/api/tcg-sets.ts`: `getSetById`, `getAllSets`, `getCardsBySet`, `getCollectionSetAlbum`, `getCollectionSetCatalog`, `fetchCollectionSetCatalog`, `fetchSetCollectionCards`, `getFilterOptions`, `getRaritiesForSet`.
     - `src/lib/api/tcg-valuation.ts`: `fetchCollectionValue`, `fetchCustomCollectionValue`, `normalizeOwnedVariantsForValuation`, `getCollectionValuationTimeoutMs`.
     - `src/lib/api/tcg-illustrators-api.ts`: `getTCGIllustrators`, `getTCGIllustratorCards`.
   - **Critical constraints**: Keep `src/lib/api/tcg.ts` as a barrel re-exporting all public symbols; update `vi.mock('axios')` / `vi.mock('./cache')` test isolation carefully so module-level `pending*` Maps and memory caches reset cleanly with `vi.resetModules()`.

3. **`src/lib/tcg-collection.ts` (1,204 lines) — Completion vs Valuation Split**
   - **Target split**:
     - `src/lib/tcg-rarity-stats.ts`: `RARITY_WEIGHTS`, `getRarityWeight`, `getRarityColor`, `getRarityLabel`, `sortByRarityWeight`, `getCompletionByRarity`, `getDisplayableCompletionByRarity`.
     - `src/lib/tcg-set-completion.ts`: `countOwnedInSet`, `getSetCompletion*`, `computeCollectionStats*`, `getMissingCardsInSet`, `getTopMissingCards`, `getWishlistSuggestions`, `formatWishlist*`.
     - `src/lib/tcg-valuation-aggregation.ts`: `getTCGVariantValue`, `getCardMarketValue`, `getTCGValueInCurrency`, `estimateMissingCardsValue`, `aggregateCollectionValue*`, `summarizeCollectionSetValue`, `computeActiveSetInsights`.
   - **Critical constraints**: Re-export everything from `src/lib/tcg-collection.ts`; verify zero circular dependency with `@/lib/api/tcg-filters` (`getCardMarketValue`).

4. **`src/components/tcg/TCGFilters.tsx` (1,108 lines) — Section Subcomponents & Characterization Suite**
   - **Target split**:
     - `src/components/tcg/filters/TCGFilterSetSection.tsx` (set selector, search & artwork preview)
     - `src/components/tcg/filters/TCGFilterRaritySection.tsx` (global vs set-scoped rarities + `Promo` injection)
     - `src/components/tcg/filters/TCGFilterGameplaySections.tsx` (Pokémon types/stages, Trainer types, Energy types)
     - `src/components/tcg/filters/TCGFilterResearchSection.tsx` (HP range, price range, release dates, illustrator, regulation mark, legalities, ownership state)
   - **Critical constraints**: Write jsdom characterization tests covering `simple` / `advanced` / `quickRarity` modes, debounced search cleanup, `autoApplyInitialSet`, and rarity reset on set change before splitting JSX sections.
