# Déploiement de production Lunidex sur OVH

## Architecture live (Coolify + PostgreSQL 17)

La production Lunidex fonctionne sur un **OVH VPS-1** (`2 vCPU`, `4 GiB` RAM, `2 GiB` swap) orchestré par **Coolify** (`https://coolify.teeflo.me`, type `Custom (None)`) via [`compose.coolify.yaml`](../../compose.coolify.yaml) :

- **Pipeline CI/CD** : GitHub Actions (`.github/workflows/deploy-ovh-production.yml`) construit une image immuable `linux/amd64` épinglée par digest (`ghcr.io/teefloo/lunidex@sha256:…`), la publie sur GHCR et déclenche le déploiement Coolify lorsque `COOLIFY_DEPLOY_ENABLED=true`.
- **Services actifs** :
  - `lunidex-production-app` (Next.js 16, `mem_limit: 2560m`, `cpus: 1.0`, `NODE_OPTIONS=--max-old-space-size=1408`) sur `lunidex_backend` et `lunidex_egress`.
  - **PostgreSQL 17** (`lunidex-postgres` sur le réseau privé `lunidex_backend`), utilisé directement par **Better Auth** autonome et les Route Handlers via `DATABASE_URL`.
  - **Resend** pour les e-mails transactionnels (vérification de compte, réinitialisation de mot de passe, formulaire de contact).
  - **Caddy** (`lunidex-caddy`) en proxy inverse TLS avec journalisation anonymisée (`/data/lunidex-access.json`) et exposition du serveur **MCP Lunidex** (`mcp.lunidex.app` → `lunidex-mcp:3001`).
- **Sauvegardes hors VPS** : sauvegardes PostgreSQL 17 chiffrées gérées par **Octo** vers `gdrive:LunidexBackups/`.
- **Reprise indépendante (sans Coolify)** : `/opt/lunidex-production/compose.production.yaml` et `scripts/deployment/rollback-production.sh` restent opérationnels sur le VPS pour restaurer l'image précédente ou la baseline PostgreSQL 17 sans passer par Coolify.

## État historique et journal de stabilisation (pré-bascule)

- Production reste sur `d0f5e1af2cf95dd43eb046069c0d37f0a2add93e`. L'audit T+48 le plus récent rapportait 0 redémarrage et 0 OOM, avec RSS Node stable sur les dernières 25 heures. Il a aussi compté `memory.events:max=1315` : cela signale une pression à la limite cgroup, même sans OOM. Les limites Docker ne sont pas augmentées.
- HTTPS public fonctionne dans l’image historique actuellement déployée. Elle utilise encore l’architecture précédente avec Neon Auth; le code Better Auth/PostgreSQL OVH préparé localement n’a pas été déployé. Aucun changement de production n’a été réalisé.
- Les tâches cron applicatives restent désactivées. Aucun déploiement, changement DNS, changement de configuration distante ou bascule de base n’est exécuté par cette préparation.
- **Verdict de bascule vers la cible OVH : NO-GO tant que la répétition PostgreSQL/Better Auth, les grants applicatifs, les tests Auth complets et le rollback ne sont pas validés.** L’image en production demeure en place. Une sonde Auth anonyme confirme seulement la disponibilité du endpoint, pas une connexion authentifiée.

## Images immuables vérifiées

L'image de rollback existe sur GHCR et n'est pas reconstruite par le workflow. Les métadonnées vérifiées sont :

- Révision : `d0f5e1af2cf95dd43eb046069c0d37f0a2add93e`.
- Référence exacte pour le VPS `linux/amd64` : `ghcr.io/teefloo/lunidex@sha256:9ca8f66d0b5f79a984358d12fe1c382319df7364388ec2d5df78fe3c5afc318a`.
- Digest de l'index multi-plateforme du tag SHA : `sha256:8f1645b3cd4f371fef8ac47cc0ee2682b0f94412a4229552069f3c8cf5ffc454`.
- Digest de configuration amd64 : `sha256:97224cef46f56dbc071ddb896d06a61a79785851087f82ac1711a9f520543a7a`.
- Contrat Compose confirmé : `linux/amd64`, utilisateur `nextjs`, dossier `/app`, commande `node server.js`; la configuration prépare le passage de la limite mémoire à 2560 Mio (sans déploiement tant que l'expérimentation live n'est pas exécutée et validée) avec le CPU limité à un cœur et `NODE_OPTIONS=--max-old-space-size=1408` inchangé.

