# Mesures locales des optimisations runtime

La baseline est le commit `f1c5f42c`. Les mesures utilisent Node 22, Chromium et deux builds Next.js de production isolés. Les profils navigateur utilisent des contextes neufs, un service worker désactivé et des caches serveur préchauffés. Les résultats varient selon le réseau, le matériel et la charge concurrente.

Aucun gain global de 10× n'a été mesuré. Les résultats montrent des gains ciblés sur certaines réponses et certains parcours, mais aucun gain CPU navigateur n'a été démontré. Les chiffres ci-dessous ne doivent pas être extrapolés à l'ensemble de l'application.

## Résultats ciblés

- Accueil français, document HTML compressé gzip à partir de la réponse locale : la première mesure préliminaire était de 84 523 à 36 077 octets. La comparaison intégrée finale donne 84 523 à 36 648 octets; cette dernière valeur est celle retenue dans le tableau ci-dessous.
- Catalogue TCG, fixture Chromium de 141 cartes et latences simulées de 35 ms par liste et 60 ms par détail : première carte médiane de 906 à 416 ms sur cinq passages. Les appels avant affichage passent de six pages et 24 détails à une extension et huit détails lancés. Les images externes sont bloquées.
- Deux interactions TCG réelles sur un serveur local, recherche et changement de vue : deux réponses RSC totalisant 164 921 octets décodés à zéro, dans chacun des trois passages.
- PostgreSQL 17 éphémère, 30 écritures d'un état synthétique avec 5 000 cartes inchangées : médiane 15,04 à 5,16 ms et p95 16,02 à 7,92 ms. Les résultats incluent les triggers de projection. Le profil garde les horodatages et vérifie les changements de champs, la réparation de snapshots, les insertions et suppressions.

La migration `0015` vérifie les définitions et triggers installés avant toute modification. Son application à une base existante nécessite une répétition sur un schéma représentatif, une sauvegarde et une procédure de retour arrière validées. Aucun déploiement ne l'applique automatiquement.

## Bottleneck identifié → changement appliqué

- **Recherche du Pokédex — normalisation répétée à chaque frappe.** Chaque filtre recalculait les formes sans accents du nom et des noms localisés pour chaque Pokémon. Les noms sont désormais normalisés à la demande puis gardés dans un `WeakMap` lié aux objets de données; l'ID exact et le texte d'ID partiel sont calculés une seule fois par requête. Le debounce visuel passe de 300 à 80 ms lorsque le résumé complet est déjà en cache; le debounce froid reste à 300 ms et la télémétrie conserve son délai de 300 ms. La synchronisation des filtres dans l'URL utilise l'historique natif pour éviter une transition RSC pour un changement d'état client.
- **Catalogue TCG — lectures sérielles et détails chargés avant le besoin.** Le tri par ID/numéro d'une extension entière parcourait les pages `/cards`, puis demandait les détails de toutes les cartes avant le premier affichage. Pour une extension canonique dont le résumé localisé annonce un total exact, avec IDs uniques et correspondants à l'extension, le catalogue trie ce résumé et applique la pagination localement; tout cas incomplet reprend l'ancien chemin paginé. Les détails d'affichage sont chargés à proximité du viewport avec une concurrence plafonnée à huit, et leur clé de cache distingue les réponses résumé des réponses complètes. Enfin, les filtres locaux et le changement de vue écrivent dans l'historique natif lorsque la langue effective des données ne change pas, évitant les transferts RSC mesurés. Les navigations qui changent réellement de langue gardent la navigation Next.
- **Démarrage des pages localisées — dictionnaire client trop large.** Les pages statiques d'accueil et du Pokédex sérialisaient un ensemble de traductions plus large que celui utilisé dans leur shell et leurs interactions. Le layout de ces routes envoie maintenant une liste explicite de chemins de traduction, en conservant les dictionnaires complets côté serveur. Les diminutions HTML gzip et LCP observées figurent dans la comparaison intégrée.
- **PostgreSQL — projections utilisateur recalculées sur des données inchangées.** Les triggers recomposaient les projections même lorsque l'état source des 5 000 cartes n'avait pas changé. La migration `0015` valide les définitions et triggers présents, puis permet d'ignorer ces recalculs inutiles tout en laissant les mises à jour réelles, réparations, insertions et suppressions couvertes par le profil. Le gain mesuré vient d'un cluster PostgreSQL 17 temporaire local, pas d'une base de production.

