# Intégration Poképédia (produits scellés TCG) — Guide de déploiement, rollback et limites

## Licence et attribution

- **Code de Lunidex** : licence MIT inchangée.
- **Données importées de Poképédia** : soumises à la licence **CC BY-NC-SA 3.0** (`https://creativecommons.org/licenses/by-nc-sa/3.0/deed.fr`).
  - Une attribution visible et un lien direct vers la fiche Poképédia source (`source_url`) sont affichés dans `SealedMetadataSection` et `TCGCardSealedProductsSection`.
  - Aucune illustration / image Poképédia n'est importée ni hébergée par Lunidex.
  - Les métadonnées Poképédia sont stockées dans une table dédiée (`public.tcg_sealed_product_metadata`), séparées des données Cardmarket et TCGdex.
  - **Vigilance juridique avant mise en production** : la clause `NC` (NonCommercial) de CC BY-NC-SA 3.0 interdit toute exploitation commerciale sans autorisation spécifique des ayants droit ; la clause `SA` (ShareAlike) impose le partage dans les mêmes conditions en cas de redistribution des données adaptées. À valider selon le modèle économique de Lunidex avant publication.

## Déploiement (sans interruption de service)

1. **Migration SQL** (exécutée manuellement après validation) :
   ```bash
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f neon/migrations/0017_tcg_sealed_product_metadata.sql
   ```
   - La migration est **idempotente** (`if not exists`, `drop trigger if exists`).
   - Le code applicatif tolère l'absence temporaire de la table (`42P01` → `null` / `[]` / sync `unavailable`).
   - Aucune table existante (`tcg_sealed_products`, `tcg_sealed_price_snapshots`, `tcg_sealed_transactions`, `tcg_sealed_allocations`, `tcg_sealed_aliases`, `tcg_sealed_audit`, `tcg_sealed_portfolio_daily`) n'est modifiée.

2. **Déploiement de l'application** :
   - Déployer la branche `feat/pokepedia-sealed-enrichment` via la procédure standard.
   - Aucune nouvelle variable d'environnement ni dépendance runtime requise.

3. **Premier import complet** :
   - Déclenché automatiquement lors de la prochaine exécution du cron `/api/cron/tcg-sealed-sync` après la synchronisation Cardmarket.
   - L'import Poképédia est **isolé** : en cas d'erreur réseau, HTTP 429 ou 5xx de Poképédia, la synchronisation Cardmarket réussit normalement (HTTP 200) et l'erreur est journalisée dans Sentry (`operation: 'sealed-pokepedia-sync'`).
   - Les exécutions suivantes sont **incrémentales** (vérification des `pokepedia_revision_id` et `content_hash`) et n'exécutent aucun `UPDATE` ni invalidation de cache lorsque rien n'a changé.

## Rollback

- **Rollback applicatif** : redéployer le commit précédent. La table `public.tcg_sealed_product_metadata` reste inerte sans impacter l'existant.
- **Rollback base de données (optionnel)** :
  ```sql
  begin;
  drop table if exists public.tcg_sealed_product_metadata;
  delete from public.tcg_sealed_settings where key in ('pokepedia_sync_lock', 'pokepedia_last_sync');
  commit;
  ```
  Aucune collection, transaction, allocation ou donnée Cardmarket n'est affectée.

## Limitations connues (issue du dry-run réel du 20/12/2026)

