#!/usr/bin/env bash
set -Eeuo pipefail

# One-command administrative activation for the OVH production TCG timer.
# Run on the operator's Mac from the Lunidex checkout. The script checks the
# GitHub scheduler sources, copies itself through a private SSH staging path,
# asks sudo interactively, verifies the copied SHA-256 as root, then installs
# only root-owned dependencies outside /opt. It never starts the cron service.

readonly REMOTE_HOST="51.255.40.19"
readonly REMOTE_USER="lunidex-deploy"
readonly REMOTE_TARGET="${REMOTE_USER}@${REMOTE_HOST}"
readonly REPOSITORY="teefloo/lunidex"
readonly PRODUCTION_ROOT="/opt/lunidex-production"
readonly ADMIN_ROOT="/usr/local/lib/lunidex-production-crons"
readonly SYSTEMD_ROOT="/etc/systemd/system"
readonly APP_CONTAINER="lunidex-production-app"
readonly EXPECTED_RUNNER_SHA256="4e810f9721a49dd485d405f592ad37fde76920f8805921e359e72f6f32add965"
readonly EXPECTED_SERVICE_SHA256="02b0a7e8fb7726e9dbb8c168c24e9fd384e9d470d6fa6947d203fe8212fb779d"
readonly EXPECTED_TIMER_SHA256="4553fca12f8d4cb919c3b707cbab5952152516e6ce308efa7d7f395f156cdf11"
readonly REMOTE_STAGE_DIR="/home/lunidex-deploy/.cache/lunidex-cron-admin"
readonly REMOTE_STAGE_FILE="/home/lunidex-deploy/.cache/lunidex-cron-admin/admin-activate-tcg-sealed-sync.sh"
REMOTE_SSH_OPTIONS=()
REMOTE_STAGE_CREATED=0

fail() {
  printf 'ERREUR: %s\n' "$*" >&2
  exit 1
}

