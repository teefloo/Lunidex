# Rapport de livraison de la PR #131

État final vérifié le 17 décembre 2026, après le déploiement terminé à 13:50:51 UTC.

## Fusion et contrôles

La [PR #131](https://github.com/teefloo/Lunidex/pull/131) a été fusionnée dans `master` par le commit `583a370909ecdc188af8114eeaf6c557e55998b`. La tête finale de la branche PR était `f45c841e94dd7f3c7343ef34666f3f397543a81a`. Ses quatre checks étaient verts : CI, E2E déterministe (public et authentification simulée), migrations PostgreSQL éphémères et préflight du schéma PostgreSQL. Après fusion, CI et le préflight de réconciliation PostgreSQL ont également réussi.

## Sauvegarde et migration PostgreSQL 0015

La première tentative d’application de 0015 s’est arrêtée dans sa garde transactionnelle et a été annulée automatiquement. La production avait la fonction profil avec l’empreinte historique exacte de 0001 (`645f253a696927caf5f24b5fb650d41f`) et la fonction ami avec celle de 0004 (`2ed35a52e91e6f0b0cdbcbeac4f07bb7`). Le correctif de la PR n’autorise désormais que cette paire exacte; le script de reprise couvre ce cas. Les checks PostgreSQL éphémères et le préflight CI sont verts, sans établir que CI a exercé cette paire historique. La répétition locale isolée du script n’a pas terminé : `initdb` a échoué sur `shmget` avec PostgreSQL Homebrew/macOS. La migration a ensuite été appliquée.

Avant l’application, une sauvegarde fraîche a été créée : `lunidex-pg17-20261217T132234Z.dump.enc`, 2 794 783 octets, SHA-256 `20f12822a660732465067f34731edd0dd7106d572afc9c689a6d3205b757287d`. Le checksum a été vérifié; le dump a été déchiffré puis restauré avec succès dans une base isolée (40 tables, 72 lignes `user_state`, 136 profils). La base isolée et les fichiers temporaires ont été supprimés après validation.

Après migration, les empreintes des fonctions profil et ami étaient respectivement `d33d732f091da87417b58dfeb55e2ad5` et `90d95f5775a1d1035ebbe1cb49dba9fe`. `SECURITY DEFINER` et `search_path` sont préservés et les trois triggers attendus sont actifs. Les comptages 72/136/72/72 sont restés inchangés; l’empreinte de projection avant et après est identique (`cba4d51be3fbf90763cc9c057678c400`).

## Déploiement et santé de production

Le workflow existant `Deploy OVH production` a réussi. Le déploiement Coolify `ejrufxqaufg1mhchvoupow3f`, sur le commit `583a370909ecdc188af8114eeaf6c557e55998b`, s’est terminé à 13:50:51 UTC. Le conteneur est `healthy`, avec zéro redémarrage et sans OOM; digest d’image `b993ae02a3dd97671c54c311d83d2c01bd5c9d022ef97640dac45eab244c3457`.

Après livraison, les sondes TLS ont obtenu 200 sur la santé, l’accueil, le Pokédex, le TCG, la collection TCG, le manifeste PWA, le service worker et la session. `/api/profile` et `/api/user-state` renvoient le 401 attendu en accès anonyme. En session authentifiée, la collection s’est affichée; l’indicateur « Changes waiting to sync » a ensuite disparu sans mutation explicitement déclenchée. Le service worker répond 200. Cela confirme le parcours observé, sans prétendre qu’une mutation de synchronisation a été exercée.

Aucun redémarrage, OOM ni 5xx n’a été observé sur les routes smoke testées. Un avertissement Better Auth préexistant signale le recours au fallback lorsque l’IP cliente n’est pas résolue. Les messages `route-cache` provenaient de la sonde `/favicon.ico` (404 attendu : le dépôt fournit `public/icon.svg`) et du cache non inscriptible du conteneur en lecture seule; aucune route critique n’a été touchée. Ces observations n’ont pas bloqué la livraison.

Sentry est consigné au niveau agrégé uniquement : un événement a été reçu depuis le déploiement. Sur la fenêtre de 24 h, les compteurs sont 240 reçus, 241 rejetés et 0 blacklisté, contre 249/249/0 avant le déploiement. Les détails et traces d’incident n’ont pas été consultés; ces compteurs ne permettent pas de conclure que l’événement est une erreur.

## Mesures HTTP en production

Mesure identique à la référence : `fetch` avec `cache: no-store`, cinq requêtes séquentielles par route; deux passes après déploiement. Valeurs en secondes :

| Route | Référence | Après, passe 1 | Après, passe 2 |
|---|---:|---:|---:|
| Santé | 0,049 | 0,088 | 0,043 |
| Accueil | 0,043 | 0,100 | 0,061 |
| Pokédex | 0,104 | 0,047 | 0,043 |
| TCG | 0,109 | 0,159 | 0,146 |
| Collection TCG | 0,120 | 0,168 | 0,233 |
| Session | 0,035 | 0,061 | 0,037 |
| Profil (401 anonyme) | 0,032 | 0,036 | 0,035 |
| User-state (401 anonyme) | 0,033 | 0,038 | 0,064 |
| Manifeste | 0,059 | 0,034 | 0,028 |
| Service worker | 0,030 | 0,030 | 0,029 |

Les écarts entre passes montrent la variabilité réseau et de service. Ces échantillons de production ne prouvent pas un gain de 10×; ils ne constituent pas un benchmark contrôlé de charge ni une mesure authentifiée des endpoints profil et user-state.

## Clôture

Aucun rollback n’a été déclenché, aucune régression critique n’ayant été observée. La PR est fusionnée, la migration 0015 est appliquée, la sauvegarde a été restaurée et vérifiée isolément, et la production est saine selon les contrôles ci-dessus.
