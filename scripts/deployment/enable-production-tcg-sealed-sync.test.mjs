import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const enableScriptPath = path.join(repositoryRoot, 'scripts/deployment/enable-production-tcg-sealed-sync.sh');
const runnerPath = path.join(repositoryRoot, 'scripts/deployment/run-production-cron.sh');
const combinedEnablePath = path.join(repositoryRoot, 'scripts/deployment/enable-production-crons.sh');
const disablePath = path.join(repositoryRoot, 'scripts/deployment/disable-production-crons.sh');
const cronLibPath = path.join(repositoryRoot, 'scripts/deployment/production-cron-lib.sh');
const timerPath = path.join(repositoryRoot, 'deploy/systemd-production/lunidex-production-cron@tcg-sealed-sync.timer');
const metricsTimerPath = path.join(repositoryRoot, 'deploy/systemd-production/lunidex-production-cron@metrics-retention.timer');
const servicePath = path.join(repositoryRoot, 'deploy/systemd-production/lunidex-production-cron@.service');
const serviceDropInPath = path.join(repositoryRoot, 'deploy/systemd-production/lunidex-production-cron@tcg-sealed-sync.service.d/10-docker-config.conf');
const workflowPath = path.join(repositoryRoot, '.github/workflows/deploy-ovh-production.yml');
const documentationPath = path.join(repositoryRoot, 'docs/operations/enable-production-tcg-sealed-sync.md');
const bootstrapManifestPath = path.join(repositoryRoot, 'scripts/deployment/tcg-cron-bootstrap.sha256');

function read(filePath) {
  return readFileSync(filePath, 'utf8');
}

function sourceAndRun(command, args = []) {
  return spawnSync('bash', ['-c', `source "$1"; ${command}`, 'tcg-cron-test', enableScriptPath, ...args], {
    encoding: 'utf8',
    check: false,
  });
}