payload_runner() {
  cat <<'RUNNER'
#!/usr/bin/bash
set -Eeuo pipefail

readonly ADMIN_ROOT=/usr/local/lib/lunidex-production-crons
readonly PRODUCTION_ROOT=/opt/lunidex-production
readonly APP_CONTAINER=lunidex-production-app
readonly JOB=tcg-sealed-sync

fail() { printf 'ERREUR cron Lunidex: %s\n' "$*" >&2; exit 1; }
secure_file() {
  local path="$1" expected_mode="$2" owner mode
  [[ -f "$path" && ! -L "$path" ]] || fail "fichier absent ou lien symbolique: $path"
  owner="$(/usr/bin/stat -c '%u' "$path")"
  mode="$(/usr/bin/stat -c '%a' "$path")"
  [[ "$owner" == 0 && "$mode" == "$expected_mode" ]] || fail "propriétaire ou mode incorrect: $path"
}
secure_directory() {
  local path="$1" owner mode
  [[ -d "$path" && ! -L "$path" ]] || fail "répertoire absent ou lien symbolique: $path"
  owner="$(/usr/bin/stat -c '%u' "$path")"
  mode="$(/usr/bin/stat -c '%a' "$path")"
  [[ "$owner" == 0 ]] || fail "répertoire non détenu par root: $path"
  (( (8#$mode & 0022) == 0 )) || fail "répertoire modifiable par groupe/autrui: $path"
}

secure_directory /usr/local
secure_directory /usr
secure_directory /usr/bin
secure_directory /usr/local/lib
secure_directory /etc/systemd
secure_directory /etc/systemd/system
secure_directory "$ADMIN_ROOT"
secure_file "$ADMIN_ROOT/run-production-cron" 755
secure_file "$ADMIN_ROOT/payloads.sha256" 644
secure_file "$ADMIN_ROOT/runtime-dependencies.sha256" 644
secure_file /etc/systemd/system/lunidex-production-cron@.service 644
secure_file /etc/systemd/system/lunidex-production-cron@tcg-sealed-sync.timer 644
secure_file /usr/bin/bash 755
secure_file /usr/bin/sha256sum 755
secure_file /usr/bin/stat 755
secure_file /usr/bin/flock 755
secure_file /usr/bin/docker 755
secure_file /usr/bin/getent 755
secure_file /usr/bin/systemctl 755
secure_file /usr/bin/awk 755
/usr/bin/sha256sum --check --status "$ADMIN_ROOT/payloads.sha256" || fail 'intégrité du runner ou des unités invalide'
/usr/bin/sha256sum --check --status "$ADMIN_ROOT/runtime-dependencies.sha256" || fail 'intégrité d’une dépendance runtime invalide'

if [[ "$#" -ne 1 || "$1" != "$JOB" ]]; then
  fail 'seule la tâche tcg-sealed-sync est autorisée'
fi

legacy_marker="$PRODUCTION_ROOT/LEGACY_SCHEDULES_DISABLED"
[[ -f "$legacy_marker" && ! -L "$legacy_marker" ]] || fail 'LEGACY_SCHEDULES_DISABLED absent ou invalide'

marker="$ADMIN_ROOT/cron-enabled/$JOB"
secure_directory "$ADMIN_ROOT/cron-enabled"
if [[ ! -f "$marker" || -L "$marker" ]]; then
  printf 'Cron Lunidex ignoré: autorisation individuelle absente ou invalide.\n' >&2
  exit 0
fi
secure_file "$marker" 640
[[ "$(/usr/bin/stat -c '%g' "$marker")" == "$(/usr/bin/getent group lunidex-deploy | /usr/bin/awk -F: '{print $3}')" ]] || fail 'groupe du marqueur incorrect'
[[ "$(<"$marker")" == enabled ]] || fail 'contenu du marqueur individuel incorrect'

[[ -f "$PRODUCTION_ROOT/.env" && ! -L "$PRODUCTION_ROOT/.env" ]] || fail 'configuration de déploiement absente ou invalide'
expected_image_ref="$(/usr/bin/awk -F= '$1 == "APP_IMAGE_REF" { count++; value = substr($0, index($0, "=") + 1) } END { if (count != 1) exit 1; print value }' "$PRODUCTION_ROOT/.env")" || fail 'APP_IMAGE_REF absent ou ambigu'
[[ "$expected_image_ref" =~ ^ghcr\.io/teefloo/lunidex@sha256:[0-9a-f]{64}$ ]] || fail 'APP_IMAGE_REF doit être un digest GHCR immuable'
image_ref="$(/usr/bin/docker inspect --format '{{.Config.Image}}' "$APP_CONTAINER")" || fail 'conteneur applicatif indisponible'
revision="$(/usr/bin/docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$APP_CONTAINER")" || fail 'label de révision indisponible'
[[ "$image_ref" == "$expected_image_ref" ]] || fail 'image de production différente du digest immuable configuré'
[[ "$revision" =~ ^[0-9a-f]{40}$ ]] || fail 'label de révision source invalide'
unset expected_image_ref
health="$(/usr/bin/docker inspect --format '{{.State.Health.Status}}' "$APP_CONTAINER")" || fail 'état de santé du conteneur indisponible'
[[ "$health" == healthy ]] || fail "Lunidex n’est pas healthy: $health"

# Check the standalone PostgreSQL-backed auth configuration and connectivity.
/usr/bin/docker exec --user nextjs "$APP_CONTAINER" node --input-type=module -e '
  import pg from "pg";
  const required = ["DATABASE_URL", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "LUNIDEX_CRON_SECRET"];
  for (const name of required) {
    if (!process.env[name]?.trim()) {
      console.error("Required production runtime configuration is missing: " + name);
      process.exit(1);
    }
  }
  const response = await fetch("http://127.0.0.1:3000/api/healthz", { signal: AbortSignal.timeout(5000) });
  if (!response.ok || (await response.json()).status !== "ok") process.exit(1);
  const authResponse = await fetch("http://127.0.0.1:3000/api/auth/get-session", { signal: AbortSignal.timeout(5000) });
  if (!authResponse.ok) process.exit(1);
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 });
  try {
    const result = await pool.query("SELECT 1 AS connectivity_check");
    if (result.rows[0]?.connectivity_check !== 1) process.exit(1);
  } finally {
    await pool.end();
  }
  console.log("Lunidex, Better Auth, and PostgreSQL connectivity passed.");
' || fail 'contrôles santé / Better Auth / PostgreSQL échoués'

if /usr/bin/systemctl is-enabled --quiet lunidex-production-cron@metrics-retention.timer \
  || /usr/bin/systemctl is-active --quiet lunidex-production-cron@metrics-retention.timer; then
  fail 'metrics-retention doit rester désactivé'
fi
if /usr/bin/systemctl is-enabled --quiet lunidex-cron@metrics-retention.timer \
  || /usr/bin/systemctl is-active --quiet lunidex-cron@metrics-retention.timer \
  || /usr/bin/systemctl is-enabled --quiet lunidex-cron@tcg-sealed-sync.timer \
  || /usr/bin/systemctl is-active --quiet lunidex-cron@tcg-sealed-sync.timer; then
  fail 'un timer de préproduction est actif ou activé'
fi

lock_file=/run/lunidex-cron/shared.lock
[[ -d /run/lunidex-cron && -w /run/lunidex-cron ]] || fail 'répertoire du verrou partagé indisponible'

RUNNER_CODE='
  const secret = process.env.LUNIDEX_CRON_SECRET;
  if (!secret) { console.error("Production cron configuration is unavailable."); process.exit(1); }
  try {
    const response = await fetch("http://127.0.0.1:3000/api/cron/tcg-sealed-sync", {
      headers: { authorization: "Bearer " + secret },
      signal: AbortSignal.timeout(300000),
    });
    console.log("tcg-sealed-sync: HTTP " + response.status);
    if (!response.ok) process.exitCode = 1;
  } catch (error) {
    console.error("tcg-sealed-sync request failed (" + (error instanceof Error ? error.name : "unknown error") + ")");
    process.exitCode = 1;
  }
'

if /usr/bin/flock --nonblock --conflict-exit-code 75 "$lock_file" \
  /usr/bin/docker exec --user nextjs "$APP_CONTAINER" node --input-type=module -e "$RUNNER_CODE"; then
  exit 0
else
  status="$?"
  if [[ "$status" == 75 ]]; then
    printf 'Cron Lunidex ignoré: une tâche détient déjà le verrou partagé.\n'
    exit 0
  fi
  exit "$status"
fi
RUNNER
}

payload_service() {
  cat <<'SERVICE'
[Unit]
Description=Lunidex production scheduled task (%i)
Requires=docker.service
After=docker.service

[Service]
Type=oneshot
User=lunidex-deploy
Group=lunidex-deploy
SupplementaryGroups=docker
WorkingDirectory=/
RuntimeDirectory=lunidex-cron
RuntimeDirectoryMode=0750
RuntimeDirectoryPreserve=yes
ExecStart=/usr/local/lib/lunidex-production-crons/run-production-cron %i
TimeoutStartSec=10min
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
SERVICE
}

