# Lunidex — optimisation des performances (campagne locale)

**Date :** 13 décembre 2026
**Référence :** `2a7e23ecff1a4e076a4e01f85cc35870c99fdcab` (`master`)
**Branche de travail :** `arena/041fc6b9-lunidex`
**Périmètre de code modifié :** cache client, configuration du build Webpack et chargement différé du client PostHog pour les appels d’événement concernés. Aucune migration, modification de schéma, dépendance, infrastructure ou fonctionnalité produit. Les fichiers connus comme liés aux sujets P2, au deck-builder et à la synchronisation Supabase/Neon n’ont pas été modifiés.

## Décision d’isolation

L’état initial était propre. Le dépôt ne présentait qu’un worktree (`/home/user/Lunidex`), sur la branche Arena active, avec `master` et `origin/master` au même commit de référence. Aucun worktree, branche locale supplémentaire ni changement préalable non commité n’était présent ; aucun conflit visible avec les travaux P2 ou la migration Neon n’a été détecté.

**La création d’une nouvelle branche/worktree dédiée n’a pas été effectuée :** Arena impose de conserver la branche active `arena/041fc6b9-lunidex` pour toutes les modifications de cette session. Elle est donc la branche livrée. Aucun push, merge, déploiement ou accès à une base distante n’a été réalisé.

Le skill UI/UX a été consulté ; il ne prescrivait pas de changement visuel pour ce travail. Les consignes du projet et le guide local Next.js 16 « Memory Usage » ont été consultés avant la modification de configuration.

## Résumé exécutif

Trois constats étayés ont donné lieu à des modifications :

1. La politique de limite du cache (500 entrées) protégeait IndexedDB mais pas son miroir localStorage, ni le mode de repli utilisé quand IndexedDB est indisponible. Les écritures successives pouvaient donc laisser croître les copies locales sans borne.
2. Le diagnostic du build indiquait `useBuildWorker: false`. La configuration enveloppée par les intégrations Webpack du projet désactivait donc le worker Webpack par défaut. Sur l’environnement de mesure, le build sans worker échouait sur une limite mémoire ; avec `webpackBuildWorker: true`, le build de production a abouti.
3. Un chunk partagé de 285 096 octets (`b468fba8-4ea861a5b129fb78.js`, 92 542 octets gzip sur le build final) était référencé par le HTML initial des pages Pokédex, détail Pokémon et dashboard. Plusieurs composants de ces parcours importaient synchroniquement le client PostHog pour un simple appel de capture. Ces appels passent maintenant par `posthog-capture.ts`, qui vérifie synchroniquement le choix de consentement versionné sans importer la mesure produit, puis partage une promesse d’import unique du client PostHog seulement après consentement accordé. Le consentement est contrôlé de nouveau après le chargement. Le build final conserve le chunk d’analytics comme ressource disponible, mais il n’est plus référencé dans les scripts initiaux de ces trois pages.

Le cache est testé en charge concurrente dans une page et avec stockage inaccessible, mais pas entre plusieurs onglets ; sa limite reste donc best-effort face aux mutations concurrentes inter-onglets et aux erreurs de suppression. Le worker permet le build complet et le smoke standalone local ; le workflow GitHub lui-même n’a pas été lancé. Pour PostHog, le retrait du chunk des scripts initiaux et les transferts gzip ont été mesurés localement ; les tests unitaires valident le consentement à l’appel et après chargement, les événements concurrents et l’initialisation unique. Aucun navigateur n’a vérifié l’envoi réseau réel, les événements avant fermeture/navigation ou les Core Web Vitals. Aucun gain utilisateur général de LCP, INP, CLS ou mémoire n’est revendiqué.

## Constats et changements réalisés

