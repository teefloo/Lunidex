# Mesures locales des optimisations runtime

La baseline est le commit `f1c5f42c`. Les mesures utilisent Node 22, Chromium et deux builds Next.js de production isolés. Les profils navigateur utilisent des contextes neufs, un service worker désactivé et des caches serveur préchauffés. Les résultats varient selon le réseau, le matériel et la charge concurrente.

## Résultats ciblés

- Accueil français, document HTML compressé gzip à partir de la réponse locale : 84 523 à 36 077 octets sur le premier build de validation. Les autres paramètres et interactions restent à valider par le navigateur.
- Catalogue TCG, fixture Chromium de 141 cartes et latences simulées de 35 ms par liste et 60 ms par détail : première carte médiane de 906 à 416 ms sur cinq passages. Les appels avant affichage passent de six pages et 24 détails à une extension et huit détails lancés. Les images externes sont bloquées.
- Deux interactions TCG réelles sur un serveur local, recherche et changement de vue : deux réponses RSC totalisant 164 921 octets décodés à zéro, dans chacun des trois passages.
- PostgreSQL 17 éphémère, 30 écritures d'un état synthétique avec 5 000 cartes inchangées : médiane 15,04 à 5,16 ms et p95 16,02 à 7,92 ms. Les résultats incluent les triggers de projection. Le profil garde les horodatages et vérifie les changements de champs, la réparation de snapshots, les insertions et suppressions.

La migration `0015` vérifie les définitions et triggers installés avant toute modification. Son application à une base existante nécessite une répétition sur un schéma représentatif, une sauvegarde et une procédure de retour arrière validées. Aucun déploiement ne l'applique automatiquement.

## Reproduction

- `node scripts/performance-tcg-catalog-browser.mjs http://127.0.0.1:3165` avec un serveur local de production.
- `node scripts/performance-personal-collection.mjs http://127.0.0.1:3000` avec un build local compilé avec `NEXT_PUBLIC_BETTER_AUTH_ENABLED=true`. La session et les données de collection sont fictives.
- `node scripts/performance-user-state-trigger-profile.mjs --verify-auth` avec PostgreSQL 17 installé. Le script crée puis détruit uniquement son cluster temporaire local.
- `node scripts/performance-audit.mjs --base http://127.0.0.1:3165 --output /tmp/lunidex-audit --runs 3 --profiles desktop,mobile --routes /fr,/fr/pokedex,/fr/tcg,/fr/tcg/collection,/fr/tcg/cards/sv03.5-199`.
- `node scripts/performance-journeys.mjs --base http://127.0.0.1:3165 --output /tmp/lunidex-journeys --runs 3 --profiles desktop,mobile`.

Les benchmarks synthétiques isolent un parcours ou une opération et ne prédisent pas un gain global. Les appels directs TCGdex ont confirmé deux listes d'extensions complètes, mais ne constituent pas une étude des quotas ni une mesure de trafic réel. La vérification Auth complète et les simulations de concurrence multi-appareils exigent encore une campagne représentative avant mise en production.