payload_timer() {
  cat <<'TIMER'
[Unit]
Description=Run Lunidex production sealed TCG sync at 04:47 UTC

[Timer]
OnCalendar=*-*-* 04:47:00 UTC
AccuracySec=1s
Persistent=false
Unit=lunidex-production-cron@tcg-sealed-sync.service

[Install]
WantedBy=timers.target
TIMER
}

local_base64_decode() {
  if /usr/bin/base64 -D </dev/null >/dev/null 2>&1; then
    /usr/bin/base64 -D
  else
    /usr/bin/base64 --decode
  fi
}

local_check_external_workflows() {
  command -v gh >/dev/null 2>&1 || fail 'GitHub CLI gh requis pour contrôler les planificateurs distants'
  gh auth status --hostname github.com >/dev/null 2>&1 || fail 'authentification GitHub CLI absente'

  local default_branch workflow_paths path encoded body tree_truncated tree_paths
  default_branch="$(gh api "repos/$REPOSITORY" --jq '.default_branch')"
  [[ -n "$default_branch" && "$default_branch" != null ]] || fail 'branche GitHub par défaut inconnue'
  workflow_paths="$(gh api "repos/$REPOSITORY/actions/workflows" --paginate --jq '.workflows[].path')"
  [[ -n "$workflow_paths" ]] || fail 'aucun workflow GitHub lisible; vérification impossible'

  while IFS= read -r path; do
    [[ -n "$path" ]] || continue
    encoded="$(gh api "repos/$REPOSITORY/contents/$path?ref=$default_branch" --jq '.content')"
    body="$(printf '%s' "$encoded" | local_base64_decode)"
    if printf '%s\n' "$body" | /usr/bin/grep -Eq '^[[:space:]]*schedule[[:space:]]*:'; then
      fail "déclencheur GitHub Actions schedule détecté dans $path"
    fi
  done <<< "$workflow_paths"

  tree_truncated="$(gh api "repos/$REPOSITORY/git/trees/$default_branch?recursive=1" --jq '.truncated')"
  [[ "$tree_truncated" == false ]] || fail 'arbre GitHub tronqué; contrôle Vercel incomplet'
  tree_paths="$(gh api "repos/$REPOSITORY/git/trees/$default_branch?recursive=1" --jq '.tree[].path')"
  while IFS= read -r path; do
    case "$path" in
      vercel.json|*/vercel.json|vercel.jsonc|*/vercel.jsonc)
        encoded="$(gh api "repos/$REPOSITORY/contents/$path?ref=$default_branch" --jq '.content')"
        body="$(printf '%s' "$encoded" | local_base64_decode)"
        if printf '%s\n' "$body" | /usr/bin/grep -Eq '"crons"[[:space:]]*:'; then
          fail "configuration de cron Vercel détectée dans $path"
        fi
        ;;
    esac
  done <<< "$tree_paths"
  printf 'Planificateurs externes vérifiés: aucun GitHub schedule ni cron Vercel dans %s.\n' "$REPOSITORY"
}

local_configure_ssh() {
  REMOTE_SSH_OPTIONS=(-o StrictHostKeyChecking=yes -o ConnectTimeout=10)
  local key_file="${LUNIDEX_OVH_SSH_KEY:-}"
  if [[ -n "$key_file" ]]; then
    [[ -f "$key_file" && ! -L "$key_file" ]] || fail 'le chemin de clé SSH configuré est absent ou invalide'
    REMOTE_SSH_OPTIONS=(-i "$key_file" -o IdentitiesOnly=yes "${REMOTE_SSH_OPTIONS[@]}")
  fi
}

