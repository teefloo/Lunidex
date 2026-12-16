# Mesures locales des optimisations runtime

La baseline est le commit `f1c5f42c`. Les mesures utilisent Node 22, Chromium et deux builds Next.js de production isolés. Les profils navigateur utilisent des contextes neufs, un service worker désactivé et des caches serveur préchauffés. Les résultats varient selon le réseau, le matériel et la charge concurrente.

Aucun gain global de 10× n'a été mesuré. Les gains sont ciblés et les chiffres ci-dessous ne doivent pas être extrapolés à l'ensemble de l'application. La hausse CPU ponctuelle de 15 % sur l'accueil n'a pas été reproduite dans une campagne mobile isolée; les derniers passages montrent un faible écart froid de 5 à 7 %, sans hausse des tâches longues, et une charge plus faible à chaud.

## Résultats ciblés

- Accueil français, document HTML compressé gzip à partir de la réponse locale : la première mesure préliminaire était de 84 523 à 36 077 octets. La comparaison intégrée finale donne 84 523 à 36 648 octets; cette dernière valeur est celle retenue dans le tableau ci-dessous.
- Catalogue TCG, fixture Chromium de 141 cartes et latences simulées de 35 ms par liste et 60 ms par détail : première carte médiane de 906 à 416 ms sur cinq passages. Les appels avant affichage passent de six pages et 24 détails à une extension et huit détails lancés. Les images externes sont bloquées.
- Deux interactions TCG réelles sur un serveur local, recherche et changement de vue : deux réponses RSC totalisant 164 921 octets décodés à zéro, dans chacun des trois passages.
- PostgreSQL 17 éphémère, 30 écritures d'un état synthétique avec 5 000 cartes inchangées : médiane 15,04 à 5,16 ms et p95 16,02 à 7,92 ms. Les résultats incluent les triggers de projection. Le profil garde les horodatages et vérifie les changements de champs, la réparation de snapshots, les insertions et suppressions.

La migration `0015` vérifie les définitions et triggers installés avant toute modification. Un script de répétition utilise les 16 migrations et des fixtures synthétiques sur PostgreSQL 17 éphémère, vérifie la sauvegarde/restauration chiffrée, le retour arrière par restauration pré-`0015`, les projections et un conflit d'écriture entre deux connexions. Aucun snapshot de production n'est utilisé et aucun déploiement ne l'applique automatiquement.

## Bottleneck identifié → changement appliqué

- **Recherche du Pokédex — normalisation répétée à chaque frappe.** Chaque filtre recalculait les formes sans accents du nom et des noms localisés pour chaque Pokémon. Les noms sont désormais normalisés à la demande puis gardés dans un `WeakMap` lié aux objets de données; l'ID exact et le texte d'ID partiel sont calculés une seule fois par requête. Le debounce visuel passe de 300 à 80 ms lorsque le résumé complet est déjà en cache; le debounce froid reste à 300 ms et la télémétrie conserve son délai de 300 ms. La synchronisation des filtres dans l'URL utilise l'historique natif pour éviter une transition RSC pour un changement d'état client.
- **Catalogue TCG — lectures sérielles et détails chargés avant le besoin.** Le tri par ID/numéro d'une extension entière parcourait les pages `/cards`, puis demandait les détails de toutes les cartes avant le premier affichage. Pour une extension canonique dont le résumé localisé annonce un total exact, avec IDs uniques et correspondants à l'extension, le catalogue trie ce résumé et applique la pagination localement; tout cas incomplet reprend l'ancien chemin paginé. Les détails d'affichage sont chargés à proximité du viewport avec une concurrence plafonnée à huit, et leur clé de cache distingue les réponses résumé des réponses complètes. Enfin, les filtres locaux et le changement de vue écrivent dans l'historique natif lorsque la langue effective des données ne change pas, évitant les transferts RSC mesurés. Les navigations qui changent réellement de langue gardent la navigation Next.
- **Démarrage des pages localisées — dictionnaire client trop large.** Les pages statiques d'accueil et du Pokédex sérialisaient un ensemble de traductions plus large que celui utilisé dans leur shell et leurs interactions. Le layout de ces routes envoie maintenant une liste explicite de chemins de traduction, en conservant les dictionnaires complets côté serveur. Les diminutions HTML gzip et LCP observées figurent dans la comparaison intégrée.
- **PostgreSQL — projections utilisateur recalculées sur des données inchangées.** Les triggers recomposaient les projections même lorsque l'état source des 5 000 cartes n'avait pas changé. La migration `0015` valide les définitions et triggers présents, puis permet d'ignorer ces recalculs inutiles tout en laissant les mises à jour réelles, réparations, insertions et suppressions couvertes par le profil. Le gain mesuré vient d'un cluster PostgreSQL 17 temporaire local, pas d'une base de production.

