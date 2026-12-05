# Diagnostic des contrats Neon en lecture seule

Le diagnostic se lance depuis `.github/workflows/diagnose-neon-schema-read-only.yml`. Le job de production est disponible uniquement par `workflow_dispatch`, sur `master`, après confirmation explicite. Il utilise le secret `NEON_DATABASE_URL` de l’environnement fixe `ovh-production` et ne démarre qu’après réussite du préflight.

Le préflight s’exécute aussi sur les pull requests. Il utilise un service PostgreSQL éphémère, sans secret de production, crée une fixture synthétique et exécute les requêtes de diagnostic contre cette base locale. Le mode `--preflight` n’accepte que `GITHUB_ACTIONS=true` et l’URL fixe du service CI (`postgres` / `diagnostics-only` sur `127.0.0.1:5432`, base `postgres`). Il refuse un PostgreSQL local ambigu avant toute écriture.

## Étapes

1. Parse l’URL localement et refuse les paramètres startup `options`; avant toute connexion, stdout reçoit uniquement l’état booléen de validité, la présence de `options` et les classifications pooler/direct.
2. Classe l’endpoint en pooler ou direct à partir du nom d’hôte, sans l’afficher.
3. Vérifie d’abord le TLS côté client avec `sslmode=verify-full`, qui conserve la validation du certificat et du nom d’hôte. Après une connexion réussie, lit séparément `pg_stat_ssl.ssl` comme observation du TLS côté backend.
4. Vérifie explicitement `transaction_read_only`.
5. Exécute une requête minimale.
6. Vérifie les contrats des migrations 0003, 0007 et 0009 dans trois requêtes indépendantes : `CONTRACT_0003_SELECT`, `CONTRACT_0007_SELECT` et `CONTRACT_0009_SELECT`.
7. Inspecte les registres de migration connus. Pour un registre de forme compatible, le rapport ne contient qu’un compte agrégé; aucune ligne ni valeur de migration n’est imprimée.

Chaque requête de diagnostic a sa propre transaction `BEGIN READ ONLY`, applique localement `statement_timeout`, `lock_timeout` et `idle_in_transaction_session_timeout`, vérifie `transaction_read_only`, puis termine par `ROLLBACK`. Aucun `PGOPTIONS` ni autre paramètre startup n’est utilisé.

Une erreur pendant un contrat est consignée pour cette étape avec sa phase, sa catégorie et, si PostgreSQL en fournit un, son SQLSTATE. Les étapes 0007 et 0009 s’exécutent quand même après un échec de 0003. Le résumé conserve les contrôles déjà réussis et indique la phase, la catégorie et le SQLSTATE de l’échec. Les erreurs DNS, refus et timeout pendant l’établissement de connexion, ainsi que les réponses startup/auth de cette phase, utilisent `client_connection`; quand le serveur a répondu via startup/auth, l’état `verify-full` réussi est conservé. La phase `client_tls_verification` est réservée aux erreurs de certificat/handshake. Les erreurs SQLSTATE après réponse serveur restent attribuées à leur étape de requête, notamment `backend_tls_observation` pour l’observation TLS backend. Une valeur `pg_stat_ssl.ssl = false` reste un résultat d’observation backend : elle ne transforme pas une connexion client dont le certificat a été vérifié en échec TLS client.

Les erreurs libpq/psql brutes ne sont jamais affichées : psql utilise le mode de verbosité SQLSTATE et le script ne conserve que le code structuré. Si libpq ne fournit aucun SQLSTATE, le classifieur reconnaît uniquement des motifs stricts allowlistés pour paramètres startup refusés, échec d’authentification, DNS, refus/réseau, certificat ou handshake TLS et timeout; il ne conserve que la catégorie, jamais le texte. Les erreurs de permissions et SQL sont classées par SQLSTATE lorsqu’il est disponible; sans code ni motif allowlisté, elles ne sont pas déduites du texte brut. Les résumés n’incluent ni URL, hôte, base, utilisateur, mot de passe, nom de paramètre, ni ligne de données applicative. Aucun artefact n’est téléversé.

## Limites de l’historique

Le rapport affiche seulement les formes de registres reconnues et leurs comptes agrégés. Il ne prouve pas les IDs/versions ni l’ordre réellement appliqués au schéma Neon, et ne vérifie pas l’idempotence. Les champs `name`/`hash` des registres ne constituent pas une correspondance allowlistée et vérifiable avec les fichiers Neon du dépôt; les IDs Drizzle sont des clés du registre, pas des versions applicatives sûres à présenter comme preuves. Le diagnostic ne les émet donc pas.

Pour lancer uniquement les tests locaux du parseur, des classifieurs et des garde-fous SQL :

```bash
python3 -m unittest discover -s scripts/neon -p 'test_diagnose_schema_contracts.py'
```