local_main() {
  [[ "$#" -le 1 ]] || fail "usage: $0 [lunidex-deploy@51.255.40.19]"
  local target="${1:-$REMOTE_TARGET}" script_dir script_path script_sha
  [[ "$target" == "$REMOTE_TARGET" ]] || fail "cible administrative limitée à $REMOTE_TARGET"
  command -v ssh >/dev/null 2>&1 || fail 'ssh indisponible'
  command -v scp >/dev/null 2>&1 || fail 'scp indisponible'
  command -v shasum >/dev/null 2>&1 || fail 'shasum indisponible sur le Mac'
  local_configure_ssh
  /usr/bin/ssh-keygen -F "$REMOTE_HOST" -f "$HOME/.ssh/known_hosts" >/dev/null 2>&1 \
    || fail 'clé host SSH absente de known_hosts; aucun trust-on-first-use ne sera effectué'

  local_check_external_workflows

  script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
  script_path="$script_dir/$(basename -- "${BASH_SOURCE[0]}")"
  script_sha="$(/usr/bin/shasum -a 256 "$script_path" | /usr/bin/awk '{print $1}')"
  [[ "$script_sha" =~ ^[0-9a-f]{64}$ ]] || fail 'SHA256 local du script invalide'

  REMOTE_STAGE_CREATED=1
  trap 'local_cleanup_remote_stage' EXIT
  ssh "${REMOTE_SSH_OPTIONS[@]}" "$target" \
    'home=/home/lunidex-deploy
cache="$home/.cache"
stage="$cache/lunidex-cron-admin"
uid="$(/usr/bin/id -u)"
/usr/bin/install -d -m 0700 "$stage"
for path in "$home" "$cache" "$stage"; do
  [ -d "$path" ] && [ ! -L "$path" ] && [ "$(/usr/bin/stat -c "%u" "$path")" = "$uid" ] || exit 1
done
/usr/bin/chmod 0700 "$stage"'
  scp -q "${REMOTE_SSH_OPTIONS[@]}" "$script_path" "$target:$REMOTE_STAGE_FILE"
  ssh "${REMOTE_SSH_OPTIONS[@]}" "$target" \
    "/usr/bin/chmod 0600 '$REMOTE_STAGE_FILE'"

  local bootstrap quoted_bootstrap
  bootstrap='set -Eeuo pipefail
stage=/home/lunidex-deploy/.cache/lunidex-cron-admin/admin-activate-tcg-sealed-sync.sh
expected="${1:?expected SHA256 is required}"
[[ "$expected" =~ ^[0-9a-f]{64}$ ]] || exit 64
[[ -f "$stage" && ! -L "$stage" ]] || { echo "Remote stage missing or unsafe." >&2; exit 1; }
stage_owner="$(/usr/bin/stat -c "%u" "$stage")"
stage_mode="$(/usr/bin/stat -c "%a" "$stage")"
[[ "$stage_owner" == "$(/usr/bin/id -u lunidex-deploy)" && "$stage_mode" == 600 ]] || { echo "Remote stage permissions invalid." >&2; exit 1; }
private_dir="$(/usr/bin/mktemp -d /run/lunidex-admin-activation.XXXXXX)"
trap "/usr/bin/rm -rf -- \"$private_dir\"" EXIT
/usr/bin/install -o root -g root -m 0700 "$stage" "$private_dir/installer.sh"
actual="$(/usr/bin/sha256sum "$private_dir/installer.sh" | /usr/bin/awk "{print \$1}")"
[[ "$actual" == "$expected" ]] || { echo "Admin script SHA256 mismatch." >&2; exit 1; }
export LUNIDEX_ADMIN_REMOTE=1 LUNIDEX_ADMIN_EXPECTED_SHA256="$expected" LUNIDEX_ADMIN_PRIVATE_DIR="$private_dir"
/usr/bin/bash "$private_dir/installer.sh"
'
  printf -v quoted_bootstrap '%q' "$bootstrap"
  # sudo -v and the root bootstrap share a TTY, so sudo can prompt normally.
  # The installer itself is copied and hash-checked before Bash runs it as root.
  local status=0
  ssh -tt "${REMOTE_SSH_OPTIONS[@]}" "$target" \
    "sudo -v && sudo /usr/bin/bash -c $quoted_bootstrap -- '$script_sha'" || status="$?"
  return "$status"
}

local_cleanup_remote_stage() {
  [[ "$REMOTE_STAGE_CREATED" == 1 ]] || return 0
  ssh "${REMOTE_SSH_OPTIONS[@]}" "$REMOTE_TARGET" \
    "/usr/bin/rm -f '$REMOTE_STAGE_FILE'; /usr/bin/rmdir '$REMOTE_STAGE_DIR' 2>/dev/null || true" \
    >/dev/null 2>&1 || true
  REMOTE_STAGE_CREATED=0
}