Le fixture de collection personnelle (100 cartes, authentification simulée) a donné des médianes plus lentes après changement dans cette comparaison non appariée sous charge locale variable : affichage prêt à 384→480 ms à froid et 239→376 ms à chaud; tâches longues observées à 213→320 ms et 120→191 ms. Ces mesures sont bruitées et ne permettent pas d'attribuer l'écart à un changement précis. Aucun gain de performance de la collection n'est revendiqué.

## Reproduction

- `node scripts/performance-tcg-catalog-browser.mjs http://127.0.0.1:3165` avec un serveur local de production.
- `node scripts/performance-personal-collection.mjs http://127.0.0.1:3000` avec un build local compilé avec `NEXT_PUBLIC_BETTER_AUTH_ENABLED=true`. La session et les données de collection sont fictives.
- `node scripts/performance-user-state-trigger-profile.mjs --verify-auth` avec PostgreSQL 17 installé. Le script crée puis détruit uniquement son cluster temporaire local.
- `node scripts/performance-audit.mjs --base http://127.0.0.1:3165 --output /tmp/lunidex-audit --runs 3 --profiles desktop,mobile --routes /fr,/fr/pokedex,/fr/tcg,/fr/tcg/collection,/fr/tcg/cards/sv03.5-199`.
- `node scripts/performance-journeys.mjs --base http://127.0.0.1:3165 --output /tmp/lunidex-journeys --runs 3 --profiles desktop,mobile`.

Les benchmarks synthétiques isolent un parcours ou une opération et ne prédisent pas un gain global. Les appels directs TCGdex ont confirmé deux listes d'extensions complètes, mais ne constituent pas une étude des quotas ni une mesure de trafic réel. La vérification Auth complète et les simulations de concurrence multi-appareils exigent encore une campagne représentative avant mise en production.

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

Le CPU navigateur cumulé mobile à 15 secondes sur l'accueil est passé de 1 485 à 1 707 ms, et le tas JavaScript observé de 11 à 10 Mio. Sur le Pokédex, ces valeurs sont passées de 2 121 à 2 187 ms et de 17 à 12 Mio. Ces observations ponctuelles incluent le chargement de ressources ; elles ne démontrent pas un gain CPU. L'INP est cumulatif par document, et non une mesure isolée de l'arrivée des résultats réseau.

La suite Vitest a obtenu 1 391 réussites et deux tests ignorés. Sur la matrice Playwright publique, 58 tests passent et le test de contraste accueil/scellés échoue aussi sur la baseline. La suite PWA et collection authentifiée simulée compte 41 réussites et un échec d'historique de prix également reproduit sur la baseline. Sur le build local de production final, les huit locales ont été vérifiées en ligne pour l'accueil et `/pokedex` (16 routes), sans erreur JavaScript. Après activation du service worker, seul l'accueil français a été vérifié hors ligne; il a répondu HTTP 200.

Après mise à jour de l'attente obsolète sur l'historique de prix et activation clavier directe du bouton `moveLater`, la suite complète `npm run test:e2e:tcg-custom` passe : 29 réussites, 0 échec, 0 ignoré. L'échec clavier précédent était intermittent et propre au build optimisé : deux passages baseline ont réussi et deux passages optimisés ont échoué; avec `moveLater.press('Enter')`, le test passe trois fois sur le build optimisé et une fois sur la baseline. L'échec de contraste de la suite publique (58 réussites, 1 échec) et l'assertion d'historique de prix de la suite mock-auth (41 réussites, 1 échec) sont des problèmes de baseline. Le commit `33e3…` avait échoué uniquement sur des assertions obsolètes. Les quatre vérifications du head final `63b5d268` sont réussies : `ci`, E2E déterministes, migration PostgreSQL éphémère et pré-vérification du schéma.

Aucune migration n'a été appliquée en production et aucun déploiement n'a été effectué.
