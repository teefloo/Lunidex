# Sauvegarde et restauration PostgreSQL de Lunidex

## Architecture live de sauvegarde et reprise

En production sur l'**OVH VPS-1** (`2 vCPU`, `4 GiB` RAM, `2 GiB` swap), **PostgreSQL 17** tourne dans le conteneur `lunidex-postgres` sur le réseau privé `lunidex_backend`, déployé aux côtés de l'application Coolify (`https://coolify.teeflo.me`, [`compose.coolify.yaml`](../../compose.coolify.yaml)) :

- **Sauvegardes chiffrées hors VPS** : **Octo** exécute les sauvegardes PostgreSQL 17 chiffrées et les réplique hors hôte vers `gdrive:LunidexBackups/`.
- **Reprise applicative indépendante (sans Coolify)** : `/opt/lunidex-production/compose.production.yaml` et `scripts/deployment/rollback-production.sh` restent disponibles sur le VPS pour restaurer la baseline PostgreSQL 17 ou la dernière image saine en dehors de Coolify.

## Contexte historique de préparation (migration vers PG17)

Ce guide documente également la préparation initiale de la sauvegarde PostgreSQL chiffrée hors VPS, la répétition de restauration PostgreSQL 17 et les contrôles exécutés avant la bascule vers Better Auth autonome.

## État observé avant la migration

Les mesures en lecture seule du 12 décembre 2026 ont relevé sur la source Neon PostgreSQL 17 une rétention PITR de six heures, sans planification de snapshots, et un snapshot manuel temporaire. La sauvegarde automatique OVH porte sur le disque du VPS, avec rotation d’un jour; elle ne couvre pas la base gérée séparément. Ces mécanismes ne fournissent pas encore une copie logique PostgreSQL chiffrée hors hôte avec rétention vérifiée.

Le NAS existant est une destination candidate, mais son protocole, son chiffrement de transport, ses droits d’accès, sa disponibilité et la restauration depuis ce NAS ne sont pas qualifiés. Il ne faut pas l’utiliser comme cible automatique avant ces contrôles.

## Provenance de l’export Neon de référence

Le journal Codex confirme qu’un `pg_dump` initial en lecture seule de Neon a commencé le **12 décembre 2026 à 22:16:08.612 UTC** et s’est terminé à **22:16:18.846 UTC**. La base source mesurait alors **38 461 440 octets**. L’instantané SQL (`snapshot_timestamp`) n’a pas été enregistré : ces horodatages bornent l’exécution du dump, mais ne donnent pas son instant de cohérence exact. Les empreintes des **37 tables** recalculées depuis la référence locale correspondent toutes à celles de cet export.

La suspension Neon connue est survenue le 13 décembre à 12:10:32 UTC, soit **13 h 54 min 13 s après la fin** du dump (13 h 54 min 23 s après son lancement). Le `snapshot_timestamp` exact n’est toujours pas enregistré. Le 13 décembre, l’utilisateur a confirmé qu’aucune écriture n’avait été effectuée dans Neon après l’export du 12 décembre et a accepté cet export comme référence de migration. Cette confirmation utilisateur n’est pas une mesure indépendante des journaux de Neon; elle lève toutefois l’exigence d’attendre Neon ou le 1er janvier, et aucun nouvel export n’est requis pour poursuivre la préparation du cutover. Si Neon redevient accessible, un export comparatif peut servir de vérification supplémentaire, mais il n’est pas un prérequis à la préparation.

Cette acceptation ne change pas les autres portes de bascule : un rôle runtime partagé a été éprouvé sur une copie locale isolée, mais tous les Route Handlers et crons ne sont pas validés sous ce rôle; OAuth Google et l’envoi Resend réels n’ont pas été testés; la charge combinée sur VPS-1 reste à exécuter; le NAS et une sauvegarde restaurable hors hôte ne sont pas qualifiés. Le build local candidat a réussi aujourd’hui; seule l’image/CI de déploiement n’est pas produite.

## Périmètre de l’archive et état d’authentification