- Sur **803** fiches `Modèle:Infobox Produit JCC` récupérées (**0** erreur d'extraction) et **4 565** produits scellés Cardmarket :
  - **203** correspondances certaines (`25,3 %`) : 200 `exact-en-name`, 1 `exact-fr-name`, 2 `manual`.
  - **12** correspondances ambiguës (`1,5 %`), jamais importées automatiquement (ex. collisions *Pyroar Box*, *Melmetal-GX*, *BREAK Evolution Box: Ho-Oh and Lugia*, *Urshifu*).
  - **588** fiches sans correspondance exacte (`73,2 %`), conservées hors du portefeuille.
- **3 des 8 cas de référence non associés automatiquement** :
  - `895572` (*Mini Tin Pikachu et Prismillon*) : regroupé dans une fiche unique Poképédia (`Mini-boîte 30e Anniversaire`) couvrant les 10 boîtes.
  - `834830` (*ETB ME01 Lucario*) et `834831` (*ETB ME01 Gardevoir*) : absentes de la liste `embeddedin` de `Modèle:Infobox Produit JCC` à la date du dry-run.
- La résolution automatique des `tcgdexCardId` pour les cartes promotionnelles reste à enrichir via un mapping explicite code-extension Poképédia → identifiant TCGdex ; la section « Présente dans les produits scellés » fonctionne déjà par correspondance exacte `tcgdexCardId` ou `(setCode, cardNumber)` normalisé.

## Métriques de matching Avant → Après (`docs/reports/pokepedia-dry-run-report.md`)

| Métrique | Avant | Après | Delta |
| --- | ---: | ---: | ---: |
| Produits physiques extraits | 803 | 849 | +46 |
| **Correspondances certaines** | **203** (25,3 %) | **415** (48,9 %) | **+212** |
| Correspondances ambiguës (jamais importées) | 12 | 12 (1,4 %) | +0 |
| Non associés | 588 | 422 (49,7 %) | -166 |
| **Produits de référence associés** | 5/8 | **8/8** | +3 |
| **Mini Tins 30e Anniversaire associées** | — | **10/10** | — |

## Validation PostgreSQL 17.12 & Benchmark

Cluster PostgreSQL 17.12 isolé et temporaire (supprimé après vérification).

- **Migrations appliquées sans erreur** : stubs prérequis (`app.users`, `public.set_updated_at()`, `public.require_active_account()`, rôles `authenticated`/`anon`), `0005_tcg_sealed_portfolio.sql`, `0006_tcg_sealed_exchanges.sql`, `0007_tcg_sealed_multi_product_exchanges.sql`, puis `0017_tcg_sealed_product_metadata.sql` exécutée **deux fois** (idempotence confirmée).
- **Données seedées** : 3 produits réels (`834830`, `895572`, `895577`), 1 utilisateur, 2 transactions, 1 allocation, 3 snapshots de prix, et métadonnées Poképédia (`834830` avec promo `Riolu` → `mep-010`).
- **Upsert incrémental** : 1er passage `3` lignes écrites ; 2e passage identique `0` ligne écrite (`updated_at` inchangé).
- **Purge d'une page Poképédia supprimée simulée** : `1` ligne obsolète supprimée ; `tcg_sealed_product_metadata` (`3`), `tcg_sealed_transactions` (`2`), `tcg_sealed_allocations` (`1`) et `tcg_sealed_price_snapshots` (`3`) intactes.

### Latences mesurées (50 itérations après warmup)

| Requête | Médiane (ms) | p95 (ms) | Min / Max (ms) |
| --- | ---: | ---: | ---: |
| Détail produit SANS jointure métadonnées | 0,207 | 0,264 | 0,159 / 0,391 |
| Détail produit AVEC lookup métadonnées | 0,297 | 0,362 | 0,258 / 0,567 |
| Lookup GIN carte→scellé (`promo_cards @> ...`) | 0,145 | 0,235 | 0,122 / 0,257 |
| Requête complète `getSealedProductsByTcgdexCard` | 0,245 | 0,329 | 0,217 / 0,416 |

> Note : avec 3 lignes seedées, le planificateur PostgreSQL choisit naturellement un `Seq Scan` (`Execution Time: 0.007 ms` sur `EXPLAIN ANALYZE`) ; l'index GIN `tcg_sealed_product_metadata_promo_cards_gin_idx` (`jsonb_path_ops`) est en place pour la volumétrie de production.

## Build de production & QA Playwright (Desktop & Mobile)

- **Build de production** : `npm run build` (`next build --webpack`) **exit 0** (warning préexistant `web-push` dans `src/app/(request-rendered)/api/push/send/route.ts`).
- **Endpoints API vérifiés sur le serveur standalone (`http://127.0.0.1:3107`)** :
  - `GET /api/tcg/sealed/market-products/834830` → **HTTP 200** (retourne produit, snapshot prix et métadonnées Poképédia complètes avec `Riolu` → `mep-010`).
  - `GET /api/tcg/cards/mep-010/sealed-products` → **HTTP 200** (retourne le produit `834830`).

| Page | Viewport | HTTP | Overflow horizontal | Console / Page / Réseau >= 400 | Vérifications clés |
| --- | --- | ---: | --- | --- | --- |
| `/fr/tcg/sealed/market/834830` | Desktop (1440×900) | 200 | Non (`1440/1440`) | 0 / 0 / 0 | Nom FR, date FR (`10 octobre 2025`), boosters (`9`), promo `Riolu` → lien `/fr/tcg/cards/mep-010`, EAN (`0196214114852`), attribution `CC BY-NC-SA 3.0` + lien Poképédia |
| `/fr/tcg/sealed/market/834830` | Mobile (390×844) | 200 | Non (`390/390`) | 0 / 0 / 0 | Layout responsive propre, nom FR, EAN, attribution `CC BY-NC-SA 3.0` |
| `/fr/tcg/cards/mep-010` | Desktop (1440×900) | 200 | Non (`1440/1440`) | 0 / 0 / 0 | TCGdex résolu, section « PRÉSENTE DANS LES PRODUITS SCELLÉS », lien vers `/fr/tcg/sealed/market/834830`, attribution `CC BY-NC-SA 3.0` |
| `/fr/tcg/cards/mep-010` | Mobile (390×844) | 200 | Non (`390/390`) | 0 / 0 / 0 | Responsive sans débordement, attribution `CC BY-NC-SA 3.0` |

Captures d'écran archivées hors dépôt (scratch) :
- `sealed-834830-desktop.png`
- `sealed-834830-mobile.png`
- `card-mep010-desktop.png`

## PR #169 Review Checklist

| Axe | Statut | Vérification |
| --- | --- | --- |
| Requêtes externes & SSRF | OK | Origine HTTPS fixe (`https://www.pokepedia.fr/api.php`), jamais pilotée par une entrée utilisateur ; timeout `AbortController` (20 s), backoff exponentiel (`Retry-After` plafonné à 30 s, 3 tentatives max), `User-Agent` honnête (`LunidexBot/1.0`). |
| Intégrité PostgreSQL | OK | FK `on delete cascade`, contraintes `check` complètes (`source`, `source_url`, `ean`, `release_date_precision`, `match_status='certain'`, `match_confidence` 0–1, `content_hash` 64 chars, tableaux JSONB), SQL 100 % paramétré (`$1..$4` / `jsonb_to_recordset`), aucune mutation des tables existantes, repli propre sur `42P01`, migration `0017` idempotente. |
| Isolation des erreurs | OK | `runIsolatedPokepediaSync` intercepte toute erreur Poképédia ; `/api/cron/tcg-sealed-sync` conserve HTTP 200 pour la sync Cardmarket et journalise l'échec dans Sentry (`operation: 'sealed-pokepedia-sync'`). |
| Déduplication | OK | Contrainte `unique (cardmarket_product_id, source, market, variant_key)` + passe de détection de collision rétrogradant les égalités en `ambiguous` (jamais importées). |
| Invalidation de cache | OK | `sealed_public_market` invalide à la fois `facetsCache`, `catalogueCache`, `productCache` et `cardSealedCache`, uniquement lorsque `rowsWritten > 0 || rowsRemoved > 0`. |
| Licence & attribution | OK | Attribution `CC BY-NC-SA 3.0` + lien source Poképédia visibles dans `SealedMetadataSection` et `TCGCardSealedProductsSection`. Licence MIT du code inchangée. Aucune image Poképédia importée. |
| Performance | OK | Aucun N+1 (upserts/suppressions par lots JSONB de 100 lignes) ; requêtes liste/facettes inchangées ; index GIN `jsonb_path_ops` sur `promo_cards`. |
| Prévention flake CI | OK | `TCGCardDetailContent` passe `enabled={Boolean(card && isOpen && mounted && !demoOwnership)}` à `TCGCardSealedProductsSection` pour éviter les appels scellés inutiles dans l'overlay de démo anonyme. |