La candidate de ce futur changement n'a pas encore été construite ou publiée : son digest sera généré au build, testé, puis consigné dans le résumé et les sorties GitHub Actions. Aucun digest candidate n'est inventé dans ce document. Compose, le déploiement et le rollback consomment des références `ghcr.io/teefloo/lunidex@sha256:…`, jamais un tag mutable.

## Préflight isolé et workflow

`.github/workflows/deploy-ovh-production.yml` conserve son déclenchement manuel, limité à `master`, au SHA complet sélectionné et à la confirmation `DEPLOY_OVH_PRODUCTION`. Il accepte aussi le résultat `workflow_run` du workflow `CI`, uniquement pour une exécution réussie issue d'un événement `push` sur `master`. Le chemin automatique est ignoré tant que la variable de dépôt `AUTO_DEPLOY_ENABLED` n'a pas exactement la valeur `true`; l'absence de cette variable équivaut à `false`. Cette PR ne crée ni ne modifie cette variable.

Le job construit la candidate sur le runner GitHub, publie un tag de traçabilité unique, lit le digest du manifeste Buildx, puis utilise uniquement la référence par digest. Il tire et valide d0f5 par son digest existant sans reconstruire d'image de rollback locale. Les deux images sont contrôlées sans réseau dans des conteneurs jetables. Le contrôle vérifie le label de révision, l'architecture, l'utilisateur, la commande, le rendu Compose et le endpoint local `/api/healthz`.

En mode `preflight`, les étapes autorisées s'arrêtent sur le runner GitHub : aucune clé SSH n'est configurée, aucune commande SSH/SCP n'est lancée, aucun fichier `app.env` n'est créé ou envoyé, aucun conteneur, Caddy, DNS ou service VPS n'est consulté ou modifié. `deploy-production.sh` et l'ancien script `preflight-production.sh` refusent aussi le mode preflight côté VPS.

En mode manuel `deploy`, les étapes distantes restent conditionnées au choix `deploy` et à la confirmation existante. Le chemin automatique construit une image neuve `linux/amd64` depuis `workflow_run.head_sha`, la publie sur GHCR, puis utilise uniquement son digest. Les deux chemins partagent le même job, les validations d'image, la garde de configuration Better Auth/PostgreSQL, les protections mémoire et le déploiement OVH. Le SHA source est comparé à `master` avant le build, avant chaque phase distante et juste avant le déploiement; un run devenu obsolète s'arrête sans remplacer la version courante. Les chemins manuel et automatique utilisent le même groupe de concurrence `lunidex-ovh-production`, avec annulation désactivée.

Le déploiement essaie de revenir à l'image immuable précédente uniquement si elle correspond au conteneur qui était sain avant le remplacement; sinon il prend d0f5 comme secours. Si le script de déploiement réussit mais qu'un contrôle de santé ultérieur échoue, le workflow appelle `rollback-production.sh --last-stable`, qui tente cette même image précédente puis d0f5. Le rollback manuel sans argument reste strictement épinglé à d0f5. L'image d0f5 n'est jamais supprimée. Après le healthcheck local, deux sondes anonymes HTTPS vérifient `/api/healthz` et `/en`; elles détectent les pannes de disponibilité de base, mais ne remplacent pas des tests métier authentifiés et ne garantissent pas la détection de toutes les régressions applicatives.

La préparation de l’environnement vérifie `DATABASE_URL`, `BETTER_AUTH_SECRET` et `BETTER_AUTH_URL` sans interroger ni modifier la source. Après déploiement, `/api/auth/get-session` est sondé séparément de Node/HTTPS; une panne Auth ne déclenche pas le rollback applicatif si le processus reste sain, mais maintient le verdict fonctionnel en NO-GO.

### Réglages GitHub requis avant activation

L'automatisation est désactivée par défaut. Après restauration de PostgreSQL sur OVH, validation de Better Auth autonome et approbation explicite du cutover, l'activation se fera séparément dans **Repository → Settings → Secrets and variables → Actions → Variables** : créer `AUTO_DEPLOY_ENABLED` avec la valeur exacte `true`. Pour suspendre les nouveaux runs, supprimer la variable ou remplacer sa valeur par `false`. Cela ne stoppe pas un déploiement déjà en cours; pour une suspension immédiate, désactiver la variable **et annuler explicitement le run actif** dans Actions. Ne pas utiliser un secret pour cette option.

Les runs manuels et automatiques partagent `lunidex-ovh-production`. GitHub n'en exécute qu'un à la fois; sans annulation du run actif, une seule exécution reste en attente et une exécution plus récente remplace l'attente plus ancienne. Les contrôles de SHA courante bloquent aussi un run devenu périmé.

