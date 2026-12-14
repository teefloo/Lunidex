# Activer uniquement la synchronisation Scellé sur OVH

Cette procédure active le timer quotidien `lunidex-production-cron@tcg-sealed-sync.timer` (04:47 UTC). Elle ne lance pas immédiatement la synchronisation et ne doit jamais activer `metrics-retention`.

## Correctif Docker actuellement installé

Le VPS possède déjà le drop-in `/etc/systemd/system/lunidex-production-cron@tcg-sealed-sync.service.d/10-docker-config.conf`, installé administrativement après l'échec de la première exécution naturelle. Son contenu est exactement :

```ini
[Service]
Environment=DOCKER_CONFIG=/run/lunidex-cron
```

Ce correctif donne au client Docker le répertoire d'exécution déjà créé par systemd pour le service cron. Le fichier ne modifie pas les restrictions de l'unité : `ProtectSystem=strict` et `ProtectHome=yes` restent appliqués. Le modèle versionné utilise `ProtectHome=true`, valeur systemd équivalente à `yes`. Cette PR enregistre le drop-in comme source suivie; elle ne modifie pas le VPS, ne recharge pas systemd et ne touche à aucun timer.

Si une modification ultérieure migre `DOCKER_CONFIG` du drop-in vers le modèle principal `lunidex-production-cron@.service`, elle devra conserver cette variable et les deux protections. Ne retire le drop-in qu'après une validation séparée de la configuration effective. Cette migration n'est pas incluse ici.

Le workflow manuel existant **Deploy OVH production** réutilise l'environnement protégé `ovh-production`, ses paramètres SSH et son entrée `activate_tcg_sealed_sync`. Il n'ajoute aucun secret et ne construit ni ne déploie d'image pour cette sélection. Après confirmation `ENABLE_TCG_SEALED_SYNC`, il appelle uniquement le wrapper root-owned via son chemin sudoers exact. Si le wrapper ou sa règle sudoers n'est pas installé, l'étape échoue fermée; elle ne tente pas `sudo -n true`, `sudo bash` ou une commande de remplacement.

## Installation administrative initiale

Cette installation est unique et requiert une session administrateur OVH/KVM ou SSH `lunidex-deploy@51.255.40.19` avec `sudo`. Depuis un poste ayant déjà accès au dépôt privé GitHub, récupérer le SHA complet du commit `master` relu et vérifié, puis contrôler le manifeste :

```bash
git clone git@github.com:teefloo/Lunidex.git
cd Lunidex
git fetch origin master
git checkout MERGE_SHA
shasum -a 256 -c scripts/deployment/tcg-cron-bootstrap.sha256
shasum -a 256 scripts/deployment/tcg-cron-bootstrap.sha256
```

Le SHA256 attendu du manifeste pour ce commit est `8dfe008ffa763cc88b09d505cc6fe1b105206f1f577897e36be9b5e6e5cf5cdd`. Transférer depuis ce checkout les six fichiers listés dans le manifeste, ainsi que le manifeste, vers un dossier temporaire du VPS avec ton propre accès SSH/SCP et une clé d'hôte vérifiée, ou par le canal d'administration OVH :

```bash
ssh lunidex-deploy@51.255.40.19 'install -d -m 0700 /tmp/lunidex-tcg-cron-setup'
scp scripts/deployment/enable-production-tcg-sealed-sync.sh \
  scripts/deployment/run-production-cron.sh \
  scripts/deployment/tcg-cron-bootstrap.sha256 \
  'deploy/systemd-production/lunidex-production-cron@.service' \
  'deploy/systemd-production/lunidex-production-cron@tcg-sealed-sync.timer' \
  'deploy/systemd-production/lunidex-production-cron@metrics-retention.timer' \
  'deploy/systemd-production/lunidex-production-cron@tcg-sealed-sync.service.d/10-docker-config.conf' \
  lunidex-deploy@51.255.40.19:/tmp/lunidex-tcg-cron-setup/
```

Le script administratif utilise `lunidex-deploy` et son staging privé sous `/home/lunidex-deploy`. Il respecte la configuration SSH locale existante; si elle ne sélectionne pas la bonne clé, tu peux lui fournir un chemin local via `LUNIDEX_OVH_SSH_KEY`. Cette variable est facultative et le script n'affiche jamais sa valeur. Ne désactive pas la vérification de la clé d'hôte et ne donne pas la clé privée dans le chat.

Sur le VPS, en session administrateur, copier les fichiers dans un staging appartenant à `root`, puis revérifier les sommes avant de les installer. Exemple si les fichiers ont été déposés dans `/tmp/lunidex-tcg-cron-setup` :

