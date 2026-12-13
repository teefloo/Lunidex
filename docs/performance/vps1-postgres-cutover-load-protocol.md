# Protocole de capacité PostgreSQL + Lunidex sur VPS-1

État : préparé, non exécuté sur le VPS. Ce protocole ne constitue ni un déploiement ni une autorisation de charge sur l’hôte.

## Objectif et limites des preuves disponibles

Évaluer ensemble Next.js, Better Auth et PostgreSQL 17 sur le VPS OVH existant, sans achat ni serveur supplémentaire, avant toute bascule. Le protocole doit utiliser une base de répétition et des comptes synthétiques. Ne pas envoyer de trafic de test aux domaines ou comptes de production.

Les limites matérielles de référence sont 2 vCPU, 4 Gio de RAM et 40 Go SSD. L’application a récemment été mesurée avec une limite de 1 vCPU / 2,5 Gio et `NODE_OPTIONS=--max-old-space-size=1408`; vérifier ces valeurs sur l’hôte avant l’essai. Certaines anciennes lignes de `docs/deployment/ovh-vps.md` décrivent d’autres limites; relever la configuration réelle, ne pas les modifier pour le test.

La répétition locale PostgreSQL 17.12 sur Mac a combiné 10 clients `pgbench` en lecture et une requête de session Better Auth par seconde pendant 60 secondes : 60/60 réponses HTTP réussies, p95 17,21 ms et aucune transaction PostgreSQL échouée. Le Mac n’a pas les ressources, le stockage, le réseau ou le profil de production du VPS. Cette mesure ne permet donc pas de conclure sur la capacité de VPS-1.

Le NAS n’est pas disponible. Une restauration NAS ne fait pas partie de cette procédure; le clone d’essai doit provenir d’une sauvegarde vérifiée indépendante, ou de données synthétiques si cette sauvegarde n’est pas encore accessible.

## Conditions préalables

L’exécution sur le VPS attend une autorisation explicite et une fenêtre calme. Avant de commencer :

1. Utiliser une image Lunidex identifiée par SHA et une base dédiée `lunidex_rehearsal_<run-id>`. Une restauration ou un déploiement sur VPS nécessite une validation distincte. Garder la production et son `DATABASE_URL` hors des commandes de charge.
2. N’utiliser que des comptes synthétiques et un jeu de données anonymisé dont les volumes/index ressemblent à la copie historique. Ne pas envoyer d’e-mails réels, lancer OAuth vers Google, ni appeler les API Pokémon externes pendant la charge.
3. Vérifier la sauvegarde, l’espace libre, le rollback, les ports, les services existants et l’absence de jobs cron simultanés. Ne pas modifier le déploiement actif, Caddy, les limites système ou les réglages de PostgreSQL pendant une passe.
4. Capturer cinq minutes de référence sans charge, puis mesurer chaque scénario sur au moins deux passes identiques. Garder les rapports numériques hors Git; supprimer les identifiants, cookies, adresses et paramètres de connexion des captures.
5. Si un outil déjà installé est absent, arrêter la préparation correspondante. Ne pas installer de dépendance, activer d’extension PostgreSQL ni créer d’unité système pour ce test.

## Profil de ressources à éprouver

Le test doit conserver l’application sous sa limite existante de 1 vCPU / 2,5 Gio et son heap de 1 408 Mio. Ne pas augmenter ces plafonds à la suite d’un échec.

Pour la première passe, réserver à PostgreSQL au plus 768 Mio et 0,75 CPU, avec `max_connections=25`, `shared_buffers=256MB`, `work_mem=4MB`, `maintenance_work_mem=128MB`, `statement_timeout=15s` et `idle_in_transaction_session_timeout=30s`. Ce sont des limites candidates de test, pas une configuration validée ni une instruction de production. Vérifier la mémoire réelle et les réglages avant démarrage; si le budget ne laisse pas une marge hôte d’au moins 512 Mio, ne pas lancer la charge.

Garder le pool Lunidex à 10 connexions pour la passe de référence. En trafic applicatif combiné, plafonner `pgbench` à 5 connexions directes et réserver 3 connexions pour l’administration et les tâches de contrôle. Cela conserve 7 connexions libres sur un maximum de 25. Le palier PostgreSQL isolé peut monter à 8 clients. Ne pas augmenter `max_connections` pour masquer une saturation.

Le VPS a seulement 4 Gio pour l’application, PostgreSQL, Caddy et l’OS. Les limites de cgroup ne remplacent pas la mesure de `MemAvailable`, de la pression mémoire et des événements OOM à l’échelle de l’hôte.

## Scénarios

Exécuter les paliers dans cet ordre. Chaque palier commence après stabilisation des services; attendre le retour aux valeurs de base entre deux paliers.