remote_check_directory() {
  local path="$1" owner mode
  [[ -d "$path" && ! -L "$path" ]] || fail "répertoire absent, remplacé ou lien symbolique: $path"
  owner="$(/usr/bin/stat -c '%u' "$path")"
  mode="$(/usr/bin/stat -c '%a' "$path")"
  [[ "$owner" == 0 ]] || fail "répertoire non détenu par root: $path"
  (( (8#$mode & 0022) == 0 )) || fail "répertoire modifiable par groupe/autrui: $path"
}

remote_check_file() {
  local path="$1" owner mode expected_mode="$2"
  [[ -f "$path" && ! -L "$path" ]] || fail "fichier absent ou lien symbolique: $path"
  owner="$(/usr/bin/stat -c '%u' "$path")"
  mode="$(/usr/bin/stat -c '%a' "$path")"
  [[ "$owner" == 0 && "$mode" == "$expected_mode" ]] || fail "propriétaire/mode invalide: $path"
}

remote_check_tool() {
  local path="$1" owner mode parent
  [[ -f "$path" && -x "$path" && ! -L "$path" ]] || fail "dépendance absente ou lien symbolique: $path"
  owner="$(/usr/bin/stat -c '%u' "$path")"
  mode="$(/usr/bin/stat -c '%a' "$path")"
  [[ "$owner" == 0 ]] || fail "dépendance non détenue par root: $path"
  [[ "$mode" == 755 ]] || fail "mode exécutable inattendu pour la dépendance: $path"
  parent="${path%/*}"
  remote_check_directory "$parent"
}

remote_check_path_chain() {
  local path="$1"
  while [[ "$path" != / ]]; do
    remote_check_directory "$path"
    path="${path%/*}"
    [[ -n "$path" ]] || path=/
  done
}

remote_scan_cron_files() {
  local pattern='lunidex|tcg-sealed-sync|metrics-retention|production-cron|run-cron\.sh|/api/cron/'
  local path dir status
  for path in /etc/crontab /etc/anacrontab; do
    [[ -f "$path" ]] || continue
    if /usr/bin/grep -Eiq "$pattern" "$path"; then
      fail "planificateur concurrent trouvé dans $path"
    else
      status="$?"
      [[ "$status" == 1 ]] || fail "lecture impossible: $path"
    fi
  done
  for dir in /etc/cron.d /etc/cron.hourly /etc/cron.daily /etc/cron.weekly /etc/cron.monthly /var/spool/cron/crontabs; do
    [[ -d "$dir" ]] || continue
    if /usr/bin/grep -r -I -Eiq "$pattern" "$dir"; then
      fail "planificateur concurrent trouvé sous $dir"
    else
      status="$?"
      [[ "$status" == 1 ]] || fail "lecture impossible sous $dir"
    fi
  done

  local timers
  timers="$(/usr/bin/systemctl list-timers --all --no-pager --no-legend)" || fail 'lecture des timers systemd impossible'
  while IFS= read -r path; do
    [[ -n "$path" ]] || continue
    case "$path" in
      lunidex-production-cron@tcg-sealed-sync.timer|lunidex-production-cron@metrics-retention.timer|lunidex-cron@tcg-sealed-sync.timer|lunidex-cron@metrics-retention.timer) ;;
      *lunidex*|*tcg-sealed-sync*|*metrics-retention*|*api/cron*) fail "timer concurrent détecté: $path" ;;
    esac
  done < <(printf '%s\n' "$timers" | /usr/bin/awk '{print $NF}')

  if /usr/bin/systemctl is-active --quiet atd; then
    remote_check_tool /usr/bin/atq
    local at_jobs
    at_jobs="$(/usr/bin/atq)" || fail 'lecture de la file at impossible'
    [[ -z "$at_jobs" ]] || fail 'des jobs at sont programmés; vérification manuelle nécessaire'
  fi
}

remote_check_preprod_and_unselected() {
  local unit
  for unit in \
    lunidex-cron@metrics-retention.timer \
    lunidex-cron@tcg-sealed-sync.timer \
    lunidex-production-cron@metrics-retention.timer; do
    if /usr/bin/systemctl is-enabled --quiet "$unit" || /usr/bin/systemctl is-active --quiet "$unit"; then
      fail "timer non sélectionné actif ou activé: $unit"
    fi
  done
}

remote_check_existing_target() {
  local path="$1" expected_sha="$2" mode="$3" actual
  if [[ -e "$path" || -L "$path" ]]; then
    remote_check_file "$path" "$mode"
    actual="$(/usr/bin/sha256sum "$path" | /usr/bin/awk '{print $1}')"
    [[ "$actual" == "$expected_sha" ]] || fail "fichier administratif existant différent: $path"
  fi
}

remote_install_payload() {
  local name="$1" destination="$2" expected_sha="$3" mode="$4" group="$5" emitter="$6"
  local staged="$LUNIDEX_ADMIN_PRIVATE_DIR/payload-$name" actual
  "$emitter" > "$staged"
  actual="$(/usr/bin/sha256sum "$staged" | /usr/bin/awk '{print $1}')"
  [[ "$actual" == "$expected_sha" ]] || fail "SHA256 du payload $name invalide"
  if [[ -e "$destination" || -L "$destination" ]]; then
    remote_check_existing_target "$destination" "$expected_sha" "$mode"
    return 0
  fi
  if [[ -n "$group" ]]; then
    /usr/bin/install -o root -g "$group" -m "$mode" "$staged" "$destination"
  else
    /usr/bin/install -o root -g root -m "$mode" "$staged" "$destination"
  fi
  CREATED_FILES+=("$destination")
}

remote_check_environment() {
  [[ -f "$PRODUCTION_ROOT/LEGACY_SCHEDULES_DISABLED" && ! -L "$PRODUCTION_ROOT/LEGACY_SCHEDULES_DISABLED" ]] \
    || fail 'LEGACY_SCHEDULES_DISABLED absent ou lien symbolique'
  local groups
  groups="$(/usr/bin/id -nG lunidex-deploy)" || fail 'compte lunidex-deploy absent'
  [[ " $groups " == *" docker "* ]] || fail 'lunidex-deploy ne possède pas le groupe docker requis'
  /usr/bin/getent group lunidex-deploy >/dev/null || fail 'groupe lunidex-deploy absent'
  /usr/bin/getent group docker >/dev/null || fail 'groupe docker absent'

  local expected_image_ref image_ref revision health
  [[ -f "$PRODUCTION_ROOT/.env" && ! -L "$PRODUCTION_ROOT/.env" ]] || fail 'configuration de déploiement absente ou invalide'
  expected_image_ref="$(/usr/bin/awk -F= '$1 == "APP_IMAGE_REF" { count++; value = substr($0, index($0, "=") + 1) } END { if (count != 1) exit 1; print value }' "$PRODUCTION_ROOT/.env")" || fail 'APP_IMAGE_REF absent ou ambigu'
  [[ "$expected_image_ref" =~ ^ghcr\.io/teefloo/lunidex@sha256:[0-9a-f]{64}$ ]] || fail 'APP_IMAGE_REF doit être un digest GHCR immuable'
  image_ref="$(/usr/bin/docker inspect --format '{{.Config.Image}}' "$APP_CONTAINER")" || fail 'conteneur app introuvable'
  revision="$(/usr/bin/docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$APP_CONTAINER")" || fail 'label source absent'
  health="$(/usr/bin/docker inspect --format '{{.State.Health.Status}}' "$APP_CONTAINER")" || fail 'healthcheck indisponible'
  [[ "$image_ref" == "$expected_image_ref" ]] || fail 'digest de l’image déployée différent de APP_IMAGE_REF'
  [[ "$revision" =~ ^[0-9a-f]{40}$ ]] || fail 'label SHA source de l’image déployée invalide'
  unset expected_image_ref
  [[ "$health" == healthy ]] || fail "Lunidex n’est pas healthy: $health"

  /usr/bin/docker exec --user nextjs "$APP_CONTAINER" node --input-type=module -e '
    import pg from "pg";
    const required = ["DATABASE_URL", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "LUNIDEX_CRON_SECRET"];
    for (const name of required) {
      if (!process.env[name]?.trim()) {
        console.error("Required production runtime configuration is missing: " + name);
        process.exit(1);
      }
    }
    const response = await fetch("http://127.0.0.1:3000/api/healthz", { signal: AbortSignal.timeout(5000) });
    if (!response.ok || (await response.json()).status !== "ok") process.exit(1);
    const authResponse = await fetch("http://127.0.0.1:3000/api/auth/get-session", { signal: AbortSignal.timeout(5000) });
    if (!authResponse.ok) process.exit(1);
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 });
    try {
      const result = await pool.query("SELECT 1 AS connectivity_check");
      if (result.rows[0]?.connectivity_check !== 1) process.exit(1);
    } finally {
      await pool.end();
    }
    console.log("Lunidex, Better Auth, and PostgreSQL connectivity passed.");
  ' || fail 'contrôles santé / Better Auth / PostgreSQL échoués'
}