test('sudoers policy accepts only the exact root-owned TCG wrapper grant and validates it with visudo', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'lunidex-tcg-sudoers-'));
  const sudoersFile = path.join(directory, 'sudoers');
  const fakeVisudo = path.join(directory, 'visudo');
  const sentinel = `${sudoersFile}.visudo-called`;
  const expectedPolicy = [
    'Defaults:lunidex-deploy !setenv',
    'lunidex-deploy ALL=(root) NOPASSWD: /usr/local/sbin/lunidex-enable-production-tcg-sealed-sync ENABLE_TCG_SEALED_SYNC',
    '',
  ].join('\n');
  try {
    writeFileSync(fakeVisudo, '#!/bin/sh\nprintf called > "$2.visudo-called"\nexit 0\n', { mode: 0o700 });
    writeFileSync(sudoersFile, expectedPolicy);
    const currentOwner = spawnSync('id', ['-u'], { encoding: 'utf8' }).stdout.trim();
    const exact = sourceAndRun('require_sudoers_policy "$2" "$3" "$4"', [sudoersFile, fakeVisudo, currentOwner]);
    assert.equal(exact.status, 0, exact.stderr);
    assert.equal(readFileSync(sentinel, 'utf8'), 'called');

    rmSync(sentinel);
    writeFileSync(sudoersFile, [
      'Defaults:lunidex-deploy !setenv',
      'lunidex-deploy ALL=(ALL) NOPASSWD: ALL',
      '',
    ].join('\n'));
    const broadRule = sourceAndRun('require_sudoers_policy "$2" "$3" "$4"', [sudoersFile, fakeVisudo, currentOwner]);
    assert.equal(broadRule.status, 78);
    assert.match(broadRule.stderr, /exact TCG wrapper rule/);
    assert.doesNotMatch(broadRule.stderr, /NOPASSWD: ALL/);
    assert.equal(readFileSync(sudoersFile, 'utf8').includes('NOPASSWD: ALL'), true);
    assert.equal(existsSync(sentinel), false, 'visudo must not run when the policy text is broader than expected');

    writeFileSync(sudoersFile, `${expectedPolicy}Defaults:lunidex-deploy timestamp_timeout=0\n`);
    const extraLine = sourceAndRun('require_sudoers_policy "$2" "$3" "$4"', [sudoersFile, fakeVisudo, currentOwner]);
    assert.equal(extraLine.status, 78);
    assert.match(extraLine.stderr, /exact TCG wrapper rule/);
    assert.equal(existsSync(sentinel), false, 'additional sudoers lines must be rejected before visudo');

    writeFileSync(sudoersFile, expectedPolicy);
    writeFileSync(fakeVisudo, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
    const invalidSyntax = sourceAndRun('require_sudoers_policy "$2" "$3" "$4"', [sudoersFile, fakeVisudo, currentOwner]);
    assert.equal(invalidSyntax.status, 78);
    assert.match(invalidSyntax.stderr, /visudo validation/);

    writeFileSync(fakeVisudo, '#!/bin/sh\nprintf called > "$2.visudo-called"\nexit 0\n', { mode: 0o700 });
    rmSync(sentinel, { force: true });
    const wrongOwner = sourceAndRun('require_sudoers_policy "$2" "$3" "$4"', [sudoersFile, fakeVisudo, String(Number(currentOwner) + 1)]);
    assert.equal(wrongOwner.status, 78);
    assert.match(wrongOwner.stderr, /unexpected owner/);
    assert.equal(existsSync(sentinel), false, 'visudo must not run when its owner check fails');

    chmodSync(fakeVisudo, 0o770);
    const writableVisudo = sourceAndRun('require_sudoers_policy "$2" "$3" "$4"', [sudoersFile, fakeVisudo, currentOwner]);
    assert.equal(writableVisudo.status, 78);
    assert.match(writableVisudo.stderr, /group\/world writable/);
    assert.equal(existsSync(sentinel), false, 'visudo must not run when its file is group writable');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('Auth guard accepts only HTTP 200 and keeps provider failures visible', () => {
  const healthy = sourceAndRun('require_auth_http_200 200');
  const quotaExceeded = sourceAndRun('require_auth_http_200 402');
  const providerError = sourceAndRun('require_auth_http_200 503');

  assert.equal(healthy.status, 0, healthy.stderr);
  assert.equal(quotaExceeded.status, 78);
  assert.match(quotaExceeded.stderr, /HTTP 200.*402/);
  assert.equal(providerError.status, 78);
  assert.match(providerError.stderr, /503/);
});

test('root wrapper requires the exact one-shot confirmation', () => {
  const valid = sourceAndRun('require_confirmation ENABLE_TCG_SEALED_SYNC');
  const invalid = sourceAndRun('require_confirmation ENABLE_PRODUCTION_CRONS');
  const extraArgument = sourceAndRun('require_confirmation ENABLE_TCG_SEALED_SYNC unexpected');

  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(invalid.status, 64);
  assert.match(invalid.stderr, /exact ENABLE_TCG_SEALED_SYNC/);
  assert.equal(extraArgument.status, 64);
});

test('runtime environment validation checks presence without printing values', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'lunidex-tcg-cron-env-'));
  try {
    const publicEnv = path.join(directory, '.env');
    const runtimeEnv = path.join(directory, 'app.env');
    writeFileSync(publicEnv, 'APP_IMAGE_REF=ghcr.io/test/lunidex@sha256:abc\n');
    writeFileSync(runtimeEnv, [
      'NEON_DATABASE_URL=postgres://private-value',
      'NEON_AUTH_BASE_URL=https://auth.private-value',
      'NEON_AUTH_JWKS_URL=https://auth.private-value/jwks',
      'NEON_AUTH_COOKIE_SECRET=private-cookie-value',
      'LUNIDEX_CRON_SECRET=secret-value',
      '',
    ].join('\n'));

    const valid = sourceAndRun('require_runtime_environment "$2" "$3"', [publicEnv, runtimeEnv]);
    assert.equal(valid.status, 0, valid.stderr);
    assert.equal(valid.stdout, '');
    assert.doesNotMatch(valid.stderr, /private-value|secret-value/);

    writeFileSync(runtimeEnv, 'NEON_DATABASE_URL=postgres://private-value\nNEON_AUTH_BASE_URL=x\nNEON_AUTH_JWKS_URL=x\nNEON_AUTH_COOKIE_SECRET=x\n');
    const missingCronSecret = sourceAndRun('require_runtime_environment "$2" "$3"', [publicEnv, runtimeEnv]);
    assert.equal(missingCronSecret.status, 78);
    assert.match(missingCronSecret.stderr, /LUNIDEX_CRON_SECRET/);
    assert.doesNotMatch(missingCronSecret.stderr, /private-value|cookie-value/);

    const missingFiles = sourceAndRun('require_runtime_environment "$2" "$3"', [path.join(directory, 'missing'), runtimeEnv]);
    assert.equal(missingFiles.status, 78);
    assert.match(missingFiles.stderr, /environment files are missing/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('running production image must exactly match a valid immutable APP_IMAGE_REF without disclosing either value', () => {
  const image = `ghcr.io/teefloo/lunidex@sha256:${'a'.repeat(64)}`;
  const matches = sourceAndRun('require_running_image_matches "$2" "$3"', [image, image]);
  const mismatch = sourceAndRun('require_running_image_matches "$2" "$3"', [image, `ghcr.io/teefloo/lunidex@sha256:${'b'.repeat(64)}`]);
  const mutable = sourceAndRun('require_running_image_matches "$2" "$3"', ['ghcr.io/teefloo/lunidex:latest', 'ghcr.io/teefloo/lunidex:latest']);

  assert.equal(matches.status, 0, matches.stderr);
  assert.equal(mismatch.status, 78);
  assert.equal(mutable.status, 78);
  assert.doesNotMatch(mismatch.stderr, /a{20}|b{20}/);
  assert.doesNotMatch(mutable.stderr, /latest/);
});

test('legacy scheduler marker is mandatory, root-owned, and not writable by other users', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'lunidex-tcg-cron-legacy-'));
  const marker = path.join(directory, 'LEGACY_SCHEDULES_DISABLED');
  try {
    const absent = sourceAndRun('require_legacy_schedules_disabled "$2" "$(id -u)"', [marker]);
    assert.equal(absent.status, 78);
    assert.match(absent.stderr, /marker is missing/);

    writeFileSync(marker, '');
    chmodSync(marker, 0o600);
    const present = sourceAndRun('require_legacy_schedules_disabled "$2" "$(id -u)"', [marker]);
    assert.equal(present.status, 0, present.stderr);

    chmodSync(marker, 0o622);
    const writable = sourceAndRun('require_legacy_schedules_disabled "$2" "$(id -u)"', [marker]);
    assert.equal(writable.status, 78);
    assert.match(writable.stderr, /must not be group\/world writable/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('privileged paths require the expected owner, safe modes, real path type, and executable wrapper', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'lunidex-tcg-cron-root-path-'));
  const nestedDirectory = path.join(directory, 'sbin');
  const wrapper = path.join(nestedDirectory, 'enable-cron');
  const owner = spawnSync('id', ['-u'], { encoding: 'utf8' }).stdout.trim();
  try {
    mkdirSync(nestedDirectory, { mode: 0o700 });
    writeFileSync(wrapper, '#!/bin/sh\nexit 0\n', { mode: 0o700 });

    const secureDirectory = sourceAndRun('require_root_owned_secure_path "$2" directory "$(id -u)"', [nestedDirectory]);
    const secureExecutable = sourceAndRun('require_root_owned_secure_path "$2" file "$(id -u)" yes', [wrapper]);
    const wrongOwner = sourceAndRun('require_root_owned_secure_path "$2" file "$3"', [wrapper, String(Number(owner) + 1)]);
    assert.equal(secureDirectory.status, 0, secureDirectory.stderr);
    assert.equal(secureExecutable.status, 0, secureExecutable.stderr);
    assert.equal(wrongOwner.status, 78);
    assert.match(wrongOwner.stderr, /unexpected owner/);

    chmodSync(nestedDirectory, 0o777);
    const writableDirectory = sourceAndRun('require_root_owned_secure_path "$2" directory "$(id -u)"', [nestedDirectory]);
    assert.equal(writableDirectory.status, 78);
    assert.match(writableDirectory.stderr, /group\/world writable/);
    chmodSync(nestedDirectory, 0o700);

    chmodSync(wrapper, 0o720);
    const writableWrapper = sourceAndRun('require_root_owned_secure_path "$2" file "$(id -u)" yes', [wrapper]);
    assert.equal(writableWrapper.status, 78);
    assert.match(writableWrapper.stderr, /group\/world writable/);
    chmodSync(wrapper, 0o600);
    const nonExecutable = sourceAndRun('require_root_owned_secure_path "$2" file "$(id -u)" yes', [wrapper]);
    assert.equal(nonExecutable.status, 78);
    assert.match(nonExecutable.stderr, /not executable/);

    const symlink = path.join(directory, 'wrapper-link');
    symlinkSync(wrapper, symlink);
    const unsafeSymlink = sourceAndRun('require_root_owned_secure_path "$2" file "$(id -u)"', [symlink]);
    assert.equal(unsafeSymlink.status, 78);
    assert.match(unsafeSymlink.stderr, /missing or unsafe/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('TCG marker creation is idempotent and rejects symlinks or unsafe existing files', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'lunidex-tcg-cron-marker-'));
  const marker = path.join(directory, 'cron-enabled', 'tcg-sealed-sync');
  const owner = spawnSync('id', ['-un'], { encoding: 'utf8' }).stdout.trim();
  const group = spawnSync('id', ['-gn'], { encoding: 'utf8' }).stdout.trim();
  try {
    const first = sourceAndRun('ensure_marker_file "$2" "$3" "$4"', [marker, owner, group]);
    assert.equal(first.status, 0, first.stderr);
    assert.equal(readFileSync(marker, 'utf8'), 'enabled\n');
    const firstInode = statSync(marker).ino;

    const second = sourceAndRun('ensure_marker_file "$2" "$3" "$4"', [marker, owner, group]);
    assert.equal(second.status, 0, second.stderr);
    const secondInode = statSync(marker).ino;
    assert.equal(secondInode, firstInode, 'an existing valid marker must not be rewritten');

    chmodSync(marker, 0o622);
    const unsafePermissions = sourceAndRun('ensure_marker_file "$2" "$3" "$4"', [marker, owner, group]);
    assert.equal(unsafePermissions.status, 78);
    assert.match(unsafePermissions.stderr, /unexpected ownership, permissions, or content/);

    rmSync(marker);
    const symlinkTarget = path.join(directory, 'target');
    writeFileSync(symlinkTarget, 'leave unchanged\n');
    const symlink = path.join(directory, 'cron-enabled', 'tcg-sealed-sync');
    symlinkSync(symlinkTarget, symlink);
    const unsafeSymlink = sourceAndRun('ensure_marker_file "$2" "$3" "$4"', [symlink, owner, group]);
    assert.equal(unsafeSymlink.status, 78);
    assert.equal(readFileSync(symlinkTarget, 'utf8'), 'leave unchanged\n');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('root enabler checks health and one read-only database query before enabling only the TCG timer', () => {
  const script = read(enableScriptPath);
  const enableInvocation = script.match(/systemctl enable --now[^\n]*/g) ?? [];

  assert.match(script, /\[\[ "\$EUID" -ne 0 \]\]/);
  assert.match(script, /^#!\/usr\/bin\/bash/m);
  assert.doesNotMatch(script, /^#!\/usr\/bin\/env\s+bash/m);
  const privilegedPath = script.match(/^  PATH=(.*)$/m)?.[1];
  assert.deepEqual(privilegedPath?.split(':'), ['/usr/sbin', '/usr/bin']);
  assert.match(script, /readonly ROOT_WRAPPER=\/usr\/local\/sbin\/lunidex-enable-production-tcg-sealed-sync/);
  assert.match(script, /require_root_owned_secure_path \/usr\/bin directory 0/);
  assert.match(script, /require_root_owned_secure_path \/usr\/sbin directory 0/);
  assert.match(script, /require_root_owned_secure_path \/usr directory 0/);
  assert.match(script, /require_root_owned_secure_path \/usr\/local directory 0/);
  assert.match(script, /require_root_owned_secure_path \/usr\/local\/bin directory 0/);
  assert.match(script, /require_root_owned_secure_path \/usr\/local\/sbin directory 0/);
  assert.match(script, /require_root_owned_secure_path "\$ROOT_WRAPPER" file 0 yes/);
  assert.match(script, /readonly SUDOERS_DIRECTORY=\/etc\/sudoers\.d/);
  assert.match(script, /readonly SUDOERS_FILE=\/etc\/sudoers\.d\/lunidex-production-tcg-sealed-sync/);
  assert.match(script, /require_root_owned_secure_path \/etc directory 0/);
  assert.match(script, /require_root_owned_secure_path "\$SUDOERS_DIRECTORY" directory 0/);
  assert.match(script, /require_root_owned_secure_path "\$SUDOERS_FILE" file 0/);
  assert.match(script, /require_root_owned_secure_path \/etc\/systemd directory 0/);
  assert.match(script, /require_root_owned_secure_path \/etc\/systemd\/system directory 0/);
  assert.match(script, /stat_mode "\$SUDOERS_FILE"\)" == '440'/);
  assert.match(script, /require_sudoers_policy "\$SUDOERS_FILE" \/usr\/sbin\/visudo/);
  assert.match(script, /require_root_owned_secure_path "\$visudo_path" file "\$expected_visudo_owner" yes/);
  assert.match(script, /lunidex-deploy ALL=\(root\) NOPASSWD: \/usr\/local\/sbin\/lunidex-enable-production-tcg-sealed-sync ENABLE_TCG_SEALED_SYNC/);
  assert.match(script, /\/usr\/sbin\/visudo/);
  assert.match(script, /\[\[ "\$0" != "\$ROOT_WRAPPER" \]\]/);
  assert.match(script, /ENABLE_TCG_SEALED_SYNC/);
  assert.match(script, /LEGACY_SCHEDULES_DISABLED/);
  assert.match(script, /METRICS_MARKER/);
  assert.match(script, /METRICS_TIMER/);
  assert.match(script, /readonly TCG_MARKER="\$CRON_ENABLED_DIRECTORY\/tcg-sealed-sync"/);
  assert.doesNotMatch(script, /ENABLE_PRODUCTION_CRON_(?:METRICS_RETENTION|TCG_SEALED_SYNC)/);
  assert.match(script, /require_legacy_schedules_disabled "\$ROOT\/LEGACY_SCHEDULES_DISABLED"/);
  assert.doesNotMatch(script, /install[^\n]*LEGACY_SCHEDULES_DISABLED|rm[^\n]*LEGACY_MARKER/);
  assert.match(script, /lunidex-cron@metrics-retention\.timer/);
  assert.match(script, /lunidex-cron@tcg-sealed-sync\.timer/);
  assert.match(script, /lunidex-production-cron@metrics-retention\.timer/);
  assert.match(script, /api\/auth\/get-session/);
  assert.match(script, /require_auth_http_200 "\$auth_status"/);
  assert.match(script, /row\?\.connectivity_check !== 1/);
  assert.match(script, /SELECT 1 AS connectivity_check/);
  assert.match(script, /\{\{\.Config\.Image\}\}/);
  assert.match(script, /require_running_image_matches "\$expected_image_ref" "\$running_image_ref"/);
  assert.doesNotMatch(script, /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b/i);
  assert.equal(enableInvocation.length, 1);
  assert.match(enableInvocation[0], /systemctl enable --now "\$TCG_TIMER"/);
  assert.match(script, /Persistent=false/);
  assert.doesNotMatch(script, /cat .*app\.env|printenv|env \|/);
  assert.doesNotMatch(script, /(?:^|\s)(?:source|\.)\s+.*\$ROOT/);
  assert.doesNotMatch(script, /\bbash\s+.*\$ROOT/);
});

test('cron runner and master library keep per-job authorization; the TCG-only path cannot authorize metrics retention', () => {
  const runner = read(runnerPath);
  const cronLibrary = read(cronLibPath);
  const dedicatedEnable = read(enableScriptPath);
  const combinedEnable = read(combinedEnablePath);
  const disable = read(disablePath);

  assert.match(runner, /production_cron_is_authorized \/opt\/lunidex-production "\$job"/);
  assert.match(cronLibrary, /cron-enabled\/%s/);
  assert.match(cronLibrary, /metrics-retention\|tcg-sealed-sync/);
  assert.match(dedicatedEnable, /readonly TCG_MARKER="\$CRON_ENABLED_DIRECTORY\/tcg-sealed-sync"/);
  assert.doesNotMatch(dedicatedEnable, /ensure_marker_file "\$METRICS_MARKER"/);
  assert.match(dedicatedEnable, /\$METRICS_MARKER/);
  assert.match(combinedEnable, /production_cron_enable_jobs/);
  assert.match(disable, /production_cron_disable_jobs/);
});

test('cron runner logs only request duration and whitelisted numeric sealed-sync counters', () => {
  const runner = read(runnerPath);

  assert.match(runner, /performance\.now\(\)/);
  assert.match(runner, /duration_ms=/);
  assert.match(runner, /sync\?\.catalogue_count/);
  assert.match(runner, /sync\?\.guide_count/);
  assert.match(runner, /sync\?\.matched/);
  assert.match(runner, /Number\.isSafeInteger\(value\) && value >= 0/);
  assert.match(runner, /catalogue_products=/);
  assert.match(runner, /price_guide_entries=/);
  assert.match(runner, /matched_products=/);
  assert.doesNotMatch(runner, /console\.log\([^\n]*(?:JSON\.stringify|payload|runId|sha256|token|secret)/i);
  assert.doesNotMatch(runner, /catalogue_sha256|price_sha256|runId/);
});

test('existing master cron dispatch invokes only the root-owned TCG wrapper and preserves protections', () => {
  const workflow = yaml.load(read(workflowPath));
  const dispatch = workflow.on.workflow_dispatch.inputs;
  const job = workflow.jobs.enable_production_crons;
  const steps = job.steps;
  const commands = steps.map((step) => step.run ?? '').join('\n');

  assert.equal(dispatch.activate_tcg_sealed_sync.required, true);
  assert.equal(dispatch.activate_tcg_sealed_sync.default, false);
  assert.equal(dispatch.cron_confirmation.required, false);
  assert.equal(job.environment, 'ovh-production');
  assert.equal(job.permissions.contents, 'read');
  assert.match(job.if, /workflow_dispatch/);
  assert.match(job.if, /inputs\.activate_tcg_sealed_sync/);
  const validation = steps.find((step) => step.name === 'Validate exact production cron selection and confirmation');
  assert.ok(validation);
  assert.equal(validation.env.ACTIVATE_TCG_SEALED_SYNC, '${{ inputs.activate_tcg_sealed_sync }}');
  assert.equal(validation.env.CRON_CONFIRMATION, '${{ inputs.cron_confirmation }}');
  assert.match(validation.run, /validate-production-cron-activation\.sh tcg-sealed-sync/);
  assert.match(commands, /StrictHostKeyChecking=yes/);
  assert.match(commands, /ssh-keygen -F/);
  assert.match(commands, /sudo -n \/usr\/local\/sbin\/lunidex-enable-production-tcg-sealed-sync ENABLE_TCG_SEALED_SYNC/);
  assert.doesNotMatch(commands, /sudo -n true|sudo -n bash|sudo bash|sudo systemctl/);
  assert.doesNotMatch(commands, /scp .*scripts\/deployment\/enable-production-crons\.sh/);
  assert.doesNotMatch(commands, /\/opt\/lunidex-production.*bash/);
  assert.doesNotMatch(commands, /metrics-retention/);
  assert.match(read(workflowPath), /OVH_PRODUCTION_DEPLOY_SSH_KEY/);
  assert.doesNotMatch(read(workflowPath), /echo .*OVH_PRODUCTION_DEPLOY_SSH_KEY/);
  assert.match(steps.find((step) => step.uses === 'actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683').with.ref, /refs\/heads\/master/);
});

test('installed timer is UTC 04:47 with Persistent=false and setup preserves environment approval', () => {
  const workflow = yaml.load(read(workflowPath));
  const dispatchDocs = read(documentationPath);

  assert.match(read(timerPath), /OnCalendar=\*-\*-\* 04:47:00 UTC/);
  assert.match(read(timerPath), /Persistent=false/);
  assert.match(read(servicePath), /User=lunidex-deploy/);
  assert.match(read(servicePath), /NoNewPrivileges=true/);
  assert.match(read(servicePath), /^ProtectSystem=strict$/m);
  assert.match(read(servicePath), /^ProtectHome=(?:yes|true)$/m);
  assert.equal(read(serviceDropInPath), '[Service]\nEnvironment=DOCKER_CONFIG=/run/lunidex-cron\n');
  assert.match(read(metricsTimerPath), /Persistent=false/);
  assert.match(read(documentationPath), /ovh-production/);
  assert.match(read(documentationPath), /NOPASSWD: \/usr\/local\/sbin\/lunidex-enable-production-tcg-sealed-sync ENABLE_TCG_SEALED_SYNC/);
  assert.match(read(documentationPath), /Deploy OVH production/);
  assert.doesNotMatch(read(documentationPath), /NOPASSWD: ALL/);
  assert.match(workflow.jobs.deploy.if, /inputs\.activate_tcg_sealed_sync != true/);
  assert.match(dispatchDocs, /production_commit.*SHA courant de `master`/);
  assert.match(dispatchDocs, /confirmation.*`DEPLOY_OVH_PRODUCTION`/);
  assert.match(dispatchDocs, /`deployment_mode=preflight`/);
  assert.match(dispatchDocs, /`heap_sampling_diagnostic=false`/);
  assert.match(dispatchDocs, /seul `enable_production_crons` peut s'exécuter/);
});

test('production deployment recursively stages the sealed-sync systemd drop-in without starting timers', () => {
  const workflow = yaml.load(read(workflowPath));
  const deploySteps = workflow.jobs.deploy.steps;
  const transfer = deploySteps.find((step) => step.name === 'Transfer isolated production files and environment');

  assert.ok(transfer);
  assert.match(transfer.run, /scp -r [^\n]*deploy\/systemd-production\/\*[^\n]*\/opt\/lunidex-production\/deploy\/systemd-production\//);
  assert.doesNotMatch(transfer.run, /systemctl\s+(?:enable|start|restart)\s+.*tcg-sealed-sync/);
});

test('root bootstrap assets match the committed SHA256 manifest and private checkout instructions', () => {
  const checksum = spawnSync('shasum', ['-a', '256', '-c', bootstrapManifestPath], {
    cwd: repositoryRoot,
    encoding: 'utf8',
  });
  const documentation = read(documentationPath);
  const manifestHash = createHash('sha256').update(read(bootstrapManifestPath)).digest('hex');

  assert.equal(checksum.status, 0, checksum.stdout + checksum.stderr);
  assert.match(documentation, /git@github\.com:teefloo\/Lunidex\.git/);
  assert.match(documentation, /git checkout MERGE_SHA/);
  assert.match(documentation, /sha256sum --check/);
  assert.match(read(bootstrapManifestPath), /deploy\/systemd-production\/lunidex-production-cron@tcg-sealed-sync\.service\.d\/10-docker-config\.conf/);
  assert.match(documentation, /10-docker-config\.conf/);
  assert.match(documentation, /DOCKER_CONFIG=\/run\/lunidex-cron/);
  assert.match(documentation, /ProtectSystem=strict/);
  assert.match(documentation, /ProtectHome=(?:yes|true)/);
  assert.match(documentation, new RegExp(manifestHash));
  assert.match(documentation, /authenticated GitHub access|accès au dépôt privé GitHub/);
  assert.doesNotMatch(documentation, /raw\.githubusercontent\.com/);
});