```bash
sudo install -d -o root -g root -m 0700 \
  /root/lunidex-tcg-cron-setup/scripts/deployment \
  /root/lunidex-tcg-cron-setup/deploy/systemd-production \
  /root/lunidex-tcg-cron-setup/deploy/systemd-production/lunidex-production-cron@tcg-sealed-sync.service.d
sudo install -o root -g root -m 0600 \
  /tmp/lunidex-tcg-cron-setup/enable-production-tcg-sealed-sync.sh \
  /root/lunidex-tcg-cron-setup/scripts/deployment/enable-production-tcg-sealed-sync.sh
sudo install -o root -g root -m 0600 \
  /tmp/lunidex-tcg-cron-setup/run-production-cron.sh \
  /root/lunidex-tcg-cron-setup/scripts/deployment/run-production-cron.sh
sudo install -o root -g root -m 0600 \
  /tmp/lunidex-tcg-cron-setup/lunidex-production-cron@.service \
  /root/lunidex-tcg-cron-setup/deploy/systemd-production/lunidex-production-cron@.service
sudo install -o root -g root -m 0600 \
  /tmp/lunidex-tcg-cron-setup/lunidex-production-cron@tcg-sealed-sync.timer \
  /root/lunidex-tcg-cron-setup/deploy/systemd-production/lunidex-production-cron@tcg-sealed-sync.timer
sudo install -o root -g root -m 0600 \
  /tmp/lunidex-tcg-cron-setup/lunidex-production-cron@metrics-retention.timer \
  /root/lunidex-tcg-cron-setup/deploy/systemd-production/lunidex-production-cron@metrics-retention.timer
sudo install -o root -g root -m 0600 \
  /tmp/lunidex-tcg-cron-setup/10-docker-config.conf \
  /root/lunidex-tcg-cron-setup/deploy/systemd-production/lunidex-production-cron@tcg-sealed-sync.service.d/10-docker-config.conf
sudo install -o root -g root -m 0600 \
  /tmp/lunidex-tcg-cron-setup/tcg-cron-bootstrap.sha256 \
  /root/lunidex-tcg-cron-setup/scripts/deployment/tcg-cron-bootstrap.sha256
printf '%s  %s\n' \
  '8dfe008ffa763cc88b09d505cc6fe1b105206f1f577897e36be9b5e6e5cf5cdd' \
  '/root/lunidex-tcg-cron-setup/scripts/deployment/tcg-cron-bootstrap.sha256' \
  | sudo sha256sum --check
sudo sh -c 'cd /root/lunidex-tcg-cron-setup && sha256sum --check scripts/deployment/tcg-cron-bootstrap.sha256'
```

Le manifeste doit correspondre au SHA256 attendu, puis chaque fichier doit afficher `OK`. Si une vérification échoue, ne lance pas `install` vers les chemins actifs et arrête-toi. Le manifeste doit provenir du checkout authentifié du SHA relu.

Installer les fichiers protégés par `root` :

```bash
sudo install -o root -g root -m 0755 \
  /root/lunidex-tcg-cron-setup/scripts/deployment/run-production-cron.sh \
  /usr/local/bin/lunidex-production-cron
sudo install -o root -g root -m 0755 \
  /root/lunidex-tcg-cron-setup/scripts/deployment/enable-production-tcg-sealed-sync.sh \
  /usr/local/sbin/lunidex-enable-production-tcg-sealed-sync
sudo install -o root -g root -m 0644 \
  /root/lunidex-tcg-cron-setup/deploy/systemd-production/lunidex-production-cron@.service \
  /etc/systemd/system/lunidex-production-cron@.service
sudo install -o root -g root -m 0644 \
  /root/lunidex-tcg-cron-setup/deploy/systemd-production/lunidex-production-cron@tcg-sealed-sync.timer \
  /etc/systemd/system/lunidex-production-cron@tcg-sealed-sync.timer
sudo install -o root -g root -m 0644 \
  /root/lunidex-tcg-cron-setup/deploy/systemd-production/lunidex-production-cron@metrics-retention.timer \
  /etc/systemd/system/lunidex-production-cron@metrics-retention.timer
sudo install -d -o root -g root -m 0755 \
  /etc/systemd/system/lunidex-production-cron@tcg-sealed-sync.service.d
sudo install -o root -g root -m 0644 \
  /root/lunidex-tcg-cron-setup/deploy/systemd-production/lunidex-production-cron@tcg-sealed-sync.service.d/10-docker-config.conf \
  /etc/systemd/system/lunidex-production-cron@tcg-sealed-sync.service.d/10-docker-config.conf
sudo systemctl daemon-reload
sudo grep -Fx '[Service]' /etc/systemd/system/lunidex-production-cron@tcg-sealed-sync.service.d/10-docker-config.conf
sudo grep -Fx 'Environment=DOCKER_CONFIG=/run/lunidex-cron' /etc/systemd/system/lunidex-production-cron@tcg-sealed-sync.service.d/10-docker-config.conf
sudo systemctl show lunidex-production-cron@tcg-sealed-sync.service -p ProtectSystem -p ProtectHome
```