`backup-postgres.sh` exporte `app`, `public`, `analytics` et le schéma `neon_auth`. Il garde les tables nécessaires à Better Auth et au plugin `organization` (`user`, `account`, `session`, `verification`, `organization`, `member`, `invitation`) et exclut seulement les tables Neon spécifiques `jwks` et `project_config`. L’archive chiffrée conserve donc les sessions et jetons d’origine pour l’audit de la copie. Le script ne modifie jamais la source.

L’inventaire confirmé sur la restauration historique contient 197 comptes Auth, 197 comptes `credential`, 186 hashes scrypt et 11 comptes sans hash; aucune ligne OAuth n’est présente. Les 165 correspondances entre `neon_auth.user.id` et `app.users.id` sont exactes. Les 32 autres identités n’ont aucune ligne `app.users`, aucun hash manquant, aucune appartenance à l’organisation et aucune référence applicative directe trouvée; elles restent conservées sans association inventée. Les 11 comptes sans hash appartiennent aux 165 comptes applicatifs déjà rapprochés.

Les 186 hashes ont la forme exacte `32 caractères hexadécimaux : 128 caractères hexadécimaux`. Better Auth 1.7.30 sur Node utilise scrypt avec un sel aléatoire de 16 octets, une clé dérivée de 64 octets, `N=16384`, `r=16`, `p=1`, et normalise le mot de passe en NFKC. Le format stocké par défaut est `salt_hex:derived_key_hex`, ce qui correspond à la forme observée. **Aucun mot de passe historique en clair n’était disponible; les hashes réels n’ont donc pas été testés par authentification.** La compatibilité est fortement étayée par le format et les paramètres, mais un login réel d’utilisateur reste à confirmer lors de la répétition autorisée.

Les 11 comptes sans hash peuvent utiliser le parcours standard de réinitialisation Better Auth; le test isolé vérifie qu’un reset crée un compte `credential` et permet ensuite la connexion. Il faut configurer et vérifier l’envoi e-mail autonome avant le cutover. Le client OAuth partagé par Neon n’est pas transférable et l’archive ne contient aucun lien Google; configurer un client OAuth Lunidex autonome et tester le callback réel quand ses identifiants seront disponibles.

Les sessions Neon et jetons de vérification/reset ne sont pas réutilisables comme sessions Better Auth. Les 408 sessions et 10 vérifications historiques ont été vidées de la copie de travail uniquement; les archives chiffrées et la restauration historique de référence restent préservées. À la bascule, les utilisateurs devront se reconnecter. Toute suppression s’applique uniquement à une copie isolée, jamais sur Neon ou en production.

Le hook Better Auth `session.create.before` vérifie l’identité Auth et appelle `ensureAppUser()` avant l’insertion d’une nouvelle session. Il crée de façon idempotente `app.users` et le profil minimal manquant pour les identités Auth valides; les profils existants ne sont pas écrasés et aucune collection, permission ou relation n’est inventée. Une identité en état `pending`/`deleted`, un ID non UUID ou une erreur de base bloque la création de session. L’écriture du profil et l’insertion Better Auth ne forment pas une transaction distribuée : si le profil est créé mais que l’insertion de session échoue ensuite, un profil minimal peut rester sans session. Cette écriture additive est idempotente et sera réutilisée lors d’une connexion ultérieure.

Le hook a été exercé sous le vrai rôle PostgreSQL de répétition : il lit `neon_auth."user"`, crée/lit `app.users` et crée/lit `public.profiles` pour les comptes synthétiques. Cette vérification couvre le parcours Better Auth décrit plus bas, mais ne prouve pas l’ensemble des Route Handlers applicatifs.

## Modèle de rôles PostgreSQL — répétition isolée

Le code utilise aujourd’hui un seul `pg.Pool` global construit depuis `DATABASE_URL`. Better Auth, les Route Handlers et les routes cron HTTP partagent donc le même rôle PostgreSQL. Un rôle distinct pour Better Auth ou les crons ne peut pas être appliqué uniquement par SQL : il faut d’abord introduire plusieurs pools/identifiants, définir leurs frontières de code et vérifier que chaque route utilise le bon pool. Les tâches systemd actuelles appellent l’API HTTP; elles n’ont pas leur propre connexion SQL. Le rôle de sauvegarde et le propriétaire/migrateur doivent rester séparés du runtime.