remote_main() {
  [[ "$EUID" -eq 0 ]] || fail 'ce mode doit être lancé par sudo depuis le compte lunidex-deploy'
  [[ "$#" -eq 0 ]] || fail 'aucune option n’est acceptée en mode administratif'
  local self="${BASH_SOURCE[0]}" actual expected="${LUNIDEX_ADMIN_EXPECTED_SHA256:-}" private_dir="${LUNIDEX_ADMIN_PRIVATE_DIR:-}"
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || fail 'SHA256 externe absent ou invalide'
  [[ -n "$private_dir" && -d "$private_dir" && ! -L "$private_dir" ]] || fail 'stage administratif privé absent'
  remote_check_directory "$private_dir"
  actual="$(/usr/bin/sha256sum "$self" | /usr/bin/awk '{print $1}')"
  [[ "$actual" == "$expected" ]] || fail 'SHA256 du script administratif différent du fichier transmis'

  local bootstrap_tools=(/usr/bin/bash /usr/bin/sha256sum /usr/bin/stat /usr/bin/install /usr/bin/mkdir /usr/bin/chown /usr/bin/chmod /usr/bin/systemctl /usr/bin/systemd-analyze /usr/bin/docker /usr/bin/flock /usr/bin/grep /usr/bin/awk /usr/bin/id /usr/bin/getent /usr/bin/atq /usr/bin/rm /usr/bin/rmdir /usr/bin/mv)
  local runtime_tools=(/usr/bin/bash /usr/bin/sha256sum /usr/bin/stat /usr/bin/flock /usr/bin/docker /usr/bin/getent /usr/bin/systemctl /usr/bin/awk)
  local tool
  for tool in /usr /usr/bin /usr/local /usr/local/lib /etc /etc/systemd /etc/systemd/system /run; do
    remote_check_path_chain "$tool"
  done
  for tool in "${bootstrap_tools[@]}"; do
    [[ "$tool" == /usr/bin/atq ]] && ! /usr/bin/systemctl is-active --quiet atd && continue
    remote_check_tool "$tool"
    printf '%s  %s\n' "$(/usr/bin/sha256sum "$tool" | /usr/bin/awk '{print $1}')" "$tool" >> "$admin_manifest_tmp"
  done
  remote_check_environment
  remote_scan_cron_files
  remote_check_preprod_and_unselected

  local service_unit="$SYSTEMD_ROOT/lunidex-production-cron@.service"
  local timer_unit="$SYSTEMD_ROOT/lunidex-production-cron@tcg-sealed-sync.timer"
  local runner_file="$ADMIN_ROOT/run-production-cron"
  local payload_manifest="$ADMIN_ROOT/payloads.sha256"
  local runtime_manifest="$ADMIN_ROOT/runtime-dependencies.sha256"
  local admin_manifest="$ADMIN_ROOT/admin-dependencies.sha256"
  local admin_manifest_tmp="$private_dir/admin-dependencies.sha256"
  local dep_manifest_tmp="$private_dir/runtime-dependencies.sha256"
  local payload_manifest_tmp="$private_dir/payloads.sha256"
  local marker_dir="$ADMIN_ROOT/cron-enabled"
  local marker="$marker_dir/tcg-sealed-sync"
  local selected_unit=lunidex-production-cron@tcg-sealed-sync.timer
  local tcg_enabled_before=0 tcg_active_before=0

  if [[ -e "$ADMIN_ROOT" || -L "$ADMIN_ROOT" ]]; then
    remote_check_directory "$ADMIN_ROOT"
  fi
  remote_check_existing_target "$runner_file" "$EXPECTED_RUNNER_SHA256" 755
  remote_check_existing_target "$service_unit" "$EXPECTED_SERVICE_SHA256" 644
  remote_check_existing_target "$timer_unit" "$EXPECTED_TIMER_SHA256" 644
  if [[ -e "$marker_dir" || -L "$marker_dir" ]]; then
    [[ -d "$marker_dir" && ! -L "$marker_dir" ]] || fail 'répertoire d’autorisation individuel invalide'
    [[ "$(/usr/bin/stat -c '%u' "$marker_dir")" == 0 ]] || fail 'répertoire d’autorisation non détenu par root'
    [[ "$(/usr/bin/stat -c '%g' "$marker_dir")" == "$(/usr/bin/getent group lunidex-deploy | /usr/bin/awk -F: '{print $3}')" ]] || fail 'groupe du répertoire d’autorisation invalide'
    [[ "$(/usr/bin/stat -c '%a' "$marker_dir")" == 750 ]] || fail 'mode du répertoire d’autorisation invalide'
  fi
  if [[ -e "$marker" || -L "$marker" ]]; then
    remote_check_file "$marker" 640
    [[ "$(/usr/bin/stat -c '%g' "$marker")" == "$(/usr/bin/getent group lunidex-deploy | /usr/bin/awk -F: '{print $3}')" ]] || fail 'groupe du marqueur TCG invalide'
    [[ "$(<"$marker")" == enabled ]] || fail 'contenu du marqueur TCG invalide'
  fi
  if /usr/bin/systemctl is-enabled --quiet lunidex-production-cron@metrics-retention.timer \
    || /usr/bin/systemctl is-active --quiet lunidex-production-cron@metrics-retention.timer; then
    fail 'metrics-retention doit rester désactivé et inactif'
  fi
  if /usr/bin/systemctl is-enabled --quiet "$selected_unit" && [[ ! -f "$marker" ]]; then
    fail 'timer TCG déjà activé sans son autorisation individuelle'
  fi

  if [[ -d "$ADMIN_ROOT" ]]; then
    remote_check_path_chain "$ADMIN_ROOT"
  else
    remote_check_path_chain /usr/local/lib
  fi
  if /usr/bin/systemctl is-enabled --quiet "$selected_unit"; then tcg_enabled_before=1; fi
  if /usr/bin/systemctl is-active --quiet "$selected_unit"; then tcg_active_before=1; fi
  TCG_ENABLED_BEFORE="$tcg_enabled_before"
  TCG_ACTIVE_BEFORE="$tcg_active_before"
  MUTATION_STARTED=1
  if [[ ! -d "$ADMIN_ROOT" ]]; then
    /usr/bin/install -d -o root -g root -m 0755 "$ADMIN_ROOT"
    CREATED_DIRS+=("$ADMIN_ROOT")
  fi
  remote_install_payload runner "$runner_file" "$EXPECTED_RUNNER_SHA256" 755 '' payload_runner
  remote_install_payload service "$service_unit" "$EXPECTED_SERVICE_SHA256" 644 '' payload_service
  remote_install_payload timer "$timer_unit" "$EXPECTED_TIMER_SHA256" 644 '' payload_timer

  if [[ -e "$admin_manifest" || -L "$admin_manifest" ]]; then
    remote_check_file "$admin_manifest" 644
    [[ "$(<"$admin_manifest")" == "$(<"$admin_manifest_tmp")" ]] || fail 'manifest des dépendances administratives différent du système courant'
    /usr/bin/sha256sum --check --status "$admin_manifest" || fail 'intégrité des dépendances administratives invalide'
  else
    /usr/bin/install -o root -g root -m 0644 "$admin_manifest_tmp" "$admin_manifest"
    CREATED_FILES+=("$admin_manifest")
  fi

  : > "$payload_manifest_tmp"
  printf '%s  %s\n' "$EXPECTED_RUNNER_SHA256" "$runner_file" >> "$payload_manifest_tmp"
  printf '%s  %s\n' "$EXPECTED_SERVICE_SHA256" "$service_unit" >> "$payload_manifest_tmp"
  printf '%s  %s\n' "$EXPECTED_TIMER_SHA256" "$timer_unit" >> "$payload_manifest_tmp"
  if [[ -e "$payload_manifest" || -L "$payload_manifest" ]]; then
    remote_check_file "$payload_manifest" 644
    /usr/bin/sha256sum --check --status "$payload_manifest" || fail 'manifest d’intégrité existant invalide'
  else
    /usr/bin/install -o root -g root -m 0644 "$payload_manifest_tmp" "$payload_manifest"
    CREATED_FILES+=("$payload_manifest")
  fi

  : > "$dep_manifest_tmp"
  for tool in "${runtime_tools[@]}"; do
    printf '%s  %s\n' "$(/usr/bin/sha256sum "$tool" | /usr/bin/awk '{print $1}')" "$tool" >> "$dep_manifest_tmp"
  done
  if [[ -e "$runtime_manifest" || -L "$runtime_manifest" ]]; then
    remote_check_file "$runtime_manifest" 644
    /usr/bin/sha256sum --check --status "$runtime_manifest" || fail 'manifest runtime existant invalide'
  else
    /usr/bin/install -o root -g root -m 0644 "$dep_manifest_tmp" "$runtime_manifest"
    CREATED_FILES+=("$runtime_manifest")
  fi

  if [[ ! -d "$marker_dir" ]]; then
    /usr/bin/install -d -o root -g lunidex-deploy -m 0750 "$marker_dir"
    CREATED_DIRS+=("$marker_dir")
  fi
  if [[ ! -f "$marker" ]]; then
    local marker_tmp="$marker_dir/.tcg-sealed-sync.$$"
    printf 'enabled\n' > "$marker_tmp"
    /usr/bin/chown root:lunidex-deploy "$marker_tmp"
    /usr/bin/chmod 0640 "$marker_tmp"
    /usr/bin/mv -f "$marker_tmp" "$marker"
    CREATED_FILES+=("$marker")
  fi

  if [[ -e "$PRODUCTION_ROOT/ENABLE_PRODUCTION_CRONS" || -L "$PRODUCTION_ROOT/ENABLE_PRODUCTION_CRONS" ]]; then
    printf 'Marqueur global historique présent mais ignoré; seule l’autorisation administrative TCG est lue.\n'
  fi

  /usr/bin/systemd-analyze verify "$service_unit" "$timer_unit" || fail 'validation systemd échouée'
  /usr/bin/systemctl daemon-reload
  /usr/bin/systemctl enable --now "$selected_unit" || fail 'activation du timer systemd échouée'
  /usr/bin/systemctl is-enabled --quiet "$selected_unit" || fail 'timer TCG non enabled après activation'
  /usr/bin/systemctl is-active --quiet "$selected_unit" || fail 'timer TCG non active après activation'
  [[ "$(/usr/bin/systemctl show -p Persistent --value "$selected_unit")" == no ]] || fail 'Persistent a changé'
  local next timer_line
  next="$(/usr/bin/systemctl show -p NextElapseUSecRealtime --value "$selected_unit")"
  [[ -n "$next" && "$next" != n/a && "$next" != 0 ]] || fail 'systemd ne fournit aucune prochaine échéance'
  timer_line="$(/usr/bin/systemctl list-timers --all --no-pager --no-legend "$selected_unit")"
  [[ -n "$timer_line" ]] || fail 'timer absent de la liste des prochaines échéances'
  SUCCESS=1
  printf 'Timer activé: %s\nPersistent=false\nProchaine échéance systemd: %s\n' "$selected_unit" "$next"
  printf '%s\n' "$timer_line"
  printf 'Aucun service cron n’a été démarré manuellement. Vérifier le premier résultat naturel dans journald après cette échéance.\n'
}

