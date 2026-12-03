import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { validateRenderedCompose } from './validate-compose-runtime-contract.mjs';
import { resolveCandidateImageRef } from './resolve-candidate-image-ref.mjs';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflowPath = path.join(repositoryRoot, '.github/workflows/deploy-ovh-production.yml');
const composePath = path.join(repositoryRoot, 'compose.production.yaml');
const deployPath = path.join(repositoryRoot, 'scripts/deployment/deploy-production.sh');
const rollbackPath = path.join(repositoryRoot, 'scripts/deployment/rollback-production.sh');
const appHealthPath = path.join(repositoryRoot, 'scripts/deployment/healthcheck-production.sh');
const authProbePath = path.join(repositoryRoot, 'scripts/deployment/check-neon-production.sh');
const isolatedValidatorPath = path.join(repositoryRoot, 'scripts/deployment/validate-image-isolated.sh');
const composeContractValidatorPath = path.join(repositoryRoot, 'scripts/deployment/validate-compose-runtime-contract.mjs');
const currentMasterCheckPath = path.join(repositoryRoot, 'scripts/deployment/check-current-master-sha.sh');
const rollbackCandidatesPath = path.join(repositoryRoot, 'scripts/deployment/rollback-candidates.sh');
const cronActivationValidationPath = path.join(repositoryRoot, 'scripts/deployment/validate-production-cron-activation.sh');
const rollbackCommit = 'd0f5e1af2cf95dd43eb046069c0d37f0a2add93e';
const rollbackImageRef = 'ghcr.io/teefloo/lunidex@sha256:9ca8f66d0b5f79a984358d12fe1c382319df7364388ec2d5df78fe3c5afc318a';

function read(filePath) {
  return readFileSync(filePath, 'utf8');
}

function stepByName(steps, name) {
  const step = steps.find((item) => item.name === name);
  assert.ok(step, `missing workflow step: ${name}`);
  return step;
}