Avant d'ajouter la règle, exécuter `sudo -l -U lunidex-deploy` et arrêter si un droit large existe déjà via un autre fichier sudoers ou un groupe. Ajouter ensuite la règle limitée avec `sudo visudo -f /etc/sudoers.d/lunidex-production-tcg-sealed-sync`, puis y mettre exactement :

```sudoers
Defaults:lunidex-deploy !setenv
lunidex-deploy ALL=(root) NOPASSWD: /usr/local/sbin/lunidex-enable-production-tcg-sealed-sync ENABLE_TCG_SEALED_SYNC
```

Vérifier la syntaxe et les droits :

```bash
sudo chmod 0440 /etc/sudoers.d/lunidex-production-tcg-sealed-sync
sudo visudo -cf /etc/sudoers.d/lunidex-production-tcg-sealed-sync
sudo visudo -c
sudo -l -U lunidex-deploy
sudo stat -c '%U:%G %a %n' /usr /usr/bin /usr/sbin /usr/local /usr/local/bin \
  /usr/local/sbin /usr/local/sbin/lunidex-enable-production-tcg-sealed-sync \
  /etc /etc/sudoers.d /etc/sudoers.d/lunidex-production-tcg-sealed-sync \
  /etc/systemd /etc/systemd/system
sudo stat -c '%U:%G %a %n' \
  /usr/local/bin/lunidex-production-cron \
  /usr/local/sbin/lunidex-enable-production-tcg-sealed-sync \
  /etc/systemd/system/lunidex-production-cron@.service \
  /etc/systemd/system/lunidex-production-cron@metrics-retention.timer \
  /etc/systemd/system/lunidex-production-cron@tcg-sealed-sync.timer
```

Avant d'ajouter la règle sudoers, confirme que `/usr`, `/usr/bin`, `/usr/sbin`, `/usr/local`, `/usr/local/bin`, `/usr/local/sbin`, `/etc`, `/etc/sudoers.d`, `/etc/systemd` et `/etc/systemd/system` appartiennent à `root:root` et ne sont pas inscriptibles par le groupe ou les autres utilisateurs. Les répertoires `/bin` et `/sbin` sont des liens symboliques sur Ubuntu 24.04 et ne sont pas utilisés dans le `PATH` privilégié. Le wrapper et le fichier sudoers doivent aussi appartenir à `root:root`, ne pas être des liens symboliques et ne pas être inscriptibles par le groupe ou les autres utilisateurs ; le wrapper doit être exécutable et le fichier sudoers doit rester en mode `0440` avec une syntaxe validée par `visudo`. Le wrapper recontrôle ces propriétés à chaque invocation, y compris que `/usr/sbin/visudo` est un fichier régulier root-owned, exécutable et non inscriptible par le groupe ou les autres utilisateurs. Il utilise seulement `/usr/sbin:/usr/bin` pour la résolution des commandes non absolues et n'exécute aucun script depuis `/opt` comme root. Si le propriétaire ou les permissions diffèrent, arrête l'installation et corrige-les par la procédure d'administration avant d'ajouter sudoers.

Vérifie la sortie de `sudo -l -U lunidex-deploy` : elle ne doit autoriser que le wrapper exact avec `ENABLE_TCG_SEALED_SYNC`. Si une règle provenant d'un autre fichier sudoers ou d'un groupe autorise `ALL`, un shell, `systemctl`, `bash`, `install` ou une autre commande, arrête l'installation et fais corriger ce droit par un administrateur avant le workflow. La validation du fichier dédié ne prouve pas à elle seule qu'aucune règle plus large ne s'applique ailleurs. Ne donne pas `lunidex-deploy` un shell root ou des droits sudo génériques. L'environnement GitHub `ovh-production` et ses approbations doivent rester protégés.

## Garde-fou contre les doubles planificateurs