| Fichier | Changement | Motif / preuve |
| --- | --- | --- |
| `src/lib/api/cache.ts` | Lors d’une éviction IndexedDB, supprime les clés miroir correspondantes. Au premier write du contexte, réconcilie une fois un miroir historique localStorage trop grand ; en fallback IndexedDB, applique ensuite la limite de 500 entrées par éviction en lot. Les clés hors préfixe restent intactes ; les erreurs localStorage ne bloquent pas IndexedDB. | Le stress test de 650 writes concurrents dans un onglet, le nettoyage d’un miroir historique et le scénario `SecurityError` sont couverts. La sérialisation existante est par contexte JS, pas inter-onglets. |
| `src/lib/api/cache.test.ts` | Couvre les évictions sur les deux miroirs, le mode sans IndexedDB, le nettoyage d’un miroir hérité, le maintien des données utilisateur et les échecs d’accès au stockage. | Suite complète et tests ciblés réussis. |
| `next.config.ts` | Active `experimental.webpackBuildWorker: true`. | Le diagnostic Next.js donnait `useBuildWorker: false` avant cette option ; le build baseline échouait sur la mémoire du processus Node. Le build candidat a terminé avec `useBuildWorker: true`. |
| `src/lib/posthog-capture.ts`, `src/lib/posthog-consent.ts`, `src/lib/posthog-client.ts`, `src/lib/product-measurement.ts` | Un contrôle léger synchrone du consentement versionné empêche les événements pré-consentement d’entrer dans la file d’import. Une promesse partagée charge un seul client ; le consentement est revérifié après son chargement, et le client existant reste responsable de l’initialisation unique, du doubletage et de la capture assainie. | Tests couvrant choix absent/obsolète, refus, retrait pendant import, événements concurrents, capture et initialisation idempotente. |
| 11 appelants hors périmètre P2/synchronisation | Remplacent l’import direct par `posthog-capture` : filtres, recherche, carte et favoris Pokémon, carte dashboard, composants anniversaire, modal d’authentification, page de réinitialisation et détail Pokémon. Deck-builder et `useSupabaseSync` sont exclus volontairement. | Les noms d’événements, propriétés et pipeline de capture restent inchangés. |
| `docs/audits/2026-12-13-optimisation-performances.md` | Présent rapport de campagne et limites de mesure. | Traçabilité des résultats et absence de surinterprétation. |

La limite, le TTL, le préfixe, le format des valeurs, les règles de fraîcheur et le comportement de repli existants sont conservés. Aucun cache distant ou service supplémentaire n’a été introduit.

## Mesures disponibles

### Comparatif cache localStorage

Scénario automatisé : 650 écritures cache, avec une donnée utilisateur hors préfixe cache. Avant, l’ancien test confirmait 650 clés miroir. Après, le test confirme une limite de 500 entrées cache maximum et préserve les données utilisateur ; l’exécution de cette campagne a observé 450 entrées cache (451 clés au total, dont la préférence utilisateur).

| Indicateur | Avant | Après | Écart mesuré |
| --- | ---: | ---: | ---: |
| Entrées cache localStorage après 650 écritures | 650 | 450 observées ; plafond testé : 500 | −200 observées (−30,8 %), plafond garanti par scénario : −150 (−23,1 %) |
| Préférence utilisateur conservée | Oui | Oui | Aucun changement |
| Dernière entrée du lot conservée | Oui | Oui | Aucun changement |

Il s’agit d’un compteur d’entrées dans un stockage synthétique, pas d’une mesure d’octets de RAM, de quota disque, ni d’un benchmark représentatif des tailles de payloads en production. Le résultat dépend aussi de la stratégie existante qui évince par lots.

### Build de production

Mesures effectuées avec Node `v22.22.3`, npm `10.9.8`, Next.js `16.4.5`, sur le même environnement de sandbox. Le build candidat complet comprend la compilation, TypeScript, génération des pages et finalisation des traces.