Protéger `master` dans **Settings → Rules → Rulesets** (ou Branch protection rules) avec au minimum :

- exiger une Pull Request et au moins une approbation;
- exiger le contrôle CI complet (`ci`) avant fusion;
- exiger la résolution des conversations et, si disponible, invalider les approbations après nouveaux commits;
- interdire les force-push et la suppression de branche.

Restreindre l'environnement **Settings → Environments → `ovh-production`** aux déploiements depuis `master` et conserver les secrets/variables de production dans cet environnement. Les **Required reviewers** mettent en pause chaque run automatique jusqu'à approbation. Garder cette protection pendant la migration PostgreSQL/Better Auth et le premier déploiement stable; pour un fonctionnement réellement sans intervention humaine, un administrateur devra ensuite retirer ces reviewers requis. Les protections de branche, le contrôle de configuration PostgreSQL/Better Auth avant SSH, les garde-fous de SHA, l'option désactivée par défaut et le rollback restent en place. Cette PR ne modifie aucune variable, aucun reviewer et aucun secret.

## Procédure future

Après répétition complète sur PostgreSQL 17 isolé et approbation explicite de la bascule :

1. Relire le SHA exact de `master` et les contrôles CI verts.
2. Vérifier une archive PostgreSQL chiffrée restaurable hors VPS ainsi qu’un rollback testé. La procédure de déploiement ne doit pas exécuter de migration.
3. Dans Actions → `Deploy OVH production`, sélectionner ce SHA exact, saisir `DEPLOY_OVH_PRODUCTION`, et choisir `deploy`. N'utiliser `preflight` que pour la validation GitHub isolée; elle ne teste pas le VPS.
4. Relire dans le résumé Actions le SHA source, le digest candidate, la plateforme amd64 et le digest d0f5. Refuser le déploiement si la candidate ne passe pas l'image smoke test ou si Better Auth ou PostgreSQL échoue à ses sondes isolées.
5. Laisser le job remplacer l'app sur place sans lancer deux processus Node lourds en parallèle. Le remplacement peut créer une courte interruption. Ne pas démarrer la préproduction ou les cron applicatifs pendant cette fenêtre.
6. Vérifier séparément le conteneur/`/api/healthz`, les pages HTTPS essentielles, les codes HTTP/API, la sonde Better Auth, une connexion PostgreSQL et les ressources mémoire. Une panne Auth/DB est un incident fonctionnel distinct; elle ne doit pas être présentée comme un OOM ou une panne du processus.

Rollback autorisé uniquement en cas de régression applicative ou d'échec de santé :

```bash
bash /opt/lunidex-production/scripts/deployment/rollback-production.sh
```

Sans argument, le rollback manuel restaure uniquement `ghcr.io/teefloo/lunidex@sha256:9ca8f66d0b5f79a984358d12fe1c382319df7364388ec2d5df78fe3c5afc318a` (d0f5). Le workflow peut appeler `rollback-production.sh --last-stable` après l'échec d'un contrôle HTTPS post-déploiement : cette option interne tente le digest précédent consigné, puis d0f5 si le précédent ne démarre pas ou échoue au healthcheck. Les deux sont des références GHCR immuables. d0f5 est le dernier état OVH connu stable, mais le rollback n'est pas une correction d'un défaut introduit après d0f5. Les déclencheurs de rollback sont un conteneur unhealthy, un échec de `/api/healthz` ou des deux sondes publiques de base, ou un nouvel OOM/redémarrage. Une panne Better Auth/PostgreSQL seule ne provoque pas nécessairement un rollback de Node; elle conserve un NO-GO fonctionnel séparé et exige un rollback de données si la procédure le prescrit.

## Surveillance mémoire après le prochain déploiement

Il n'existe plus de schedule temporaire pour ces audits. Déclencher manuellement le workflow `Audit OVH VPS resources` en lecture seule aux échéances suivantes, avec le SHA et le digest déployés dans le rapport :