CREATED_FILES=()
CREATED_DIRS=()
MUTATION_STARTED=0
SUCCESS=0
TCG_ENABLED_BEFORE=0
TCG_ACTIVE_BEFORE=0
rollback_on_exit() {
  local status="$1" path
  if [[ "$MUTATION_STARTED" == 1 && "$SUCCESS" != 1 ]]; then
    printf 'Activation incomplète; rollback des changements faits par cette tentative.\n' >&2
    if [[ "$TCG_ACTIVE_BEFORE" == 0 ]] && /usr/bin/systemctl is-active --quiet lunidex-production-cron@tcg-sealed-sync.timer; then
      /usr/bin/systemctl stop lunidex-production-cron@tcg-sealed-sync.timer || true
    fi
    if [[ "$TCG_ENABLED_BEFORE" == 0 ]] && /usr/bin/systemctl is-enabled --quiet lunidex-production-cron@tcg-sealed-sync.timer; then
      /usr/bin/systemctl disable lunidex-production-cron@tcg-sealed-sync.timer || true
    fi
    for ((index=${#CREATED_FILES[@]}-1; index>=0; index--)); do
      /usr/bin/rm -f -- "${CREATED_FILES[index]}" || true
    done
    /usr/bin/systemctl daemon-reload || true
    for ((index=${#CREATED_DIRS[@]}-1; index>=0; index--)); do
      /usr/bin/rmdir -- "${CREATED_DIRS[index]}" 2>/dev/null || true
    done
    printf 'État timer/marqueur restauré autant que possible; inspecter systemd si une commande de rollback a échoué.\n' >&2
  fi
  exit "$status"
}

local_self_test() {
  local runner service timer runner_sha service_sha timer_sha
  runner="$(payload_runner)"
  service="$(payload_service)"
  timer="$(payload_timer)"
  runner_sha="$(printf '%s' "$runner" | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}')"
  service_sha="$(printf '%s' "$service" | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}')"
  timer_sha="$(printf '%s' "$timer" | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}')"
  [[ "$runner_sha" == "$EXPECTED_RUNNER_SHA256" ]] || fail "runner payload SHA mismatch: $runner_sha"
  [[ "$service_sha" == "$EXPECTED_SERVICE_SHA256" ]] || fail "service payload SHA mismatch: $service_sha"
  [[ "$timer_sha" == "$EXPECTED_TIMER_SHA256" ]] || fail "timer payload SHA mismatch: $timer_sha"
  printf '%s\n' "$runner" | bash -n
  printf '%s\n' "$service" | /usr/bin/grep -Fqx 'WorkingDirectory=/'
  printf '%s\n' "$service" | /usr/bin/grep -Fqx 'ExecStart=/usr/local/lib/lunidex-production-crons/run-production-cron %i'
  printf '%s\n' "$timer" | /usr/bin/grep -Fqx 'OnCalendar=*-*-* 04:47:00 UTC'
  printf '%s\n' "$timer" | /usr/bin/grep -Fqx 'Persistent=false'
  printf 'Payloads vérifiés. Runner=%s Service=%s Timer=%s\n' "$runner_sha" "$service_sha" "$timer_sha"
}

main() {
  if [[ "${LUNIDEX_ADMIN_REMOTE:-0}" == 1 ]]; then
    trap 'rollback_on_exit "$?"' EXIT
    remote_main "$@"
    return 0
  fi
  if [[ "${1:-}" == --self-test ]]; then
    local_self_test
    return 0
  fi
  if [[ "${1:-}" == --audit-only ]]; then
    [[ "$#" -eq 1 ]] || fail '--audit-only n’accepte aucun argument supplémentaire'
    local_check_external_workflows
    return 0
  fi
  local_main "$@"
}

main "$@"