| Essai | Résultat | Durée / observation |
| --- | --- | --- |
| Référence, configuration d’origine, `npm run build` | Échec : V8 atteint sa limite de heap pendant la compilation | 81,3 s ; heap observé dans les derniers GC autour de 1,7–1,8 Gio |
| Référence, `NODE_OPTIONS=--max-old-space-size=3072 npm run build` | Processus tué par l’environnement | 68,8 s ; aucune hausse de limite appliquée à l’application elle-même |
| Essai temporaire `webpackMemoryOptimizations: true` | Processus tué ; option retirée car aucun bénéfice démontré dans cet environnement | 249,0 s |
| Candidat, `webpackBuildWorker: true`, `npm run build` | **Réussi**, le log final confirme `webpackBuildWorker`; génération complète des routes. Le build et le standalone smoke test ont réussi après les modifications finales. | Build précédent de campagne : 232,9 s ; dernier build final : 142,8 s. Ces runs ne sont pas un A/B contrôlé ; aucun gain de durée n’est revendiqué. |

Les trois premiers essais ne terminent pas le build : leur temps n’est pas comparable à celui d’un build complet. Il n’est donc pas valable d’en déduire un pourcentage de gain de temps ou de mémoire. La preuve utile est que le build complet a réussi avec le worker activé, là où le build de référence échouait dans cette sandbox. Un profil de pic RSS simultané des processus et une répétition A/B sur une machine de capacité stable restent nécessaires pour quantifier le gain mémoire et son coût en durée.

### Compatibilité Next.js et pipelines CI/CD

`package.json` lance `next build --webpack`; `next.config.ts` combine Sentry/PWA wrappers, `optimizeCss` et `webpackBuildWorker`. Le build final a réussi avec ces options ensemble. `.github/workflows/ci.yml`, `deploy-ovh.yml` et `deploy-ovh-production.yml` appellent le même `npm run build`; les Dockerfiles réutilisent aussi cette commande. `node scripts/ci/smoke-standalone.mjs` réussit et valide le standalone, health endpoint et métadonnées. Cela vérifie la compatibilité locale du chemin de build, mais pas le runner GitHub, le builder Docker distant ni l’image publiée ; aucune action CI/CD distante n’a été lancée.

### Transfert JavaScript local et différé PostHog

Sur le serveur standalone local final, les URLs de script initiales ont été extraites du HTML puis demandées avec `Accept-Encoding: gzip`; toutes ont renvoyé HTTP 200. Les temps HTML ci-dessous sont les médianes de cinq requêtes séquentielles par route. Il ne s’agit pas d’un navigateur : pas de cache client, waterfall complet, exécution JavaScript, interaction, consentement ni mesure des ressources différées.

| Route | JS gzip initial candidat mesuré | Estimation baseline antérieure | Écart indicatif | HTML HTTP, médiane total (baseline antérieure) |
| --- | ---: | ---: | ---: | ---: |
| `/fr` | 316,0 kB | 315 kB | +1,0 kB | 21,8 ms (20,8 ms) |
| `/fr/pokedex` | 392,6 kB | 473 kB | −80,4 kB (−17,0 %) | 22,3 ms (18,4 ms) |
| `/fr/pokemon/pikachu` | 437,9 kB | 505 kB | −67,1 kB (−13,3 %) | 317,0 ms (283,8 ms) |
| `/fr/tcg` | 431,8 kB | 431 kB | +0,8 kB | 294,7 ms (278,0 ms) |
| `/fr/team` | 443,2 kB | 442 kB | +1,2 kB | 57,6 ms (42,5 ms) |
| `/fr/quiz` | 450,9 kB | 450 kB | +0,9 kB | 53,4 ms (44,7 ms) |
| `/fr/dashboard` | 390,2 kB | 483 kB | −92,8 kB (−19,2 %) | 43,9 ms (37,5 ms) |