Le fichier `postgres-auth-runtime-grants.sql` contient maintenant une allowlist explicite issue de l’inventaire du clone : `USAGE` sur les schémas `app`, `public`, `analytics` et `neon_auth`; lectures et opérations d’écriture table par table pour l’application, Better Auth et les crons HTTP; `USAGE` sur les deux séquences réellement utilisées; `EXECUTE` sur les fonctions TCG et analytics appelées directement. Il révoque l’accès PUBLIC aux tables de données répertoriées, aux fonctions applicatives concernées, aux vues de statistiques disponibles et aux `SECURITY DEFINER` dont les triggers restent appelables par leur propriétaire. Il ne contient aucun secret, n’accorde ni `ALL TABLES`/`ALL SEQUENCES`, ni propriété, rôle superuser, `CREATE` ou `TEMP` au runtime. Il attend un rôle précréé `lunidex_ovh_runtime`; les accès de sauvegarde et d’exploitation doivent rester distincts.

Le script a été appliqué à la nouvelle copie isolée `lunidex_rehearsal_runtime_artifact_c301f6`, clonée depuis la base de travail. La connexion réelle par TCP/SCRAM en `lunidex_ovh_runtime` a confirmé `LOGIN`, `NOSUPERUSER`, sans memberships, propriété d’objet, `CREATE` dans `public` ni droit `TEMP`. La matrice a passé **138/138 vérifications positives** et **11/11 tentatives négatives** : création/altération/suppression de tables, création de rôle/base, changement de rôle ou de propriétaire, tables temporaires, statistiques PostgreSQL et tables Neon `jwks`/`project_config` sont refusés. Les tests SQL représentatifs ont également réussi : écriture `user_state` et triggers, incrément de métrique et suppression de rétention, fonctions TCG, séquences, ainsi que les suppressions de fermeture de compte et le tombstone dans une transaction annulée. Les changements de données de test ont été rollbackés; le compte LOGIN a ensuite été désactivé et son mot de passe supprimé. La copie de test conserve les ACL pour revue.

Le test Better Auth PostgreSQL a réussi **1/1** sous ce vrai rôle non-superutilisateur. Il couvre une inscription historique synthétique non vérifiée, une connexion historique autorisée, la création idempotente du profil manquant, une nouvelle inscription soumise à vérification, le lien et la vérification d’adresse, le cookie/session, la demande de reset pour un compte sans hash, la définition d’un nouveau mot de passe puis la reconnexion. Resend y est simulé. Cette répétition ne valide pas tous les Route Handlers ni les crons HTTP sous le rôle runtime, ne teste pas le callback OAuth Google ni un envoi Resend réel, et ne constitue pas un test de charge VPS. En conséquence, ne pas appliquer ces grants en production et garder le verdict de bascule **NO-GO** jusqu’à la validation de ces parcours et de la charge sur VPS-1.

## Vérification des adresses e-mail au cutover

Better Auth envoie un lien de vérification à chaque nouvelle inscription par e-mail et ne crée pas de session au moment de l’inscription. Les comptes Google exigent une adresse validée par Google. Pour préserver les comptes historiques sans inventer leur statut de vérification, le contrôle d’inscription compare `neon_auth.user.createdAt` à `BETTER_AUTH_EMAIL_VERIFICATION_CUTOFF` : une adresse non vérifiée créée avant le seuil peut encore se connecter; une adresse non vérifiée créée au seuil ou après est refusée jusqu’à vérification. La valeur doit être un instant UTC ISO 8601 terminé par `Z`.

Fixer ce seuil seulement après la restauration et l’import des comptes historiques, juste avant d’ouvrir les nouvelles inscriptions sur Better Auth. Conserver la valeur serveur avec les autres paramètres de cutover, sans la publier au navigateur. Si elle est absente, invalide ou si `createdAt` manque, l’authentification d’un compte non vérifié échoue en mode fermé avec une réponse 503; aucun compte historique n’est marqué vérifié automatiquement. Ne pas activer l’auth standalone avant d’avoir défini et testé le seuil sur la copie restaurée.