| Palier | Charge | Durée | But |
| --- | --- | ---: | --- |
| 0 — repos | Aucun générateur; relever application, PostgreSQL, Caddy et OS | 5 min | Établir RSS, mémoire disponible, CPU, connexions, disque et bruit de fond |
| 1 — PostgreSQL | 1, puis 5, puis 8 clients `pgbench` sur le schéma synthétique; lectures et transactions représentatives séparées | 3 min par niveau, puis 10 min à 8 | Repérer saturation, verrous, connexions et latence DB sans trafic web |
| 2 — application | Smoke des routes avec `scripts/performance-validation.mjs`, puis route SSR loopback avec `scripts/deployment/isolated-tcg-rsc-load.mjs` à 4 workers | 5 min | Mesurer l’application seule sans confondre ce résultat avec PostgreSQL |
| 3 — combiné de référence | 10 sessions de test au plus, rythme plafonné à 1 action/s par utilisateur; jusqu’à 5 clients PostgreSQL directs | 10 min | Reproduire le profil de référence Mac et vérifier les interactions réelles |
| 4 — montée en charge | 5 puis 10 utilisateurs concurrents; au plus 5 clients PostgreSQL directs; mélange lecture/écriture ci-dessous | 10 min par niveau | Trouver le point de saturation sans dépasser les limites |
| 5 — tenue | Charge cible déterminée depuis le trafic observé, plafonnée aux limites précédentes | 30 min | Détecter la dérive mémoire, l’accumulation de connexions, WAL ou files d’attente |
| 6 — récupération | Arrêt du générateur; observer le retour au niveau de base | 10 min | Vérifier les pools, les transactions et la mémoire après charge |

Le mélange applicatif doit inclure, avec des utilisateurs synthétiques distincts :

- lectures de session Better Auth, profil et `user_state`;
- lectures d’amis/snapshots et de collections TCG;
- mutations `user_state` ou collection via les API Lunidex existantes, en conservant leurs validations et protections;
- pages publiques pour mesurer le coût SSR/cache pendant l’activité de PostgreSQL.

Commencer avec 80 % de lectures et 20 % de mutations. Les requêtes directes PostgreSQL doivent cibler les tables de fixtures réellement utilisées par l’application; ne pas mesurer seulement les tables fictives créées par `pgbench -i` comme substitut au comportement Lunidex. Respecter les rate limits; consigner leurs réponses 429 séparément des erreurs serveur.

Ne pas inclure réinitialisation de mot de passe, inscription e-mail ou OAuth dans le générateur de charge : ces parcours dépendent de fournisseurs externes et doivent rester dans les tests fonctionnels isolés.

## Mesures à recueillir

Échantillonner à une seconde pour CPU et mémoire, à cinq secondes pour PostgreSQL et les compteurs réseau/disque, et conserver les résultats par scénario :

| Couche | Mesures |
| --- | --- |
| Hôte | `MemAvailable`, swap et activité d’échange, CPU, charge, PSI CPU/mémoire/I/O, espace libre et I/O du SSD, événements OOM du noyau |
| Conteneurs/cgroups | mémoire courante et pic, `memory.events`, RSS Node, heap/external/ArrayBuffers, CPU throttling, redémarrages et sorties non nulles; le sampler et les diagnostics OVH existants donnent des mesures applicatives anonymisées |
| PostgreSQL | connexions actives/inactives et maximum, attente/verrous, transactions, rollbacks, deadlocks, temps de réponse p50/p95/p99, débit, lectures temporaires et évolution du WAL |
| HTTP | requêtes/s, statuts, p50/p95/p99 par famille de routes, timeouts, connexions refusées, 5xx et erreurs applicatives; isoler les 429 attendues des erreurs |
| Intégrité | comptages par table, clés étrangères, unicité, IDs et relations attendus; mêmes contrôles avant et après chaque scénario |

Réutiliser les outils déjà présents, notamment `scripts/deployment/audit_ovh_container_diagnostics.py`, les snapshots OVH anonymisés et le sampler mémoire de `docs/performance/local-next-memory-smoke-2026-12-13.md`. La configuration PostgreSQL candidate commentée, non applicable, est dans `docs/performance/postgresql-vps1-candidate.conf`; elle correspond aux limites CPU/RAM décrites plus haut. Les métriques facultatives `pg_stat_statements` ne sont consultables que si elles sont déjà activées; ne pas activer d’extension pendant la passe.

Un harnais local reproductible est fourni par `scripts/deployment/local-postgres-app-load.mjs`. Il combine des GET `/api/auth/get-session` authentifiés par un cookie Better Auth synthétique et `pgbench` en lecture seule sur `app.users`, `public.profiles` et `neon_auth.session`. Le script vérifie d’abord que l’email du compte connecté se termine par `@lunidex.invalid`, puis que ce compte possède une session active dans la base visée par `pgbench`. Il n’écrit aucune donnée, n’appelle aucun fournisseur externe, borne la durée à 10–300 secondes, les requêtes HTTP concurrentes à 10 et les clients `pgbench` à 5. Le débit `pgbench` est plafonné à deux transactions/seconde par client.