La baseline JS est l’estimation gzip locale des chunks du build précédent, tandis que le candidat mesure les réponses gzip réelles du serveur local. Les tailles par route sont donc indicatives et non une comparaison identique instrumentée ; la seule conclusion forte est la suivante : le chunk de 285 096 octets bruts (92 542 octets gzip) n’est plus dans la liste des scripts HTML initiaux de Pokédex, détail Pokémon et dashboard, alors qu’il y apparaissait auparavant. Le fichier de chunk existe toujours dans le build et peut être chargé par une frontière asynchrone. Les autres changements de découpage et les morceaux communs expliquent que l’écart total par route ne soit pas exactement égal à 92,5 kB.

Les médianes de réponse HTML ne montrent pas d’amélioration cohérente après modification ; la page Pokémon et le TCG ont de longues attentes serveur, indépendantes d’une simple mesure de JS navigateur. Sur la route carte de test, 5/5 réponses restent HTTP 500, car l’upstream `api.tcgdex.net` échoue en TLS (`ECONNRESET`) dans cette sandbox. Cette panne n’est pas interprétée comme un statut normal du fournisseur.

### Smoke test standalone final

`node scripts/ci/smoke-standalone.mjs` a réussi sur l’artefact final : patch du runtime App Router détecté, serveur standalone démarré, `/api/healthz`, `robots.txt` et `manifest.webmanifest` validés. Les médianes HTML de cinq requêtes par route figurent dans le tableau précédent ; le serveur a été arrêté après contrôle. Aucun relevé RSS final comparable au baseline n’a été effectué.

## Contrôles exécutés

| Contrôle | Résultat |
| --- | --- |
| `npm ci` | Réussi, lockfile respecté ; 1 313 paquets installés. npm signale 35 vulnérabilités dans l’arbre existant ; aucune dépendance n’a été modifiée. |
| `npm test` (état final) | **201 fichiers, 1 288 tests réussis.** Les avertissements React `act(...)`, attribut `prefetch` et erreurs d’upstream simulées sont signalés par les tests existants. |
| Tests ciblés cache | **12 réussis**, avec burst 650, purge d’un miroir historique et `SecurityError` localStorage. |
| Tests ciblés PostHog / consentement | **14 tests** sur wrapper, validité du consentement et client ; plus **15 tests** de mesure produit, tous réussis. |
| `npm run lint` | Réussi. |
| `npm run typecheck` | Réussi. |
| `npx tsc --project packages/core/tsconfig.json --noEmit` | Réussi. |
| `npm run seo:check` | Réussi pour les contrôles de sources ; la validation d’un sitemap déployé n’a pas été effectuée. |
| `npm run build` candidat | **Réussi** avec le worker Webpack. |
| Smoke test serveur candidat | Les quatre routes ci-dessus ont renvoyé HTTP 200. |
| E2E navigateur, comparaison visuelle, LCP/INP/CLS, charge et sessions mémoire prolongées | Non exécutés : aucun binaire Chromium/Chrome disponible dans cet environnement. |

## Mesures non obtenues et limites

- Pas de référence et de comparaison contrôlées du RSS serveur au repos, sous charge et au pic ; pas de profil de fuite mémoire ou de heap snapshots.
- Pas de charge API reproductible, de débit, ni de latences p50/p95 sur plusieurs répétitions. Le smoke test HTTP est trop petit pour servir de benchmark.
- Pas de navigateur disponible : les volumes JS initiaux ont été obtenus par requêtes HTTP au serveur local, mais aucune mesure navigateur du waterfall complet (CSS, images, cache, ressources déclenchées après interaction), de l’exécution/hydratation, des Core Web Vitals, de la navigation client, de l’INP ou de régression visuelle n’a été faite.
- Pas de campagne de sessions utilisateur prolongées, de multi-onglets ou d’utilisation hors ligne après modification du cache.
- L’ancienne campagne détaillée du 3 octobre 2026 documentée dans `docs/audits/2026-10-03-performance-lunidex.md` concerne une autre référence et d’autres changements ; elle n’est pas présentée comme baseline avant/après de ce chantier.
- Les logs du build montrent des replis sur des sources TCG/moves indisponibles pendant la génération ; les routes gardent leurs réponses et les tests sont passés, mais les données distantes n’étaient pas validées contre les services réels.