## Chiffrement et rétention

Les archives utilisent AES-256-GCM avec PBKDF2-HMAC-SHA256 (600 000 itérations), sel et nonce aléatoires, ainsi qu’une vérification d’authenticité avant toute sortie en clair. Le format authentifié évite l’absence de MAC d’AES-CBC. Le manifeste ne contient que les versions, tailles, empreintes et comptages estimés; il ne contient ni valeurs de lignes, ni PII, ni secret.

La phrase secrète ou le fichier clé (mode `0600`) doit être conservé séparément du NAS et du VPS. Perdre cette clé rend toutes les archives inutilisables. Proposition de rétention : sauvegarde quotidienne 30 jours et copie mensuelle 90 jours, à confirmer après mesure de volume et de coût du stockage existant.

## Créer une archive chiffrée

Exécuter depuis un poste contrôlé disposant de `pg_dump`, `pg_restore`, `psql` et Node.js. L’URL est fournie uniquement dans l’environnement de cette commande et ne doit jamais être journalisée. Pour une sauvegarde de migration, utiliser une identité source en lecture seule.

```bash
export DATABASE_URL="$SOURCE_READ_ONLY_URL"
export BACKUP_ENCRYPTION_KEY_FILE="/chemin/protege/backup.key"

bash scripts/deployment/backup-postgres.sh \
  --output-dir /var/backups/lunidex-pg \
  --retention-days 30
```

Une sauvegarde produit une archive `.dump.enc`, un manifeste et une empreinte, tous en mode `0600`. Le script déchiffre ensuite une copie temporaire, compare le SHA-256 du dump clair et valide le catalogue `pg_restore --list` avant de déclarer la sauvegarde réussie.

### Garde de montage NAS

Quand une destination NAS sera validée, passer impérativement `--require-mount` avec le point de montage exact. Le script refuse de créer les archives si le point de montage n’est pas monté ou si le dossier de sortie résout vers le disque local du VPS. Cette garde évite le repli silencieux sur le système de fichiers VPS après une déconnexion NAS.

Exemple futur, à ne pas exécuter tant que le NAS n’est pas qualifié :

```bash
bash scripts/deployment/backup-postgres.sh \
  --output-dir /mnt/lunidex-backup/postgres \
  --retention-days 30 \
  --require-mount /mnt/lunidex-backup
```

Avant usage, vérifier depuis le VPS le chiffrement du transport NAS, le montage persistant, les permissions non accessibles au conteneur web, le comportement en cas de perte réseau, l’espace libre, les règles de rétention et une restauration complète depuis la copie NAS. Le fichier secret de chiffrement doit être fourni séparément et n’est jamais stocké sur le NAS avec les archives.

## Procédure d’automatisation proposée — non installée

Après qualification du NAS, un service systemd `Type=oneshot` et un timer quotidien pourront lancer le script. Le service doit dépendre du point de montage, utiliser un compte de sauvegarde dédié, lire `DATABASE_URL` en lecture seule et une clé fournie par `LoadCredential=` ou un fichier root-only. Il doit activer `ProtectSystem=strict`, `ProtectHome=true`, `PrivateTmp=true`, `NoNewPrivileges=true` et limiter les écritures à `/mnt/lunidex-backup`. Le `ExecStart` doit inclure `--require-mount /mnt/lunidex-backup` même si l’unité comporte déjà `RequiresMountsFor=` et `ConditionPathIsMountPoint=`.

Exemple de cadence à revoir après les mesures de capacité :

```ini
# lunidex-postgres-backup.timer — proposition seulement
[Unit]
Description=Sauvegarde chiffrée PostgreSQL Lunidex

[Timer]
OnCalendar=*-*-* 02:20:00 UTC
Persistent=true
RandomizedDelaySec=15m
Unit=lunidex-postgres-backup.service

[Install]
WantedBy=timers.target
```

Ne pas copier ou activer cette unité avant d’avoir testé la restauration NAS et les alertes d’échec. La préparation actuelle ne crée ni unité, ni utilisateur, ni montage NAS, ni secret distant.

## Répéter une restauration isolée