| Échéance | Contrôles |
| --- | --- |
| T+15 min | Premier démarrage, `RestartCount`, OOM, `memory.events`, `memory.current/max/peak`, RSS Node, heap V8 numérique si diagnostic borné activé, CPU, RAM hôte, disque, endpoint local et HTTPS. |
| T+1 h | Comparaison au relevé T+15 min; vérifier la stabilisation après le démarrage et les erreurs V8/5xx. |
| T+6 h | Tendance de RSS, `anon`, `file`, `inactive_file`, `slab`, `memory.current - inactive_file`, événements cgroup et RAM hôte. Le reste cgroup ne représente pas le heap. |
| T+24 h | Confirmer la pente sur une journée, l'absence d'OOM/redémarrages et la disponibilité HTTPS; consigner la disponibilité Better Auth/PostgreSQL séparément. |
| T+48 h | Verdict mémoire final et comparaison au d0f5/T+15 min, sans assimiler une croissance RSS ou le cache fichiers à une fuite JavaScript. |

**Rollback immédiat / NO-GO mémoire** si `RestartCount`, `oom` ou `oom_kill` augmente, si Docker devient unhealthy, si le endpoint local cesse de répondre, ou si la mémoire cgroup reste au-dessus de 90 % de `memory.max` et continue de monter. Une hausse de `memory.events:max` seule indique une pression et appelle une vérification rapprochée; elle ne démontre pas à elle seule un OOM V8. En cas de pression, comparer les pages anonymes et le cache récupérable, préserver les compteurs et journaux, puis diagnostiquer avant tout changement de limites. Ne pas forcer le GC, prendre un heap snapshot ou redémarrer pour un diagnostic sans autorisation.

À chaque point, rapporter séparément : santé conteneur/Node, disponibilité HTTPS, disponibilité Better Auth/PostgreSQL, redémarrages et `OOMKilled`, RAM cgroup/hôte, RSS, heap V8 lorsqu'il est mesuré, CPU, stockage et erreurs HTTP 5xx. Une requête Auth anonyme HTTP 200 prouve uniquement la joignabilité du proxy; elle ne valide pas une connexion authentifiée.

## Audit et préparation OVH — 2026-12-12

### Préflight, accès SSH et identité conteneur vérifiés