La collection personnelle a été remesurée avec un benchmark apparié de cinq passages sur 0, 100, 1 000 et 5 000 cartes, authentification simulée et GET distant retardé d'une seconde. Avec un cache IndexedDB chaud, les résumés visibles apparaissent en 208–229 ms avant la réponse distante dans les cinq passages pour chaque taille. Sans cache local préalable, le rendu prend environ 1,54 s et attend la réponse distante. Ces temps ne croissent pas avec le nombre de cartes : aucun recalcul ou coût de rendu proportionnel visible n'est démontré. La page `view=custom` saute maintenant la lecture serveur du catalogue d'extensions, inutile à cette vue; une seule mesure de réponse complète avant préchauffage est passée de 352 à 174 ms, chiffre à considérer comme indicatif seulement. Le temps d'affichage navigateur n'a pas changé de façon mesurable. Aucun changement de synchronisation client n'est justifié.

## Reproduction

- `node scripts/performance-tcg-catalog-browser.mjs http://127.0.0.1:3165` avec un serveur local de production.
- `node scripts/performance-personal-collection.mjs http://127.0.0.1:3000` avec un build local compilé avec `NEXT_PUBLIC_BETTER_AUTH_ENABLED=true`. La session et les données de collection sont fictives.
- `node scripts/performance-user-state-trigger-profile.mjs --verify-auth` avec PostgreSQL 17 installé. Le script crée puis détruit uniquement son cluster temporaire local.
- `node scripts/performance-audit.mjs --base http://127.0.0.1:3165 --output /tmp/lunidex-audit --runs 3 --profiles desktop,mobile --routes /fr,/fr/pokedex,/fr/tcg,/fr/tcg/collection,/fr/tcg/cards/sv03.5-199`.
- `node scripts/performance-journeys.mjs --base http://127.0.0.1:3165 --output /tmp/lunidex-journeys --runs 3 --profiles desktop,mobile`.

Les benchmarks synthétiques isolent un parcours ou une opération et ne prédisent pas un gain global. Les appels directs TCGdex ne constituent pas une étude des quotas ni une mesure du temps de calcul serveur. La répétition PostgreSQL valide le schéma et les fixtures isolées; les conflits multi-appareils sont exercés par deux connexions DB et les scénarios client 409 simulés, sans session Auth réelle sur deux appareils ni snapshot de données réelles.

## Comparaison intégrée finale

Trois passages par profil et version ont produit 60 chargements par version, sans échec, et 90 observations de parcours par version, sans échec ni différence des vingt premiers résultats triés. Les caches serveur étaient chauds. Le réseau TCGdex réel et les autres activités locales peuvent varier entre les campagnes ; trois passages ne permettent pas d'estimer un p95 fiable.

| Mesure médiane | Baseline | Après |
| --- | ---: | ---: |
| Accueil français, HTML gzip | 84 523 o | 36 648 o |
| Pokédex français, HTML gzip | 94 288 o | 46 999 o |
| LCP accueil mobile froid | 1 392 ms | 1 172 ms |
| LCP Pokédex mobile froid | 1 504 ms | 1 120 ms |
| Recherche TCG mobile, résultat | 1 875 ms | 1 895 ms |
| Changement d'extension TCG mobile, résultat | 12 564 ms | 6 092 ms |
| Navigation mobile vers une fiche Pokémon | 439 ms | 430 ms |

La première campagne avait observé 1 485→1 707 ms de `TaskDuration` sur l'accueil mobile (soit +15 %), mais les profils desktop et mobile s'exécutaient alors en parallèle et les échantillons n'étaient pas appariés. Dans la campagne isolée de clôture, cinq passages donnent 1 370→1 432 ms à froid (+4,5 %) et 364→343 ms à chaud (-5,7 %); trois paires alternées donnent 1 355→1 450 ms à froid (+7,0 %) et 359→296 ms à chaud (-17,4 %). Les médianes LCP froid passent de 1 360 à 1 100 ms. Le total des tâches longues reste stable ou baisse (66→63 ms à froid; 57→55 ms à chaud). Le profil CPU Chrome échantillonné place le temps supplémentaire dans des frames anonymes de bundles minifiés partagés et le ramasse-miettes; il ne montre pas de nouvelle tâche longue ni de hotspot applicatif attribuable. La hausse de 15 % n'est donc pas reproductible; aucun correctif micro-optimisé n'est justifié par ces mesures. L'INP reste cumulatif par document et n'est pas une mesure isolée d'arrivée des résultats réseau.

La suite Vitest complète a obtenu 1 394 réussites et deux tests ignorés. `npm run lint`, `npm run typecheck`, le typecheck core, `npm run seo:check` et `npm run build` réussissent. Le lint conserve sept avertissements préexistants dans `production-deploy-safety.test.mjs` et `useSupabaseSync.ts`. La répétition de récupération PostgreSQL et le profil de triggers passent sur PostgreSQL 17 éphémère.