function runAuthProbe({ mode = 'provider', value = 'https://ep-test.neonauth.eu-central-1.aws.neon.tech/neondb/auth', status = '200', body = 'null' } = {}) {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'lunidex-auth-probe-test-'));
  try {
    const fakeCurl = path.join(tempDir, 'curl');
    writeFileSync(fakeCurl, [
      '#!/bin/sh',
      'set -eu',
      'output=',
      'while [ "$#" -gt 0 ]; do',
      '  case "$1" in',
      '    --output) output=$2; shift 2 ;;',
      '    --write-out) shift 2 ;;',
      '    *) shift ;;',
      '  esac',
      'done',
      '[ -n "$output" ]',
      'printf %s "$PROBE_HTTP_BODY" > "$output"',
      'printf %s "$PROBE_HTTP_STATUS"',
      '',
    ].join('\n'), { mode: 0o700 });
    chmodSync(fakeCurl, 0o700);
    return spawnSync('bash', [authProbePath, mode, value], {
      cwd: tempDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${tempDir}:${process.env.PATH ?? ''}`,
        PROBE_HTTP_STATUS: status,
        PROBE_HTTP_BODY: body,
      },
    });
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

test('Compose, deploy, and manual rollback use immutable digest references', () => {
  const compose = read(composePath);
  const deploy = read(deployPath);
  const rollback = read(rollbackPath);
  const workflow = read(workflowPath);

  assert.match(compose, /image:\s+\$\{APP_IMAGE_REF:\?Set APP_IMAGE_REF to a digest-pinned GHCR image reference\}/);
  assert.doesNotMatch(compose, /APP_IMAGE_TAG/);
  assert.match(deploy, /readonly rollback_image_ref='ghcr\.io\/teefloo\/lunidex@sha256:[0-9a-f]{64}'/);
  assert.match(rollback, /rollback_mode='manual'/);
  assert.match(rollback, /--last-stable\) rollback_mode='last-stable'/);
  assert.match(rollback, /readonly rollback_image_ref='ghcr\.io\/teefloo\/lunidex@sha256:[0-9a-f]{64}'/);
  assert.match(workflow, new RegExp(rollbackCommit));
  assert.match(workflow, new RegExp(rollbackImageRef.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(workflow, /ace4b8|Dockerfile\.rollback-baseline/);
  assert.doesNotMatch(read(path.join(repositoryRoot, 'scripts/deployment/rehearse-rollback-production.sh')), /ace4b8/);
});

test('candidate and rollback images are verified in isolated no-network containers', () => {
  const validator = read(isolatedValidatorPath);
  const workflow = read(workflowPath);

  assert.match(validator, /docker pull --platform linux\/amd64/);
  assert.match(validator, /org\.opencontainers\.image\.revision/);
  assert.match(validator, /docker compose[\s\S]*config --format json/);
  assert.match(validator, /validate-compose-runtime-contract\.mjs/);
  assert.match(validator, /docker run --detach[\s\S]*--network none[\s\S]*--read-only[\s\S]*--memory 2176m/);
  assert.match(workflow, /Verify the pinned d0f5 rollback image in isolation/);
  assert.match(workflow, /Validate the candidate Compose contract and app health in isolation/);
  assert.match(workflow, /containerimage\.digest/);
  assert.match(workflow, /image_ref=%s/);
  assert.match(validator, /docker exec[\s\S]*api\/healthz/);
});

test('reused candidate digests resolve only to immutable Lunidex GHCR image references', () => {
  const digest = 'sha256:' + 'a'.repeat(64);
  assert.equal(resolveCandidateImageRef(digest), `ghcr.io/teefloo/lunidex@${digest}`);
  assert.equal(
    resolveCandidateImageRef('sha256:aec1231996e4ebcfac433d187bade59440272988d50918b2035ac166596f0091'),
    'ghcr.io/teefloo/lunidex@sha256:aec1231996e4ebcfac433d187bade59440272988d50918b2035ac166596f0091',
  );

  for (const malformed of [
    '',
    'sha256:abc',
    'sha256:' + 'A'.repeat(64),
    `ghcr.io/other/image@${digest}`,
    `ghcr.io/teefloo/lunidex:latest`,
  ]) {
    assert.throws(() => resolveCandidateImageRef(malformed), /lowercase sha256 digest/);
  }
});

test('reused digest skips only image build and preserves SHA, platform, and health checks', () => {
  const workflow = yaml.load(read(workflowPath));
  const steps = workflow.jobs.deploy.steps;
  const digestInput = workflow.on.workflow_dispatch.inputs.candidate_image_digest;
  const guard = stepByName(steps, 'Guard the production branch and commit');
  const reuse = stepByName(steps, 'Reuse the supplied immutable candidate image digest');
  const build = stepByName(steps, 'Build and publish the candidate image');
  const sourceHistory = stepByName(steps, 'Verify the image source commit belongs to selected master');
  const validator = read(isolatedValidatorPath);
  const validate = stepByName(steps, 'Validate the candidate Compose contract and app health in isolation');
  const deploy = stepByName(steps, 'Deploy the production image by immutable digest');
  const report = stepByName(steps, 'Report isolated preflight boundary');
  const selectedImageRef = /steps\.reused_candidate_image\.outputs\.image_ref \|\| steps\.candidate_image\.outputs\.image_ref/;

  assert.equal(digestInput.required, false);
  assert.equal(digestInput.default, '');
  assert.equal(digestInput.type, 'string');
  assert.match(guard.run, /CANDIDATE_IMAGE_DIGEST.*\^sha256:\[0-9a-f\]\{64\}\$/);
  assert.match(reuse.if, /candidate_image_digest != ''/);
  assert.match(reuse.run, /resolve-candidate-image-ref\.mjs/);
  assert.match(build.if, /candidate_image_digest == ''/);
  assert.match(build.run, /docker buildx build[\s\S]*--push/);
  assert.match(validate.env.IMAGE_REF, selectedImageRef);
  assert.match(deploy.env.IMAGE_REF, selectedImageRef);
  assert.match(report.env.IMAGE_REF, selectedImageRef);
  assert.match(report.run, /candidate was reused; no image build or publication was performed/);
  assert.match(report.run, /candidate image was built and published to GHCR/);
  assert.match(sourceHistory.run, /git merge-base --is-ancestor "\$PRODUCTION_COMMIT" "\$GITHUB_SHA"/);
  assert.match(guard.run, /-z "\$CANDIDATE_IMAGE_DIGEST" && "\$PRODUCTION_COMMIT" != "\$GITHUB_SHA"/);
  assert.match(validator, /docker pull --platform linux\/amd64/);
  assert.match(validator, /\[\[ "\$revision" != "\$expected_revision"/);
  assert.match(validator, /api\/healthz/);
});

test('Compose runtime contract accepts equivalent normalized and source resource forms', () => {
  const expectedImage = 'ghcr.io/teefloo/lunidex@sha256:' + 'a'.repeat(64);
  const unnormalized = validateRenderedCompose({
    services: { app: { image: expectedImage, mem_limit: '2176m', cpus: '1.0' } },
  }, expectedImage);
  const normalized = validateRenderedCompose({
    services: { app: { image: expectedImage, mem_limit: '2281701376', cpus: 1 } },
  }, expectedImage);

  assert.equal(unnormalized.ok, true);
  assert.equal(unnormalized.actual.mem_limit_bytes, '2281701376');
  assert.equal(normalized.ok, true);
  assert.equal(normalized.actual.mem_limit_bytes, '2281701376');
});

test('Compose runtime contract rejects effective resource changes and image mismatches', () => {
  const expectedImage = 'ghcr.io/teefloo/lunidex@sha256:' + 'a'.repeat(64);
  const changedMemory = validateRenderedCompose({
    services: { app: { image: expectedImage, mem_limit: '2281701377', cpus: 1 } },
  }, expectedImage);
  const changedCpus = validateRenderedCompose({
    services: { app: { image: expectedImage, mem_limit: 2281701376, cpus: 1.01 } },
  }, expectedImage);
  const changedImage = validateRenderedCompose({
    services: { app: { image: 'ghcr.io/teefloo/lunidex:latest', mem_limit: '2176m', cpus: 1 } },
  }, expectedImage);

  assert.equal(changedMemory.ok, false);
  assert.equal(changedCpus.ok, false);
  assert.equal(changedImage.ok, false);
});

test('Compose contract failure reports the rendered image and resource values', () => {
  const expectedImage = 'ghcr.io/teefloo/lunidex@sha256:' + 'a'.repeat(64);
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'lunidex-compose-contract-test-'));
  const renderedPath = path.join(tempDir, 'rendered.json');
  try {
    writeFileSync(renderedPath, JSON.stringify({
      services: { app: { image: expectedImage, mem_limit: '2281701377', cpus: 1.5 } },
    }));
    const result = spawnSync('node', [composeContractValidatorPath, renderedPath, expectedImage], {
      cwd: repositoryRoot,
      encoding: 'utf8',
    });

    assert.equal(result.status, 78);
    assert.match(result.stderr, /image="ghcr\.io\/teefloo\/lunidex@sha256:/);
    assert.match(result.stderr, /mem_limit="2281701377" mem_limit_bytes=2281701377/);
    assert.match(result.stderr, /cpus=1\.5/);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('private rollback image authentication happens before the first GHCR pull', () => {
  const parsed = yaml.load(read(workflowPath));
  const steps = parsed.jobs.deploy.steps;
  const authIndex = steps.findIndex((step) => step.name === 'Authenticate to GHCR before pulling the private rollback image');
  const rollbackIndex = steps.findIndex((step) => step.name === 'Verify the pinned d0f5 rollback image in isolation');
  const candidateIndex = steps.findIndex((step) => step.name === 'Build and publish the candidate image');
  const auth = stepByName(steps, 'Authenticate to GHCR before pulling the private rollback image');

  assert.ok(authIndex >= 0 && authIndex < rollbackIndex && rollbackIndex < candidateIndex);
  assert.match(auth.env.GHCR_TOKEN, /secrets\.GITHUB_TOKEN/);
  assert.match(auth.run, /docker login ghcr\.io --username .* --password-stdin/);
  assert.equal(parsed.jobs.deploy.permissions.packages, 'write');
});

test('preflight performs no SSH or production file/container mutation', () => {
  const workflow = yaml.load(read(workflowPath));
  const steps = workflow.jobs.deploy.steps;
  const sideEffectPatterns = /\bssh\s+(?:-|["'])|\bscp\s+(?:-|["'])|OVH_PRODUCTION_DEPLOY_SSH_KEY|\/opt\/lunidex-production|docker (?:stop|compose (?:pull|up)|image prune)/i;

  for (const step of steps) {
    const searchable = `${step.run ?? ''}\n${JSON.stringify(step.env ?? {})}`;
    if (sideEffectPatterns.test(searchable)) {
      assert.match(step.if ?? '', /env\.DEPLOYMENT_MODE == 'deploy'/, `${step.name} must be deploy-only`);
    }
  }

  assert.match(stepByName(steps, 'Prepare the server-only production environment').if, /env\.DEPLOYMENT_MODE == 'deploy'/);
  assert.match(stepByName(steps, 'Configure the separate production SSH connection').if, /env\.DEPLOYMENT_MODE == 'deploy'/);
  assert.match(stepByName(steps, 'Report isolated preflight boundary').if, /env\.DEPLOYMENT_MODE == 'preflight'/);
  assert.match(stepByName(steps, 'Report isolated preflight boundary').run, /No SSH key was configured/);
});

test('server-only production settings stay on the deploy job and remain absent from logs', () => {
  const workflow = yaml.load(read(workflowPath));
  const prepare = stepByName(workflow.jobs.deploy.steps, 'Prepare the server-only production environment');
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'lunidex-production-env-test-'));
  const sentinels = ['postgres://unit-test.invalid/unused', 'cookie-secret-sentinel'];
  try {
    const result = spawnSync('bash', ['-c', prepare.run], {
      cwd: tempDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        RUNNER_TEMP: tempDir,
        NEON_DATABASE_URL: sentinels[0],
        NEON_AUTH_BASE_URL: 'https://auth.example.invalid',
        NEON_AUTH_JWKS_URL: 'https://auth.example.invalid/jwks',
        NEON_AUTH_COOKIE_SECRET: sentinels[1],
        LUNIDEX_CRON_SECRET: 'cron-secret-sentinel',
        LUNIDEX_VAPID_PRIVATE_KEY: '',
        LUNIDEX_VAPID_SUBJECT: '',
        RESEND_API_KEY: '',
        CONTACT_TO_EMAIL: '',
        CONTACT_FROM_EMAIL: '',
        HEAP_SAMPLING_DIAGNOSTIC: 'false',
      },
    });
    const appEnvPath = path.join(tempDir, 'lunidex-production-app.env');
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(appEnvPath));
    const contents = read(appEnvPath);
    assert.match(contents, /^NEON_DATABASE_URL=postgres:\/\/unit-test\.invalid\/unused$/m);
    assert.match(contents, /^NEON_AUTH_BASE_URL=https:\/\/auth\.example\.invalid$/m);
    assert.match(contents, /^NEON_AUTH_JWKS_URL=https:\/\/auth\.example\.invalid\/jwks$/m);
    assert.match(contents, /^NEON_AUTH_COOKIE_SECRET=cookie-secret-sentinel$/m);
    assert.doesNotMatch(contents, /LUNIDEX_CU_TELEMETRY_/);
    assert.doesNotMatch(result.stdout + result.stderr, /unit-test\.invalid|secret-sentinel/);
    assert.equal(statSync(appEnvPath).mode & 0o777, 0o600);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('temporary telemetry is disabled by default and generated at deploy time immediately before app replacement', () => {
  const workflow = yaml.load(read(workflowPath));
  const prepare = stepByName(workflow.jobs.deploy.steps, 'Prepare the server-only production environment');
  const deployStep = stepByName(workflow.jobs.deploy.steps, 'Deploy the production image by immutable digest');
  const caddyCompose = read(path.join(repositoryRoot, 'compose.yaml'));
  const setWindow = read(path.join(repositoryRoot, 'scripts/deployment/set-neon-cu-telemetry-window.sh'));
  const input = workflow.on.workflow_dispatch.inputs.telemetry_window_hours;
  assert.equal(input.default, '0');
  assert.deepEqual(input.options, ['0', '48']);
  assert.match(workflow.jobs.deploy.env.TELEMETRY_WINDOW_HOURS, /workflow_run.*LUNIDEX_CU_TELEMETRY_AUTO_WINDOW_HOURS.*'0'/);
  assert.doesNotMatch(prepare.run, /LUNIDEX_CU_TELEMETRY_(?:ENABLED|STARTED_AT|EXPIRES_AT)/);
  assert.doesNotMatch(JSON.stringify(prepare.env), /LUNIDEX_CU_TELEMETRY_/);
  assert.match(deployStep.env.TELEMETRY_WINDOW_HOURS, /env\.TELEMETRY_WINDOW_HOURS/);
  assert.match(stepByName(workflow.jobs.deploy.steps, 'Guard the production branch and commit').run,
    /TELEMETRY_WINDOW_HOURS.*'0'.*'48'/);
  assert.match(deployStep.run, /bash \/opt\/lunidex-production\/scripts\/deployment\/deploy-production\.sh .*'\$TELEMETRY_WINDOW_HOURS'/);
  const deployScript = read(deployPath);
  const helperCall = deployScript.indexOf('set-neon-cu-telemetry-window.sh');
  const appReplacement = deployScript.indexOf('docker compose -f compose.production.yaml up -d --no-deps app', helperCall);
  assert.ok(helperCall >= 0 && helperCall < appReplacement);
  assert.match(deployScript, /set-neon-cu-telemetry-window\.sh "\$telemetry_window_hours" app\.env/);
  assert.match(workflow.jobs.deploy.steps.find((step) => step.name === 'Transfer isolated production files and environment').run,
    /set-neon-cu-telemetry-window\.sh/);
  assert.doesNotMatch(setWindow, /echo.*\$NEON_DATABASE_URL|printf.*\$NEON_DATABASE_URL/);
  assert.match(caddyCompose, /LUNIDEX_CU_TELEMETRY_ENABLED: \$\{LUNIDEX_CU_TELEMETRY_ENABLED:-false\}/);
  assert.match(caddyCompose, /LUNIDEX_CU_TELEMETRY_STARTED_AT: \$\{LUNIDEX_CU_TELEMETRY_STARTED_AT:-0\}/);
  assert.match(caddyCompose, /LUNIDEX_CU_TELEMETRY_EXPIRES_AT: \$\{LUNIDEX_CU_TELEMETRY_EXPIRES_AT:-0\}/);
});

test('production dispatch requires master and explicit confirmation; image source must belong to master', () => {
  const workflow = yaml.load(read(workflowPath));
  const inputs = workflow.on.workflow_dispatch.inputs;
  const job = workflow.jobs.deploy;
  const guard = stepByName(job.steps, 'Guard the production branch and commit');
  const checkout = job.steps.find((step) => step.uses === 'actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683');

  assert.equal(inputs.production_commit.required, true);
  assert.equal(inputs.confirmation.required, true);
  assert.equal(inputs.confirmation.type, 'string');
  assert.match(inputs.deployment_mode.description, /validates a supplied digest or builds and publishes a candidate on GitHub\/GHCR/);
  assert.match(inputs.deployment_mode.description, /publishes.*GHCR/);
  assert.match(inputs.deployment_mode.description, /deploy alone connects to OVH/);
  assert.match(job.if, /github\.ref == 'refs\/heads\/master'/);
  assert.match(job.if, /inputs\.confirmation == 'DEPLOY_OVH_PRODUCTION'/);
  assert.match(job.if, /inputs\.production_commit != ''/);
  assert.match(stepByName(job.steps, 'Verify the image source commit belongs to selected master').run, /git cat-file -e/);
  assert.match(guard.run, /\$GITHUB_REF.*refs\/heads\/master/);
  assert.match(guard.run, /\$PRODUCTION_CONFIRMATION.*DEPLOY_OVH_PRODUCTION/);
  assert.match(guard.run, /\$PRODUCTION_COMMIT.*\[0-9a-f\]\{40\}/);
  assert.match(guard.run, /newly built image must use the exact selected master SHA/);
  assert.match(stepByName(job.steps, 'Verify the image source commit belongs to selected master').run, /git merge-base --is-ancestor/);
  assert.ok(checkout);
  assert.equal(checkout.with.ref, '${{ github.event_name == \'workflow_run\' && github.event.workflow_run.head_sha || github.sha }}');
  assert.equal(checkout.with['fetch-depth'], 0);
});

test('manual production cron activation accepts only confirmed master tcg-sealed-sync and does not deploy an image', () => {
  const runValidation = ({
    event = 'workflow_dispatch',
    ref = 'refs/heads/master',
    activation = 'true',
    confirmation = 'ENABLE_TCG_SEALED_SYNC',
    jobs = ['tcg-sealed-sync'],
  } = {}) => spawnSync('bash', [cronActivationValidationPath, ...jobs], {
    cwd: repositoryRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_EVENT_NAME: event,
      GITHUB_REF: ref,
      ACTIVATE_TCG_SEALED_SYNC: activation,
      CRON_CONFIRMATION: confirmation,
    },
  });

  assert.equal(runValidation().status, 0);
  assert.equal(runValidation({ event: 'workflow_run' }).status, 78);
  assert.equal(runValidation({ ref: 'refs/heads/codex/test' }).status, 78);
  assert.equal(runValidation({ activation: 'false' }).status, 78);
  assert.equal(runValidation({ confirmation: '' }).status, 78);
  assert.equal(runValidation({ confirmation: 'DEPLOY_OVH_PRODUCTION' }).status, 78);
  assert.equal(runValidation({ jobs: [] }).status, 64);
  assert.equal(runValidation({ jobs: ['metrics-retention'] }).status, 64);
  assert.equal(runValidation({ jobs: ['tcg-sealed-sync', 'metrics-retention'] }).status, 64);

  const workflow = yaml.load(read(workflowPath));
  const inputs = workflow.on.workflow_dispatch.inputs;
  const job = workflow.jobs.enable_production_crons;
  const guard = stepByName(job.steps, 'Validate exact production cron selection and confirmation');
  const activate = stepByName(job.steps, 'Invoke the root-owned TCG-only activation wrapper');
  const timerDeadline = stepByName(job.steps, 'Check the natural timer deadline without invoking the service');

  assert.equal(inputs.activate_tcg_sealed_sync.default, false);
  assert.equal(inputs.activate_tcg_sealed_sync.type, 'boolean');
  assert.equal(inputs.cron_confirmation.default, '');
  assert.equal(job.environment, 'ovh-production');
  assert.match(job.if, /github\.event_name == 'workflow_dispatch'/);
  assert.match(workflow.jobs.deploy.if, /inputs\.activate_tcg_sealed_sync != true/);
  assert.ok(job.steps.findIndex((step) => step.uses === 'actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683')
    < job.steps.findIndex((step) => step.name === 'Validate exact production cron selection and confirmation'));
  assert.match(guard.run, /validate-production-cron-activation\.sh/);
  assert.equal(job.steps.find((step) => step.name === 'Transfer only cron runner and unit files'), undefined);
  assert.equal(job.steps.find((step) => step.name === 'Require non-interactive root activation access'), undefined);
  assert.match(activate.run, /sudo -n \/usr\/local\/sbin\/lunidex-enable-production-tcg-sealed-sync ENABLE_TCG_SEALED_SYNC/);
  assert.doesNotMatch(activate.run, /sudo\s+(?:bash|sh)\s+\/opt\//);
  assert.match(timerDeadline.run, /systemctl list-timers/);
  assert.match(timerDeadline.run, /Persistent/);
  assert.match(timerDeadline.run, /NextElapseUSecRealtime/);
  for (const step of job.steps) {
    const searchable = `${step.run ?? ''}\n${JSON.stringify(step.env ?? {})}`;
    assert.doesNotMatch(searchable, /docker (?:build|pull|compose (?:up|restart)|restart)|systemctl start .*\.service/);
  }
});

test('automatic deployment requires successful CI from a master push and stays disabled by default', () => {
  const workflow = yaml.load(read(workflowPath));
  const job = workflow.jobs.deploy;
  const dispatch = workflow.on.workflow_dispatch;
  const autoGuard = stepByName(job.steps, 'Guard the production branch and commit');

  assert.deepEqual(workflow.on.workflow_run, {
    workflows: ['CI'],
    branches: ['master'],
    types: ['completed'],
  });
  assert.match(job.if, /workflow_run\.conclusion == 'success'/);
  assert.match(job.if, /workflow_run\.event == 'push'/);
  assert.match(job.if, /workflow_run\.head_branch == 'master'/);
  assert.match(job.if, /vars\.AUTO_DEPLOY_ENABLED == 'true'/);
  assert.match(job.env.AUTO_DEPLOY_ENABLED, /vars\.AUTO_DEPLOY_ENABLED \|\| 'false'/);
  assert.match(job.env.PRODUCTION_COMMIT, /workflow_run\.head_sha/);
  assert.match(autoGuard.run, /AUTO_DEPLOY_ENABLED.*'true'/);
  assert.match(autoGuard.run, /WORKFLOW_RUN_CONCLUSION.*success/);
  assert.match(autoGuard.run, /WORKFLOW_RUN_EVENT.*push/);
  assert.match(autoGuard.run, /WORKFLOW_RUN_HEAD_BRANCH.*master/);
  assert.match(job.if, /workflow_dispatch/);
  assert.match(job.if, /inputs\.confirmation == 'DEPLOY_OVH_PRODUCTION'/);
  assert.equal(dispatch.inputs.confirmation.required, true);
  assert.equal(dispatch.inputs.confirmation.default, undefined);
  assert.equal(workflow.concurrency.group, 'lunidex-ovh-production');
  assert.equal(workflow.concurrency['cancel-in-progress'], false);
});

test('automatic deployment rejects a stale master SHA before build and before production SSH/mutations', () => {
  const workflow = yaml.load(read(workflowPath));
  const steps = workflow.jobs.deploy.steps;
  const names = steps.map((step) => step.name);
  const buildIndex = names.indexOf('Build and publish the candidate image');
  const checkBeforeBuild = names.indexOf('Reject stale automatic deployment before build');
  const candidateBuildIndex = names.indexOf('Build and publish the candidate image');
  const bootstrapIndex = names.indexOf('Bootstrap the isolated production root through Docker');
  const transferIndex = names.indexOf('Transfer isolated production files and environment');
  const stopIndex = names.indexOf('Stop preproduction before durable production deployment');
  const deployIndex = names.indexOf('Deploy the production image by immutable digest');

  assert.ok(checkBeforeBuild >= 0 && checkBeforeBuild < buildIndex);
  assert.match(steps[checkBeforeBuild].if, /workflow_run/);
  assert.match(steps[candidateBuildIndex].run, /check-current-master-sha\.sh/);
  for (const index of [bootstrapIndex, transferIndex, stopIndex, deployIndex]) {
    assert.match(steps[index].run, /check-current-master-sha\.sh/);
    assert.match(steps[index].run, /GITHUB_EVENT_NAME.*workflow_run/);
  }
  assert.match(steps[bootstrapIndex].run, /check-current-master-sha\.sh[\s\S]*ssh/);
  assert.match(steps[transferIndex].run, /check-current-master-sha\.sh[\s\S]*scp/);
  assert.match(steps[deployIndex].run, /check-current-master-sha\.sh[\s\S]*deploy-production\.sh/);
});

test('current-master SHA guard accepts only the exact current master and fails closed', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'lunidex-master-sha-test-'));
  const expected = 'a'.repeat(40);
  try {
    const fakeGh = path.join(tempDir, 'gh');
    writeFileSync(fakeGh, '#!/bin/sh\nprintf %s "$CURRENT_MASTER_SHA"\n', { mode: 0o700 });
    chmodSync(fakeGh, 0o700);
    const run = (sha) => spawnSync('bash', [currentMasterCheckPath, expected], {
      cwd: tempDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${tempDir}:${process.env.PATH ?? ''}`,
        GITHUB_REPOSITORY: 'teefloo/Lunidex',
        GH_TOKEN: 'test-token-never-printed',
        CURRENT_MASTER_SHA: sha,
      },
    });

    const current = run(expected);
    assert.equal(current.status, 0);
    assert.match(current.stdout, new RegExp(`master_sha_current=${expected}`));
    assert.doesNotMatch(current.stdout + current.stderr, /test-token-never-printed/);

    const stale = run('b'.repeat(40));
    assert.equal(stale.status, 78);
    assert.match(stale.stderr, /Skipping stale deployment/);

    const malformed = run('latest');
    assert.equal(malformed.status, 78);
    assert.match(malformed.stderr, /invalid master SHA/);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('rollback candidate order prefers only the currently running healthy immutable image, then d0f5', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'lunidex-rollback-candidates-test-'));
  try {
    const d0f5 = rollbackImageRef;
    const prior = `ghcr.io/teefloo/lunidex@sha256:${'a'.repeat(64)}`;
    const script = `source ${JSON.stringify(rollbackCandidatesPath)}; production_rollback_candidates "$@"`;
    const run = (...args) => spawnSync('bash', ['-c', script, 'rollback-test', ...args], {
      cwd: tempDir,
      encoding: 'utf8',
    });

    const healthy = run(prior, prior, 'true', 'healthy', d0f5);
    assert.equal(healthy.status, 0);
    assert.deepEqual(healthy.stdout.trim().split('\n'), [prior, d0f5]);

    const unhealthy = run(prior, prior, 'true', 'unhealthy', d0f5);
    assert.equal(unhealthy.status, 0);
    assert.deepEqual(unhealthy.stdout.trim().split('\n'), [d0f5]);

    const mismatchedContainer = run(prior, d0f5, 'true', 'healthy', d0f5);
    assert.equal(mismatchedContainer.status, 0);
    assert.deepEqual(mismatchedContainer.stdout.trim().split('\n'), [d0f5]);

    const invalidFallback = run(prior, prior, 'true', 'healthy', 'latest');
    assert.equal(invalidFallback.status, 64);

    const lastStableScript = `source ${JSON.stringify(rollbackCandidatesPath)}; production_last_stable_candidates "$@"`;
    const lastStable = spawnSync('bash', ['-c', lastStableScript, 'rollback-test', prior, d0f5], {
      cwd: tempDir,
      encoding: 'utf8',
    });
    assert.equal(lastStable.status, 0);
    assert.deepEqual(lastStable.stdout.trim().split('\n'), [prior, d0f5]);

    const missingPrevious = spawnSync('bash', ['-c', lastStableScript, 'rollback-test', 'mutable:latest', d0f5], {
      cwd: tempDir,
      encoding: 'utf8',
    });
    assert.equal(missingPrevious.status, 0);
    assert.deepEqual(missingPrevious.stdout.trim().split('\n'), [d0f5]);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('both in-script and post-deploy health failures roll back without using Neon as an app failure signal', () => {
  const deploy = read(deployPath);
  const rollback = read(rollbackPath);
  const workflow = yaml.load(read(workflowPath));
  const steps = workflow.jobs.deploy.steps;
  const postDeployRollback = stepByName(steps, 'Roll back after a post-deploy health failure');
  const health = stepByName(steps, 'Verify the production deployment health');
  const publicHealth = stepByName(steps, 'Verify public HTTPS smoke routes');
  const neon = stepByName(steps, 'Probe Neon Auth separately from application health');
  const neonReport = stepByName(steps, 'Report Neon availability independently of Node health');

  assert.match(deploy, /rollback_candidates\[@\]/);
  assert.match(deploy, /production_rollback_candidates/);
  assert.match(deploy, /wait_for_app[\s\\]*&& bash \/opt\/lunidex-production\/scripts\/deployment\/healthcheck-production\.sh/);
  assert.match(rollback, /--last-stable/);
  assert.match(rollback, /previous_stable_ref/);
  assert.match(rollback, /production_last_stable_candidates/);
  assert.match(rollback, /candidates\+=\("\$rollback_image_ref"\)/);
  assert.match(rollback, /for candidate in "\$\{candidates\[@\]\}"/);
  assert.match(rollback, /docker compose -f compose\.production\.yaml pull app[\s\S]*healthcheck-production\.sh/);
  assert.match(rollback, /if \(\(\$\{#candidates\[@\]\} == 0\)\); then[\s\S]*candidates\+=\("\$rollback_image_ref"\)/);
  assert.match(rollback, /healthcheck-production\.sh/);
  assert.equal(health.id, 'production_health');
  assert.equal(publicHealth.id, 'public_health');
  assert.match(postDeployRollback.if, /failure\(\)/);
  assert.match(postDeployRollback.if, /steps\.deploy_production\.outcome == 'success'/);
  assert.match(postDeployRollback.if, /steps\.production_health\.outcome == 'failure'/);
  assert.match(postDeployRollback.if, /steps\.public_health\.outcome == 'failure'/);
  assert.match(postDeployRollback.run, /rollback-production\.sh --last-stable/);
  assert.doesNotMatch(postDeployRollback.if, /neon_auth_probe/);
  assert.equal(neon['continue-on-error'], true);
  assert.match(neon.if, /success\(\)/);
  assert.match(neonReport.run, /INCOMPLETE/);
  assert.match(neonReport.run, /case "\$NEON_PROBE_OUTCOME"/);
  assert.match(neonReport.if, /always\(\)/);
});

test('preflight explicitly publishes its candidate image to GHCR', () => {
  const workflow = yaml.load(read(workflowPath));
  const steps = workflow.jobs.deploy.steps;
  const build = stepByName(steps, 'Build and publish the candidate image');
  const report = stepByName(steps, 'Report isolated preflight boundary');

  assert.match(build.run, /docker buildx build[\s\S]*--push/);
  assert.match(report.run, /candidate image was built and published to GHCR/);
  assert.match(report.run, /no VPS[\s\S]*was accessed/);
  assert.match(report.if, /env\.DEPLOYMENT_MODE == 'preflight'/);
});

test('the deploy-only disk cleanup prunes dangling images only and keeps the pinned rollback image', () => {
  const workflow = yaml.load(read(workflowPath));
  const steps = workflow.jobs.deploy.steps;
  const bootstrapIndex = steps.findIndex((step) => step.name === 'Bootstrap the isolated production root through Docker');
  const pruneIndex = steps.findIndex((step) => step.name === 'Prune dangling images for production deploys');
  const transferIndex = steps.findIndex((step) => step.name === 'Transfer isolated production files and environment');
  const prune = stepByName(steps, 'Prune dangling images for production deploys');

  assert.ok(bootstrapIndex >= 0 && bootstrapIndex < pruneIndex && pruneIndex < transferIndex);
  assert.match(prune.if, /env\.DEPLOYMENT_MODE == 'deploy'/);
  assert.match(prune.run, /docker image prune --force --filter dangling=true/);
  assert.doesNotMatch(prune.run, /--all|\s-a\b|until=/);
  assert.doesNotMatch(prune.run, /docker system prune|docker container prune|docker volume prune/);
  assert.doesNotMatch(prune.run, /sha256:|Deleted Images|IMAGE ID/);
});

test('preflight scripts fail closed before touching production paths', () => {
  const deploy = read(deployPath);
  const preflight = read(path.join(repositoryRoot, 'scripts/deployment/preflight-production.sh'));
  assert.ok(deploy.indexOf("if [[ \"$mode\" != 'deploy' ]]") < deploy.indexOf('cd /opt/lunidex-production'));
  assert.match(preflight, /retired and performs no reads or writes/);
});

test('application health and Neon/Auth availability have independent verdicts', () => {
  const appHealth = read(appHealthPath);
  const authProbe = read(authProbePath);
  const workflow = read(workflowPath);

  assert.match(appHealth, /api\/healthz/);
  assert.doesNotMatch(appHealth, /NEON_AUTH|NEON_DATABASE_URL|check-neon-production/);
  assert.match(authProbe, /HTTP 402 quota response/);
  assert.doesNotMatch(authProbe, /--write-out ['"]200|--fail-with-body/);
  assert.match(workflow, /Probe Neon Auth separately from application health/);
  assert.match(workflow, /does not cause an app rollback/);
});

test('pre-deploy Neon Auth gate probes the provider base URL from the protected environment secret', () => {
  const workflow = yaml.load(read(workflowPath));
  const steps = workflow.jobs.deploy.steps;
  const preDeployProbe = stepByName(steps, 'Require Neon Auth functionality before replacing production');
  const postDeployProbe = stepByName(steps, 'Probe Neon Auth separately from application health');

  assert.equal(workflow.jobs.deploy.environment, 'ovh-production');
  assert.equal(preDeployProbe.env.NEON_AUTH_BASE_URL, '${{ secrets.NEON_AUTH_BASE_URL }}');
  assert.match(preDeployProbe.run, /check-neon-production\.sh provider "\$NEON_AUTH_BASE_URL"/);
  assert.doesNotMatch(preDeployProbe.run, /lunidex\.app\/api\/auth\/get-session/);
  assert.match(postDeployProbe.run, /check-neon-production\.sh app https:\/\/lunidex\.app\/api\/auth\/get-session/);
});

test('direct Neon Auth probe validates host/path, status, and anonymous response without exposing the body', () => {
  const reachable = runAuthProbe();
  assert.equal(reachable.status, 0);
  assert.match(reachable.stdout, /anonymous session endpoint returned HTTP 200 with JSON null/);

  const wrongHost = runAuthProbe({ value: 'https://example.com/neondb/auth' });
  assert.equal(wrongHost.status, 64);
  assert.match(wrongHost.stderr, /configured HTTPS Neon Auth base URL/);

  const wrongPath = runAuthProbe({ value: 'https://ep-test.neonauth.eu-central-1.aws.neon.tech/neondb' });
  assert.equal(wrongPath.status, 64);

  const quota = runAuthProbe({ status: '402', body: '{"code":"GENERIC_QUOTA_EXCEEDED"}' });
  assert.equal(quota.status, 1);
  assert.match(quota.stderr, /HTTP 402 quota response/);
  assert.doesNotMatch(quota.stdout, /GENERIC_QUOTA_EXCEEDED/);

  const unexpectedBody = runAuthProbe({ body: '{"session":null}' });
  assert.equal(unexpectedBody.status, 1);
  assert.match(unexpectedBody.stderr, /expected anonymous JSON null/);

  const unavailable = runAuthProbe({ status: '503', body: 'unavailable' });
  assert.equal(unavailable.status, 1);
  assert.match(unavailable.stderr, /HTTP 503/);
});

test('post-deploy Neon Auth probe accepts only the production app session route', () => {
  const reachable = runAuthProbe({ mode: 'app', value: 'https://lunidex.app/api/auth/get-session' });
  assert.equal(reachable.status, 0);
  assert.match(reachable.stdout, /anonymous session endpoint returned HTTP 200 with JSON null/);

  const wrongAppRoute = runAuthProbe({ mode: 'app', value: 'https://example.com/api/auth/get-session' });
  assert.equal(wrongAppRoute.status, 64);
});