- `AUTO_DEPLOY_ENABLED=false` sur le dépôt.
- Protection de `master` active : `enforce_admins=true`, contrôle `ci` requis, Pull Request requise avant fusion, force-push et suppression de branche interdits.
- Sauvegardes automatiques OVH (API OVHcloud) : service `vps-5aa00f9a.vps.ovh.net-autobackup` actif (`state=enabled`, `schedule=15:33:00` UTC, `rotation=1`), point de restauration disponible `2026-12-11T15:39:34+00:00` (`attachedBackup=[]`, aucun snapshot OVH disponible `404`).
- Renouvellement OVH (`serviceInfos`) : `status=ok`, `creation=2026-11-17`, `expiration=2026-12-17`, `renewalType=automaticV2016`, `renew.automatic=true`, `renew.period=1` mois, `renew.manualPayment=false`, `renew.deleteAtExpiration=false` (moyen de paiement à vérifier dans l'espace client OVH avant le 17/12/2026).
- Procédure de rollback existante conservée : `rollback-production.sh` vérifié identique entre dépôt local et VPS (`sha256: 36338ff60c82ca79c741c7a8d6c69c7f6f4970213b9f4d`, image épinglée `d0f5` `ghcr.io/teefloo/lunidex@sha256:9ca8f66d0b5f79a984358d12fe1c382319df7364388ec2d5df78fe3c5afc318a` et mode `--last-stable`).
- Version déployée en production : `848070882d67f57d7ab20e18faa97e808b17fa61` (démarrée le `2026-12-04T22:03:49.347672976Z`, soit 18 commits de retard sur `master` `b6249497`).
- Accès SSH rétabli via `~/.ssh/lunidex_ovh_ed25519` (`lunidex-deploy@51.255.40.19`, `uid=999`, groupe `docker`, `SUDO_NOPASSWD=false`, `/opt/lunidex/Caddyfile` appartenant directement à `lunidex-deploy:lunidex-deploy`).
- Identité du conteneur `lunidex-production-app` vérifiée en production :
  - ID : `c758d88de2a3c93ee3281914cd80643f827f6197bfdf2d4937a38e2a822334e6`
  - Image : `ghcr.io/teefloo/lunidex@sha256:aebeaf9ab749c2bdd2a7509b547e18aea824f60fe858d1023cee7f3810726224`
  - Cgroup inode : `532659`
  - `StartedAt` : `2026-12-04T22:03:49.347672976Z`
  - `NODE_OPTIONS=--max-old-space-size=1408`

### Validation locale Caddy (`caddy:2.11.9-alpine`)

Validation exécutée localement sous Docker Desktop avec `caddy:2.11.9-alpine` :

- `caddy validate` sur `deploy/production/Caddyfile.production` : `Valid configuration`.
- `caddy adapt` : confirme `mode: "0600"`, `roll_size_mb: 10`, `roll_keep: 3`, `roll_keep_days: 7` (`168h`).
- Test live en conteneur : confirme l'absence de `request`, IP, URI, `Cookie`, `Authorization`, `?token=...` et `/u/test-user` dans `/data/lunidex-access.json` (droits `0600`), et vérifie la rotation effective à `10MiB` plafonnée à `3` archives `.gz` après `220 000` requêtes en `7,45 s`.
- Contraintes conteneur (`read_only: true` + `tmpfs: /tmp` + montage bind d'un fichier unique `./Caddyfile:/etc/caddy/Caddyfile:ro`) vérifiées sous `caddy:2.11.9-alpine` : `docker cp` vers `/tmp` échoue sur rootfs en lecture seule (passer par `docker exec -i ... sh -c 'cat > /tmp/... && caddy validate ...'`). En production, le montage bind `/etc/caddy/Caddyfile` s'est avéré pointer vers un inode délié (`Links: 0`), imposant le rechargement depuis `/data/Caddyfile.production.active` (voir ci-dessous).

### Mesures T0 de référence

#### Audit initial de préparation (`2026-12-12T13:13:13Z`, run `48978399649`)

- Comparé au run `48568857654` du 10/12 : `running / healthy`, `RestartCount=0`, `OOMKilled=false`, `v8_heap_oom=false`, `node_fatal=false`, `Node RSS=1 437 256 KiB` (vs `1 497 040 KiB`), `cgroup anon=1 422 426 112 B` (vs `1 485 377 536 B`), `cgroup file / inactive_file=685 744 128 / 587 603 968 B`, `cgroup current / peak / max=2 247 434 240 / 2 282 012 672 / 2 281 701 376 B`, `memory.events:max=72 839` (vs `48 259`), `host_mem_available_bytes=1 720 762 368 B`, `host_swap_total_bytes=0 B`, `root_fs_free_bytes=11 020 644 352 B`.

#### Nouveau T0 capturé juste avant modification (`2026-12-12T15:55Z`, run `48994341973`)

- Run GitHub Actions `Audit OVH VPS resources` `48994341973` (`comparison_phase=t0`) : jobs `inspect` et `report` réussis, `audit-gate` en échec attendu sur `NO-GO` à cause de `memory.events:max=73629`.
- Mesures T0 relevées (`48994341973` et relevé direct juste avant `docker update`) :
  - État conteneur : `RestartCount=0`, `OOMKilled=false`
  - `memory.current = 2 245 165 056 B` (`2 247 438 336 B` juste avant update)
  - `memory.max = 2 281 701 376 B` (`2176 MiB`)
  - `memory.peak = 2 282 012 672 B`
  - `anon = 1 400 803 328 B`
  - `file = 702 324 736 B`
  - `inactive_file = 350 511 104 B`
  - `memory.events:max = 73 629` (`oom = 0`, `oom_kill = 0`)
  - `Node RSS = 1 414 608 KiB` (`1 416 436 KiB` en direct)
  - `host_mem_available_bytes = 1 762 684 928 B` (`1 801 691 136 B` au préflight)
  - `memory.swap.max = 2 281 701 376 B` (`MemorySwap = 4 563 402 752 B`)
- **Remarque importante pour les comparaisons T+24 et T+48** : `ovh_audit_snapshots.py` impose `conclusion == "success"` sur `baseline_t0_run_id`. Comme `48994341973` a conclu en `failure` à cause de `audit-gate` (`NO-GO` au T0), les points T+24 et T+48 doivent aussi comparer directement contre l'artefact `48994341973` et les relevés T0 ci-dessus sans assouplir `ovh_audit_snapshots.py`.

### Augmentation à chaud de la limite mémoire (`2176m -> 2560m`) appliquée

Persistance préparée dans le dépôt à `2560m` (sans déploiement automatique ni modification de `NODE_OPTIONS=--max-old-space-size=1408`) et appliquée en production sans redémarrage ni recréation :

```bash
docker update --memory 2560m --memory-swap 2560m lunidex-production-app
```

- **Vérification immédiate post-`docker update`** :
  - `Status=running`, `Health=healthy`, `StartedAt=2026-12-04T22:03:49.347672976Z` inchangé, `RestartCount=0`, `OOMKilled=false`
  - `Memory=2 684 354 560 B`, `MemorySwap=2 684 354 560 B`
  - `memory.max=2 684 354 560 B`, `memory.swap.max=0`
  - `NODE_OPTIONS=--max-old-space-size=1408` inchangé
  - `healthz_status=200`
- **État post-changement relevé (`audit_ovh_container_diagnostics.py`)** :
  - `memory.events:max = 73 629` (delta `0` depuis l'update), `oom = 0`, `oom_kill = 0`
  - `memory.current = 2 271 846 400 B`
  - `memory.peak = 2 291 945 472 B` (a absorbé +9,9 Mio au-delà de l'ancien plafond sans déclencher d'événement `max`)
  - `anon = 1 434 660 864 B`
  - `file = 694 734 848 B` (`inactive_file = 333 983 744 B`, `active_file = 360 751 104 B`)
  - `kernel = 142 450 688 B`, `slab = 118 207 800 B`
  - `Node RSS = 1 448 632 KiB`
  - `host_mem_available_bytes = 1 750 679 552 B`
  - PSI mémoire cgroup : `0.00/0.00/0.00`

#### Garde de rollback conditionnel vérifiée (ne jamais abaisser aveuglément à `2176m`)

Avant toute réduction éventuelle de `memory.max` vers `2176m` (`2 281 701 376 B`), lire `memory.current`, `anon`, `inactive_file`, `kernel` et `slab_unreclaimable` dans `/sys/fs/cgroup/` : **refuser** le `docker update --memory 2176m` si `memory.current - inactive_file >= 2 050 000 000` ou si `anon + kernel + slab_unreclaimable >= 2 050 000 000` (~90 % de `2 176 MiB`), car abaisser `memory.max` en dessous ou près de la mémoire active risque un `OOM kill` immédiat.

- Vérification relevée post-changement : `active = 1 918 316 544 B`, `non_reclaimable = 1 568 055 576 B` (< `2 050 000 000 B`), `ROLLBACK_GUARD_STATUS=SAFE_UNDER_2050000000_THRESHOLD` à cet instant, avec refus automatique si l'un des deux seuils atteint `2 050 000 000 B`.
- `rollback-production.sh` vérifié identique entre dépôt local et VPS (`sha256: 36338ff60c82ca79c741c7a8d6c69c7f6f4970213b9f4d`).

```bash
# Garde conditionnelle avant toute réduction vers 2176m (2 281 701 376 B)
docker exec lunidex-production-app sh -eu -c '
  cur=$(cat /sys/fs/cgroup/memory.current)
  anon=$(awk "\$1 == \"anon\" {print \$2}" /sys/fs/cgroup/memory.stat)
  inactive=$(awk "\$1 == \"inactive_file\" {print \$2}" /sys/fs/cgroup/memory.stat)
  kernel=$(awk "\$1 == \"kernel\" {print \$2}" /sys/fs/cgroup/memory.stat)
  slab_unreclaimable=$(awk "\$1 == \"slab_unreclaimable\" {print \$2}" /sys/fs/cgroup/memory.stat)
  active=$((cur - inactive))
  non_reclaimable=$((anon + kernel + slab_unreclaimable))
  echo "memory.current=$cur anon=$anon inactive_file=$inactive kernel=$kernel slab_unreclaimable=$slab_unreclaimable active=$active non_reclaimable=$non_reclaimable"
  if [ "$active" -ge 2050000000 ] || [ "$non_reclaimable" -ge 2050000000 ]; then
    echo "REFUSE: memoire active ou non recuperable >= 2 050 000 000 B (~90% de 2176 MiB); conserver 2560m pour diagnostic (rollback-production.sh uniquement sur validation explicite)." >&2
    exit 1
  fi
' && docker update --memory 2176m --memory-swap 2176m lunidex-production-app
```

### Activation des logs Caddy anonymisés appliquée sans redémarrage

#### Constats live et opérations exécutées

1. **Inode délié sur `/etc/caddy/Caddyfile`** : dans `lunidex-caddy`, `/etc/caddy/Caddyfile` pointait vers un inode délié (`Links: 0`, 224 octets du `2026-11-18`) ; la configuration active doit donc être rechargée depuis `/data` tant que `lunidex-caddy` n'est pas recréé.
2. **Contrainte `cap_drop: ALL` sur `/data`** : `cap_drop: ALL` empêche `root` dans `lunidex-caddy` d'écraser `/data/Caddyfile.production` (propriété `999:987`) ; le fichier rechargé a donc été écrit dans `/data/Caddyfile.production.active` (propriété `root`, mode `0644`).
3. **Préservation de `mcp.lunidex.app`** : `/opt/lunidex/Caddyfile` sur le VPS contient en plus le bloc `mcp.lunidex.app { reverse_proxy lunidex-mcp:3001 }`, qui a été préservé à l'identique en annexe du `deploy/production/Caddyfile.production` local :
   - SHA-256 base (`deploy/production/Caddyfile.production`) : `287cc7677366c881c85050a557b565508be242eb7826783455adc0097af3c726`
   - SHA-256 final déployé (`/opt/lunidex/Caddyfile` et `/data/Caddyfile.production.active`) : `8eaa09df1207e459fa220f09c8fb123abf25486cb7f3747728d534b5f3fc8fdf`
4. **Sauvegardes, validation et rechargement** :
   - Sauvegarde créée : `/opt/lunidex/Caddyfile.bak.20261212T155653Z` (en plus de `/opt/lunidex/Caddyfile.bak-20261205-190204`).
   - `caddy validate` : `Valid configuration`.
   - `caddy reload --config /data/Caddyfile.production.active --adapter caddyfile` exécuté sans redémarrage : `CaddyStatus=running`, `CaddyStartedAt=2026-11-17T16:57:26.55093385Z`, `CaddyRestartCount=0`.
5. **Vérifications live** :
   - Requête synthétique avec `Cookie`, `Authorization`, `?token=...` et `/u/test-user` : HTTP `308`.
   - `https://lunidex.app/api/healthz` : HTTP `200` ; `https://mcp.lunidex.app/` : HTTP `401`.
   - `probe_ovh_https.sh` : tous les codes attendus OK (`healthz=200`, `home=200`, `tcg=200`, `manifest=200`, `service_worker=200`, `auth_session=200`, `profile=401`, `tls_verify_result=0`).
   - `/data/lunidex-access.json` en `-rw-------` (`0600`) sans IP, URI, cookie, token ni identifiant.
   - Collecteur `audit_ovh_container_diagnostics.py` validé en direct : `caddy_access_logs_available=true`, `caddy_access_log_request_count=189`, `caddy_status_2xx_count=185`, `3xx=3`, `4xx=1`, `5xx=0`.

#### Procédure d'application et de rollback Caddy sans `sudo` (voie `/opt/lunidex/Caddyfile` + `/data/Caddyfile.production.active`)

`/opt/lunidex/Caddyfile` appartient directement à `lunidex-deploy:lunidex-deploy` (`SUDO_NOPASSWD=false`) et doit conserver le bloc `mcp.lunidex.app` présent sur le VPS :

```bash
# 1. Depuis le poste local : assembler le Caddyfile complet (base repo + bloc mcp.lunidex.app du VPS) puis envoyer le candidat
ssh -i ~/.ssh/lunidex_ovh_ed25519 lunidex-deploy@51.255.40.19 \
  'awk "/^mcp\.lunidex\.app/,0" /opt/lunidex/Caddyfile' > /tmp/mcp.caddy.block
{ cat deploy/production/Caddyfile.production; printf '\n'; cat /tmp/mcp.caddy.block; } > /tmp/Caddyfile.production.candidate
expected_caddy_sha256="$(shasum -a 256 /tmp/Caddyfile.production.candidate | awk '{print $1}')"
echo "expected_caddy_sha256=$expected_caddy_sha256"
scp -i ~/.ssh/lunidex_ovh_ed25519 /tmp/Caddyfile.production.candidate lunidex-deploy@51.255.40.19:/tmp/Caddyfile.production.candidate
rm -f /tmp/mcp.caddy.block /tmp/Caddyfile.production.candidate
```

```bash
# 2. Sur le VPS (sans sudo) : vérifier l'empreinte, valider, sauvegarder /opt/lunidex/Caddyfile,
# écrire /opt/lunidex/Caddyfile et /data/Caddyfile.production.active puis recharger à chaud
expected_caddy_sha256="<COLLEZ_ICI_LE_SHA256_ATTENDU>"
echo "${expected_caddy_sha256}  /tmp/Caddyfile.production.candidate" | sha256sum -c -

caddy_container="lunidex-caddy"
docker exec -i "$caddy_container" sh -c 'cat > /tmp/Caddyfile.candidate && caddy validate --config /tmp/Caddyfile.candidate --adapter caddyfile' < /tmp/Caddyfile.production.candidate

cp -p /opt/lunidex/Caddyfile "/opt/lunidex/Caddyfile.bak.$(date -u +%Y%m%dT%H%M%SZ)"
tee /opt/lunidex/Caddyfile >/dev/null < /tmp/Caddyfile.production.candidate
docker exec -i "$caddy_container" sh -c 'umask 022 && cat > /data/Caddyfile.production.active' < /opt/lunidex/Caddyfile
echo "${expected_caddy_sha256}  /data/Caddyfile.production.active" | docker exec -i "$caddy_container" sha256sum -c -
docker exec "$caddy_container" caddy validate --config /data/Caddyfile.production.active --adapter caddyfile
docker exec "$caddy_container" caddy reload --config /data/Caddyfile.production.active --adapter caddyfile

rm -f /tmp/Caddyfile.production.candidate
docker exec "$caddy_container" rm -f /tmp/Caddyfile.candidate
```

Test d'anonymisation avec une requête synthétique (vérifie l'absence de `request`, IP, URI, `Cookie`, `Authorization`, `?token=...` et `/u/test-user` dans `/data/lunidex-access.json`) :

```bash
curl -sS -o /dev/null -w '%{http_code}\n' \
  -H 'Cookie: session=synthetic-secret-cookie' \
  -H 'Authorization: Bearer synthetic-secret-token' \
  'https://lunidex.app/u/test-user?token=synthetic-query-secret'

docker exec lunidex-caddy ls -l /data/lunidex-access.json
docker exec lunidex-caddy tail -n 5 /data/lunidex-access.json
```

En cas d'anomalie sur Caddy, restaurer la sauvegarde sans `sudo` via `/opt/lunidex/Caddyfile` puis `/data/Caddyfile.production.active` (en préservant le bloc `mcp.lunidex.app` présent dans la sauvegarde) et recharger :

```bash
latest_backup="$(ls -1t /opt/lunidex/Caddyfile.bak.* | head -n 1)"
tee /opt/lunidex/Caddyfile >/dev/null < "$latest_backup"
docker exec -i lunidex-caddy sh -c 'umask 022 && cat > /data/Caddyfile.production.active' < /opt/lunidex/Caddyfile
docker exec lunidex-caddy caddy validate --config /data/Caddyfile.production.active --adapter caddyfile
docker exec lunidex-caddy caddy reload --config /data/Caddyfile.production.active --adapter caddyfile
```

### Clôture de la stabilisation et surveillance courante

Décision du 2026-12-12 : les échéances T+24 h / T+48 h ne sont **plus** des préconditions bloquantes. Le chantier est clos ; la surveillance redevient normale.

- **Persisté dans le dépôt** : `mem_limit: 2560m` (`NODE_OPTIONS=--max-old-space-size=1408` inchangé) dans `compose.production.yaml`, et `deploy/production/Caddyfile.production` (journal anonymisé + bloc `mcp.lunidex.app`). Le prochain déploiement n'a donc plus à rétablir ces réglages à la main.
- **Application d'un Caddyfile** : `activate-production-route.sh` écrit `/opt/lunidex/Caddyfile` en place (`tee`, inode préservé) puis recharge depuis `/data/Caddyfile.production.active` (le montage `/etc/caddy/Caddyfile` peut pointer vers un inode délié et `cap_drop: ALL` empêche d'écraser `/data/Caddyfile.production`).
- **Compteur `memory.events:max`** : cumulatif depuis le démarrage du conteneur. `render_ovh_stability_report.py` ne le classe plus NO-GO s'il est inchangé depuis la base de comparaison, ni sur un relevé isolé dont la marge est saine (courant < 90 %, pic < 95 %, mémoire active < 85 % de `memory.max`, PSI `full avg60` < 1,0). Toute **augmentation**, toute saturation active, tout `oom`/`oom_kill`, redémarrage, conteneur non sain, signature V8/Node fatale reste NO-GO.
- **Surveillance courante** : santé Docker et `/api/healthz`, `RestartCount`/`OOMKilled`, `memory.current`/`peak` face à `memory.max`, taux 5xx via `/data/lunidex-access.json`. Commande ponctuelle : `gh workflow run audit-ovh-resources.yml --ref master -f confirm_read_only_inspection=true -f comparison_phase=t0`.
- **Retour arrière** : mémoire via la garde conditionnelle ci-dessus (jamais de réduction brutale) ; image via `rollback-production.sh --last-stable` ; Caddy via la sauvegarde `/opt/lunidex/Caddyfile.bak.*`.
- **Sans changement tant que `master` ne contient pas ces fichiers** : le VPS fonctionne déjà avec ces réglages appliqués à chaud ; un déploiement depuis l'ancien `master` ramènerait `2176m`.