La restauration n’accepte que PostgreSQL sur boucle locale et un nom de base `lunidex_rehearsal_*`, même sans `--clean-target`. Ce garde-fou est validé avant la première requête. Ne jamais utiliser l’URL de production ou la source Neon comme cible.

```bash
export TARGET_DATABASE_URL="postgresql://...@127.0.0.1:5432/lunidex_rehearsal_20261213"
export BACKUP_ENCRYPTION_KEY_FILE="/chemin/protege/backup.key"

bash scripts/deployment/restore-postgres.sh \
  --backup-file /var/backups/lunidex-pg/lunidex-pg-<UTC>.dump.enc \
  --clean-target
```

`--clean-target` recrée les schémas `app`, `public`, `analytics` et `neon_auth` uniquement après validation de cette cible locale. Après restauration, le script vide les sessions et vérifications dans la copie isolée pour forcer une réauthentification compatible avec Better Auth. L’archive source reste intacte.

La répétition doit vérifier :

1. les empreintes avant et après déchiffrement authentifié;
2. l’intégrité du catalogue `pg_restore` et la restauration transactionnelle;
3. les comptes et hashes, IDs, tables d’organisation, membres et invitations;
4. les 165 correspondances exactes et la conservation des 32 identités Auth sans profil applicatif, puis leur création idempotente au premier login;
5. les contraintes, index, vues, fonctions, séquences, extensions et triggers;
6. les privilèges du rôle d’exécution, établis sur le schéma cible réconcilié et complétés par des essais de chaque Route Handler et cron sous ce rôle;
7. les parcours sign-up, sign-in, reset, OAuth avec identifiants autonomes, cookies, déconnexion et fonctionnalités Lunidex.

Le fichier `postgres-auth-runtime-grants.sql` est une allowlist explicite qui a été appliquée et éprouvée sur une copie de répétition locale isolée; il ne constitue pas une approbation d’application en production. Il ne crée ni rôle, schéma ou objet, n’accorde aucun `CREATE`, `TEMP` ou ownership au runtime, et exclut `jwks`/`project_config`. Voir la matrice mesurée et ses limites dans « Modèle de rôles PostgreSQL — répétition isolée » ci-dessus.

Avant la répétition, une revue DBA doit établir les ACL de l’application depuis le schéma réconcilié et les requêtes de la version qui sera répétée. L’inventaire actuel du code montre des lectures dans `app.users` et dans les relations `public.api_idempotency`, `api_keys`, `api_quota_buckets`, `api_usage_daily`, `battle_rooms`, `friend_collection_snapshots`, `friend_deck_snapshots`, `friend_directory`, `friendships`, `profiles`, `public_profiles`, `quiz_attempts`, `quiz_scores`, `tcg_collection_shares`, `tcg_price_alerts`, `tcg_price_history`, `tcg_price_history_qualified`, `tcg_price_history_refresh_targets`, `tcg_sealed_aliases`, `tcg_sealed_allocations`, `tcg_sealed_audit`, `tcg_sealed_portfolio_daily`, `tcg_sealed_price_snapshots`, `tcg_sealed_products`, `tcg_sealed_settings`, `tcg_sealed_sync_runs`, `tcg_sealed_transactions`, `tcg_sealed_user_revisions`, `user_push_subscriptions` et `user_state`. Les écritures sont explicites dans les routes, les traitements cron et les hooks de suppression de compte; elles incluent des `INSERT ... ON CONFLICT DO UPDATE`, des `RETURNING` et des suppressions de rétention. `analytics.daily_metrics` est supprimée par le cron, tandis que `analytics.increment_daily_metric(text,text,text)` est appelée par l’API produit.

Cette liste de code n’est pas une autorisation à appliquer les grants en production. Les migrations correctives 0011–0013 issues du chantier PR #108 ont été appliquées deux fois à `lunidex_migration_work_20261213` uniquement; les comptages des 37 tables historiques sont restés identiques, et les trois tables rétablies sont vides. La migration 0011 a rempli la nouvelle projection des 70 snapshots sans changer leurs identifiants de cartes. L’allowlist table par table, les fonctions et les séquences ont été vérifiées sur un clone distinct; les Route Handlers et crons complets restent à exercer sous le rôle runtime avant toute bascule.