Avant de créer `/opt/lunidex-production/LEGACY_SCHEDULES_DISABLED`, un administrateur doit inventorier les planificateurs en lecture seule et confirmer qu'aucun autre ne peut appeler `/api/cron/tcg-sealed-sync`. Ces commandes n'affichent que les noms des tâches ou des fichiers correspondants, jamais leurs lignes de commande ou valeurs :

```bash
sudo systemctl list-timers --all --no-pager
for user in root lunidex-deploy; do
  if sudo crontab -u "$user" -l 2>/dev/null | grep -Eq 'tcg-sealed-sync|/api/cron/tcg-sealed-sync'; then
    printf 'cron entry found for user: %s\n' "$user"
  else
    printf 'no matching cron entry for user: %s\n' "$user"
  fi
done
sudo grep -RIlE -- 'tcg-sealed-sync|/api/cron/tcg-sealed-sync' \
  /etc/cron.d /etc/cron.hourly /etc/cron.daily /etc/cron.weekly /etc/cron.monthly 2>/dev/null || true
```

Vérifier également dans GitHub Actions et les réglages Cron du projet Vercel qu'aucun planificateur externe n'appelle cette route, puis vérifier les services externes connus (dont Hermes). Si l'absence de doublon ne peut pas être établie, ne crée pas le marqueur et n'active pas le timer. Si l'ancien marqueur global `ENABLE_PRODUCTION_CRONS` existe, arrête-toi pour le faire examiner séparément : le wrapper ne le crée ni ne le supprime et refuse l'activation tant qu'il est présent.

Après cette vérification seulement, l'administrateur peut créer le marqueur :

```bash
sudo bash -c 'set -o noclobber; umask 077; : > /opt/lunidex-production/LEGACY_SCHEDULES_DISABLED'
```

Cette création exclusive échoue si le chemin existe déjà (y compris un lien symbolique) ; ne remplace pas un marqueur existant. En cas d'échec, inspecter l'état et arrêter la procédure.

## Activation contrôlée

Dans GitHub, ouvrir **Actions → Deploy OVH production** et lancer le workflow sur `master`. Le formulaire demande aussi les champs obligatoires du chemin de déploiement : renseigner `production_commit` avec le SHA courant de `master`, `confirmation` avec `DEPLOY_OVH_PRODUCTION`, laisser `candidate_image_digest` vide, garder `deployment_mode=preflight` et `heap_sampling_diagnostic=false`. Puis activer uniquement `activate_tcg_sealed_sync` et saisir `ENABLE_TCG_SEALED_SYNC` dans `cron_confirmation`.

Quand `activate_tcg_sealed_sync=true`, la condition du job `deploy` l'exclut explicitement; seul `enable_production_crons` peut s'exécuter. Le formulaire ne construit donc pas d'image, ne lance pas un preflight de déploiement et ne modifie pas le conteneur. Approuver l'environnement protégé `ovh-production` si GitHub le demande.

Le wrapper et le runner administratif refusent l'activation si le marqueur `LEGACY_SCHEDULES_DISABLED` manque, si l'ancien marqueur global `ENABLE_PRODUCTION_CRONS` est présent, si les variables d'exécution ou le secret cron sont absents, si `.env` ne contient pas exactement un `APP_IMAGE_REF` GHCR au format digest immuable, ou si la référence configurée ne correspond pas exactement à l'image Docker active. Le runner vérifie aussi que l'image possède un label de révision source complet de 40 caractères hexadécimaux; le digest configuré reste l'ancre immuable de l'artefact, sans verrouillage sur un ancien digest/source. Le wrapper refuse également un timer de préproduction actif, le timer ou le marqueur `metrics-retention`, un échec de santé de l'application, Better Auth autre que HTTP 200 ou l'échec du contrôle PostgreSQL en lecture seule `SELECT 1`. Il écrit seulement le marqueur individuel `cron-enabled/tcg-sealed-sync` avec les droits du mécanisme master, ne montre aucune valeur d'environnement et n'effectue aucune synchronisation immédiate.

À succès, le workflow vérifie que le timer Scellé est actif sans lancer le service, puis affiche sa prochaine échéance. Le runner master conserve son verrou partagé, les marqueurs par tâche et ses contrôles d'exécution. Ses logs ajoutent la durée HTTP et, pour le TCG scellé uniquement, `catalogue_products`, `price_guide_entries` et `matched_products` après validation numérique; aucune réponse complète, donnée source, hash, secret ou identifiant d'exécution n'est journalisé. `catalogue_products` décrit le nombre de produits du catalogue source traité par la synchronisation, pas le nombre de lignes SQL effectivement modifiées. `Persistent=false` empêche le rattrapage des exécutions manquées.