## Optimisations envisagées puis écartées

- `webpackMemoryOptimizations: true` : essayé, build tué après 249 s ; retiré, car le bénéfice n’a pas été démontré.
- Augmenter `NODE_OPTIONS` à 3 Gio : le processus a été tué par l’environnement ; pas retenu comme réglage applicatif ou contournement artificiel.
- Mise à jour ou suppression de dépendances, changement d’infrastructure, cache externe et migration de base : non nécessaires aux causes prouvées, non autorisés ou hors périmètre.
- Refactorisation globale de composants, des API, des requêtes Neon ou des listes : aucune modification spéculative sans profiler navigateur/API et mesurer les parcours.

## Recouvrement des chantiers et limites de périmètre

Le worktree Git ne montre qu’un seul worktree sur `arena/041fc6b9-lunidex`; la liste des fichiers modifiés ne comprend ni `DeckBuilderClient`, ni `useSupabaseSync`, ni fichiers de migration Neon/VPS, ni composants identifiés dans l’audit P2 d’octobre. Aucune modification de workflow CI, Dockerfile, base ou dépendance n’a été faite. La revue est limitée aux fichiers et audits présents dans ce clone : elle ne peut pas révéler des changements non commités sur les machines d’autres contributeurs ou les branches non récupérées.

## Verdicts individuels

| Optimisation | Verdict | Ce qui est établi | Condition / réserve |
| --- | --- | --- | --- |
| Limite du cache local | **NO-GO pour la garantie stricte inter-onglets** | Les 650 écritures concurrentes same-tab, l’éviction IndexedDB, la purge d’un vieux miroir, le fallback et `SecurityError` passent ; la protection dans un contexte est étayée. | IndexedDB fait plusieurs opérations non transactionnelles entre onglets ; le miroir localStorage est best-effort si remove/scan échoue. Sans vrai test multi-onglets, je ne garantis pas une borne stricte ou l’absence d’éviction d’une écriture concurrente. Pas de gain de vitesse utilisateur mesuré. |
| `webpackBuildWorker: true` | **GO local** | Build final `npm run build` réussi avec l’option et wrappers, puis smoke standalone CI réussi. Les workflows CI/préproduction/production et Docker utilisent la même commande. | Aucun workflow distant/runner GitHub ou Docker Buildx n’a été lancé. Le gain mémoire n’est pas mesuré ; pas de claim de gain de durée reproductible. À qualifier sur runner CI avant déploiement. |
| Chargement différé PostHog | **NO-GO pour certifier zéro perte en production** | Tests vérifient refus avant import, retrait pendant chargement, deux événements concurrents remis au client, et `posthog.init` appelé une fois. Le chunk de 92,5 kB gzip est absent du HTML initial des routes ciblées ; tous les scripts initiaux demandés localement répondent 200. | Le module peut échouer à charger ou l’onglet se fermer avant sa résolution ; aucun navigateur/upstream PostHog réel n’a confirmé livraison réseau, navigation/refresh immédiat, ni doubles événements sur vrais parcours. L’import différé ne promet pas un transport durable. |

**Bénéfices mesurés :** cache plafonné dans les scénarios unitaires ; sortie du chunk analytics du HTML initial ciblé ; build et standalone locaux réussis. **Bénéfices attendus, non mesurés côté utilisateur :** moins de JS initial sur 3 routes et moindre croissance du stockage miroir. **Vérifications impossibles ici :** test réel inter-onglets, capture PostHog réseau avec consentements et unload/navigation, Web Vitals/visuel, runner GitHub et image Docker Buildx distante.

Aucun push, merge, lancement de workflow, accès base distante ou déploiement n’a été effectué. Les commits locaux sont séparés par sujet pour permettre leur revue/intégration indépendante ; le rapport est isolé dans un commit documentaire additionnel.