Le harnais n’accepte que des URL PostgreSQL TCP loopback et des bases nommées `lunidex_rehearsal_load_*` ou `lunidex_rehearsal_run_*`; les noms de référence/récupération sont refusés. L’application doit déjà écouter sur HTTP loopback et être configurée avec la même URL de base que le test. Le script ne démarre ni n’arrête le service Next.js, car ce processus est possédé par l’opérateur; il arrête son enfant `pgbench` même en cas d’erreur/interruption et supprime le SQL temporaire. Le cookie doit être placé seul dans un fichier absolu mode `0600`, hors dépôt. Le script ne journalise ni ce cookie, ni l’URL, ni les réponses d’authentification, ni les erreurs brutes de `pgbench`.

Préparer un fichier d’environnement privé hors Git avec `LUNIDEX_LOCAL_LOAD_CONFIRM=true`, `LUNIDEX_LOAD_DATABASE_URL`, `LUNIDEX_LOAD_APP_URL=http://127.0.0.1:3000` et `LUNIDEX_LOAD_COOKIE_FILE`. `LUNIDEX_LOAD_DATABASE_URL` doit pointer sur la même base de répétition que le serveur local. Ne pas activer la trace shell et ne pas afficher ce fichier. Après avoir restauré une copie sous un nom de répétition dédié, démarré localement Next.js contre cette copie et créé une session synthétique vérifiée, exécuter :

```bash
set +x
. /chemin/prive/lunidex-load.env
node scripts/deployment/local-postgres-app-load.mjs \
  --duration-seconds 60 \
  --http-concurrency 2 \
  --pgbench-concurrency 5
```

Le rapport JSON ne contient que le nom de la base de répétition, les compteurs HTTP et PostgreSQL et les latences agrégées. Avant toute répétition VPS, exécuter et relire ce protocole séparément après autorisation; le script lui-même refuse toute URL ou base qui ne passe pas ses gardes locales. Un cookie/compte synthétique et une base dédiée avec nom autorisé sont des prérequis matériels. Aucun de ces éléments n’était fourni pour cette vérification unitaire; aucune charge réelle n’a donc été lancée ici.

## Seuils de décision

Une passe ne peut contribuer à un GO que si toutes les conditions sont réunies :

- aucun OOM, redémarrage, erreur de corruption, échec de connexion PostgreSQL, deadlock inattendu ni transaction `pgbench` échouée;
- moins de 0,1 % de réponses 5xx/timeouts; les 429 du limiteur sont rapportées à part et ne doivent pas masquer des erreurs;
- latence p95 au plus 500 ms pour les lectures API interactives et 1 s pour les mutations testées, sans hausse supérieure à 2× par rapport au palier précédent; publier aussi p99;
- `MemAvailable` hôte reste au-dessus de 512 Mio, aucun swap-in sous charge, aucune hausse des compteurs `oom`/`oom_kill`; application et PostgreSQL restent chacun sous 85 % de leur limite mémoire, sans dérive à la fin du palier de tenue;
- CPU hôte ne reste pas au-dessus de 85 % pendant plus de cinq minutes, throttling cgroup inférieur à 10 %, et aucun PSI mémoire/I/O soutenu;
- le pool applicatif reste plafonné à 10, au plus 15 connexions non administratives simultanées en charge combinée, zéro timeout de pool et au moins 7 connexions disponibles sur `max_connections=25`;
- au moins 20 % du SSD restent libres après le scénario, sans croissance WAL non contrôlée; les données/invariants sont identiques avant/après hors mutations prévues par les fixtures.

Définir les objectifs p95/p99 finaux à partir des besoins Lunidex et du trafic de référence, avant la passe. Si les limites absolues ci-dessus et les objectifs produit divergent, retenir le seuil le plus strict. Une passe au-dessous du trafic de pointe réel n’est pas un GO de capacité. Tester le harnais local avant la passe autorisée avec `node --test scripts/deployment/local-postgres-app-load.test.mjs`; ces tests unitaires couvrent les gardes et ne contactent ni l’application ni PostgreSQL.

## Arrêt immédiat

Arrêter uniquement le générateur de charge et recueillir l’état, sans redémarrer PostgreSQL ni l’application, si `MemAvailable` passe sous 512 Mio, si le swap commence à augmenter, si un compteur OOM change, si l’espace libre descend sous 20 %, si les erreurs 5xx dépassent 1 % sur une minute, si les connexions approchent 25, ou si les temps de réponse doublent deux échantillons de suite. Les contrôles d’intégrité et le retour à l’état initial précèdent tout nouvel essai.

## Rapport et décision

Pour chaque passe, consigner le SHA de l’application, les réglages réellement lus, le nombre de clients/utilisateurs, la durée, la distribution HTTP/DB, les percentiles, les pics mémoire/CPU, l’espace libre avant/après, les erreurs, les changements d’intégrité et les motifs d’arrêt. Ne jamais inclure secrets, cookies, e-mails, contenu utilisateur ou URL de connexion.

**NO-GO** si une passe échoue, si elle n’est pas reproductible, si le volume n’est pas représentatif, si la marge mémoire/disque est insuffisante ou si l’intégrité n’est pas démontrée. Une mesure locale Mac seule reste une préparation; la capacité VPS-1 demeure non validée tant que ces paliers ne sont pas exécutés sur une base de répétition isolée sous ses ressources réelles.