Le test Better Auth PostgreSQL (1/1) sur la copie isolée a couvert inscription et connexion historiques synthétiques, vérification e-mail, création du profil applicatif absent, cookie/session et reset d’un compte sans hash suivi d’une reconnexion; les comptes de test ont été nettoyés. Resend était simulé. Google OAuth n’a pas été testé : aucun compte OAuth historique n’existe et aucun callback avec identifiants réels n’a été exercé.

## Validation différentielle

Le diagnostic de schéma historique accepte `MIGRATION_SOURCE_DATABASE_URL` en lecture seule, mais aucun workflow actuel ne consomme ce secret ni ne se connecte à Neon. Le workflow `postgres-reconciliation-preflight.yml` utilise uniquement un PostgreSQL 17 éphémère, des fixtures synthétiques et les migrations 0011–0013. La variable source n’est pas requise par l’application, les crons, le déploiement OVH ou cette CI. Un export comparatif Neon reste facultatif si la source redevient accessible; il n’est pas une condition pour poursuivre la répétition ni la préparation du cutover, puisque l’export du 12 décembre a été accepté comme référence par décision utilisateur le 13 décembre. Pour la répétition locale, utiliser les archives vérifiées et la base de travail isolée; garder les 32 identités Auth-only sans rapprochement inventé, distinctes des 165 relations historiques établies, jusqu’à leur première connexion réussie.

## Dimensionnement PostgreSQL (INF-DB-06)

Le pilote standard est `pg.Pool` dans `src/lib/database/postgres.ts`. `DATABASE_URL` est la seule variable de connexion runtime; il n’existe plus de repli Neon. `DATABASE_POOL_MAX` est borné à `[1, 30]`, avec défaut `10`, `idleTimeoutMillis = 30_000`, `connectionTimeoutMillis = 5_000` et gestion d’erreur sans fuite de secrets.

Les mesures locales précédentes avec PostgreSQL 17 ont confirmé la sérialisation des requêtes dans une transaction, un rollback propre, les conflits `SERIALIZABLE`, les timeouts de connexion et la reprise après terminaison backend. La répétition complète sur la sauvegarde restaurée reste requise.

| Paramètre | Valeur de départ | Mesure à valider sur VPS-1 |
| --- | --- | --- |
| `DATABASE_POOL_MAX` | `10` (test de sensibilité à 8 et 12) | Connexions simultanées, latence p95, timeouts et mémoire cumulée Node/PostgreSQL |
| `max_connections` | `25` comme candidate de charge, sans dépasser le pool, l’admin et les tâches de sauvegarde | Garder 7 connexions disponibles au palier combiné; mesurer la mémoire des backends |
| `statement_timeout` | 15–30 s pour l’app | Tester les routes lentes et garder un délai plus long uniquement pour des opérations planifiées |
| `idle_in_transaction_session_timeout` | 30 s | Confirmer l’absence de transactions orphelines |

Profil candidat à éprouver, sans application : application ≤1 CPU/2,5 Gio, PostgreSQL ≤0,75 CPU/768 Mio, Caddy ≤0,25 CPU/256 Mio; cela laisse environ 512 Mio sur un hôte 2 vCPU/4 Gio pour l’OS et les services. PostgreSQL commence avec `shared_buffers=256MB`, `work_mem=4MB`, `maintenance_work_mem=128MB`, `statement_timeout=15s` et `idle_in_transaction_session_timeout=30s`. La limite 2,5 Gio de l’application et les limites actuellement observées dans les documents OVH ne sont pas concordantes; lire les valeurs effectives avec `docker inspect` et les cgroups avant de dimensionner. Si la marge hôte mesurée passe sous 512 Mio, ne pas lancer le test combiné. Ces valeurs ne sont ni appliquées ni validées sur le VPS.

Aucune limite de ressource du VPS ni valeur de production n’est changée par ce guide. Les tests de charge représentatifs doivent précéder toute bascule. Le runbook de déploiement/rollback opérationnel est dans `docs/deployment/ovh-production.md`; il ne doit être exécuté qu’après approbation séparée et ne réalise aucune migration de schéma.