Après mise à jour de l'attente obsolète sur l'historique de prix et activation clavier directe du bouton `moveLater`, la suite complète `npm run test:e2e:tcg-custom` passe : 29 réussites, 0 échec, 0 ignoré. L'échec clavier précédent était intermittent et propre au build optimisé : deux passages baseline ont réussi et deux passages optimisés ont échoué; avec `moveLater.press('Enter')`, le test passe trois fois sur le build optimisé et une fois sur la baseline. L'échec de contraste de la suite publique (58 réussites, 1 échec) et l'assertion d'historique de prix de la suite mock-auth (41 réussites, 1 échec) sont des problèmes de baseline. Le commit `33e3…` avait échoué uniquement sur des assertions obsolètes. Les quatre vérifications du head final `63b5d268` sont réussies : `ci`, E2E déterministes, migration PostgreSQL éphémère et pré-vérification du schéma.

Aucune migration n'a été appliquée en production et aucun déploiement n'a été effectué.

## Mesures de clôture ciblées — 2026-12-16

Les mesures collection utilisent les mêmes builds Node 22, cinq passages par taille, contextes navigateur neufs, auth et données synthétiques, service worker bloqué et délai distant fixe de 1 000 ms. Chaque passage froid est suivi d'un rechargement chaud dans le même contexte. Les profils CPU utilisent Chromium mobile à 4× CPU, 150 ms de latence et 200 Ko/s en téléchargement; cinq passages par build ont été complétés puis trois paires baseline/final ont été alternées.

| Cartes de collection | Froid avant → après | Chaud avant → après | Données locales affichées avant le GET distant (froid / chaud) |
| ---: | ---: | ---: | ---: |
| 0 | 1 545 → 1 536 ms | 228 → 229 ms | 0/5 / 5/5 |
| 100 | 1 546 → 1 536 ms | 208 → 222 ms | 0/5 / 5/5 |
| 1 000 | 1 541 → 1 537 ms | 223 → 220 ms | 0/5 / 5/5 |
| 5 000 | 1 538 → 1 539 ms | 222 → 208 ms | 0/5 / 5/5 |

L'écran mesure le badge de résumé du classeur, pas le chargement de toutes les vignettes de cartes. La campagne confirme que l'IndexedDB existante fournit les données chaudes avant la synchronisation distante, sans ralentissement observable jusqu'à 5 000 cartes. Les mesures froides n'ont pas de copie locale à afficher et attendent donc le GET synthétique. Le changement de route custom évite une lecture d'extensions non utilisée, mais n'a pas déplacé le temps visible de façon mesurable.

Sur le parcours TCG mobile final (cinq passages, même émulation réseau), le changement d'extension donne 6 119 ms; l'intervalle de requêtes TCGdex observé par CDP est de 5 322 ms pour neuf requêtes médianes, dont la somme des durées atteint 12 830 ms en raison des chevauchements. Le résumé `/v2/fr/sets/base1` met environ 4,5–5,2 s à revenir. La recherche donne 2 014 ms; sa requête `/v2/en/cards` dure 1 399 ms et le résultat apparaît environ 20–30 ms après son corps. Le délai résiduel inclut la saisie, le debounce de 300 ms et le rendu. Trois GET directs non bridés ont pris 30–133 ms pour le résumé et 89–241 ms pour la recherche; ces mesures directes n'isolent pas le calcul du serveur TCGdex et ne sont pas comparables au réseau mobile émulé. Le temps dominant reste l'aller-retour upstream sur le profil mobile; aucune hausse de concurrence ou nouvelle couche de cache n'est proposée.

La répétition de récupération de migration a appliqué les 16 migrations, réappliqué `0015` sans effet non idempotent, créé deux sauvegardes chiffrées, puis confirmé les empreintes des projections et fonctions après restauration. Les sessions et codes de vérification ont été invalidés, les clés/configurations d'auth exclues. Une restauration d'avant `0015` a retrouvé les empreintes antérieures. Le conflit simulé entre deux connexions a accepté la première écriture, refusé l'écriture obsolète, puis accepté la fusion avec les favoris `[25, 150, 300, 400]`. Toute cette campagne est restée sur des bases PostgreSQL 17 temporaires liées à loopback.

La PR #131 est prête pour revue sur `codex/lunidex-runtime-performance`. Pour valider la compatibilité avec le `master` courant (`438c7267`, PR #132), la branche a été actualisée après vérification que son unique fichier E2E chevauchant contient les mêmes changements; GitHub confirme `mergeable: true`. Le head aligné `dc3e56ed` a terminé avec quatre checks verts (CI, E2E déterministe, migration PostgreSQL éphémère et pré-vérification du schéma). La première tentative mocked-auth a échoué sur deux scénarios après des refus `ECONNREFUSED` vers les appels TCGdex côté serveur; le retry du job a réussi. Le diagnostic montre que les routes Playwright navigateur ne contrôlent pas ces appels serveur, sans régression de code identifiée. Un échec lint du commit intermédiaire `16d07b3` venait de la transmission tronquée du fichier E2E; le fichier complet de 1 555 lignes a été restauré et son hash vérifié. Cette dernière révision ne change que ce rapport; les checks se relancent sur elle avant fusion. Recommandation : **GO pour revue et fusion après checks verts sur cette révision documentaire; déploiement et migration en production uniquement après validation explicite de l'utilisateur**. Aucune intervention de production n'a été effectuée.
