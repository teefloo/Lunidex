import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const coolifyComposePath = path.join(repositoryRoot, 'compose.coolify.yaml');
const deployPath = path.join(repositoryRoot, 'scripts/deployment/deploy-production.sh');
const rollbackPath = path.join(repositoryRoot, 'scripts/deployment/rollback-production.sh');
const appHealthPath = path.join(repositoryRoot, 'scripts/deployment/healthcheck-production.sh');
const isolatedValidatorPath = path.join(repositoryRoot, 'scripts/deployment/validate-image-isolated.sh');
const composeContractValidatorPath = path.join(repositoryRoot, 'scripts/deployment/validate-compose-runtime-contract.mjs');
const currentMasterCheckPath = path.join(repositoryRoot, 'scripts/deployment/check-current-master-sha.sh');
const rollbackCandidatesPath = path.join(repositoryRoot, 'scripts/deployment/rollback-candidates.sh');
const cronActivationValidationPath = path.join(repositoryRoot, 'scripts/deployment/validate-production-cron-activation.sh');
const caddyfilePath = path.join(repositoryRoot, 'deploy/production/Caddyfile.production');
const rollbackCommit = 'f343f5eab7b19e6377e8e3a22362bdd574652b16';
const rollbackImageRef = 'ghcr.io/teefloo/lunidex@sha256:87bbdb7983c3aa7cb0ef75fe6a4440bf318c65221c903b198f1753ed768dc175';

function read(filePath) {
  return readFileSync(filePath, 'utf8');
}

function stepByName(steps, name) {
  const step = steps.find((item) => item.name === name);
  assert.ok(step, `missing workflow step: ${name}`);
  return step;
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
  assert.match(validator, /docker run --detach[\s\S]*--network none[\s\S]*--read-only[\s\S]*--memory 2560m/);
  assert.match(workflow, /Verify the pinned f343 rollback image in isolation/);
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
    services: { app: { image: expectedImage, mem_limit: '2560m', cpus: '1.0' } },
  }, expectedImage);
  const normalized = validateRenderedCompose({
    services: { app: { image: expectedImage, mem_limit: '2684354560', cpus: 1 } },
  }, expectedImage);

  assert.equal(unnormalized.ok, true);
  assert.equal(unnormalized.actual.mem_limit_bytes, '2684354560');
  assert.equal(normalized.ok, true);
  assert.equal(normalized.actual.mem_limit_bytes, '2684354560');
});

test('Compose runtime contract rejects effective resource changes and image mismatches', () => {
  const expectedImage = 'ghcr.io/teefloo/lunidex@sha256:' + 'a'.repeat(64);
  const changedMemory = validateRenderedCompose({
    services: { app: { image: expectedImage, mem_limit: '2684354561', cpus: 1 } },
  }, expectedImage);
  const changedCpus = validateRenderedCompose({
    services: { app: { image: expectedImage, mem_limit: 2684354560, cpus: 1.01 } },
  }, expectedImage);
  const changedImage = validateRenderedCompose({
    services: { app: { image: 'ghcr.io/teefloo/lunidex:latest', mem_limit: '2560m', cpus: 1 } },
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
      services: { app: { image: expectedImage, mem_limit: '2684354561', cpus: 1.5 } },
    }));
    const result = spawnSync('node', [composeContractValidatorPath, renderedPath, expectedImage], {
      cwd: repositoryRoot,
      encoding: 'utf8',
    });

    assert.equal(result.status, 78);
    assert.match(result.stderr, /image="ghcr\.io\/teefloo\/lunidex@sha256:/);
    assert.match(result.stderr, /mem_limit="2684354561" mem_limit_bytes=2684354561/);
    assert.match(result.stderr, /cpus=1\.5/);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('private rollback image authentication happens before the first GHCR pull', () => {
  const parsed = yaml.load(read(workflowPath));
  const steps = parsed.jobs.deploy.steps;
  const authIndex = steps.findIndex((step) => step.name === 'Authenticate to GHCR before pulling the private rollback image');
  const rollbackIndex = steps.findIndex((step) => step.name === 'Verify the pinned f343 rollback image in isolation');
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

test('rollback candidate order prefers only the currently running healthy immutable image, then f343', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'lunidex-rollback-candidates-test-'));
  try {
    const f343 = rollbackImageRef;
    const prior = `ghcr.io/teefloo/lunidex@sha256:${'a'.repeat(64)}`;
    const script = `source ${JSON.stringify(rollbackCandidatesPath)}; production_rollback_candidates "$@"`;
    const run = (...args) => spawnSync('bash', ['-c', script, 'rollback-test', ...args], {
      cwd: tempDir,
      encoding: 'utf8',
    });

    const healthy = run(prior, prior, 'true', 'healthy', f343);
    assert.equal(healthy.status, 0);
    assert.deepEqual(healthy.stdout.trim().split('\n'), [prior, f343]);

    const unhealthy = run(prior, prior, 'true', 'unhealthy', f343);
    assert.equal(unhealthy.status, 0);
    assert.deepEqual(unhealthy.stdout.trim().split('\n'), [f343]);

    const mismatchedContainer = run(prior, f343, 'true', 'healthy', f343);
    assert.equal(mismatchedContainer.status, 0);
    assert.deepEqual(mismatchedContainer.stdout.trim().split('\n'), [f343]);

    const invalidFallback = run(prior, prior, 'true', 'healthy', 'latest');
    assert.equal(invalidFallback.status, 64);

    const lastStableScript = `source ${JSON.stringify(rollbackCandidatesPath)}; production_last_stable_candidates "$@"`;
    const lastStable = spawnSync('bash', ['-c', lastStableScript, 'rollback-test', prior, f343], {
      cwd: tempDir,
      encoding: 'utf8',
    });
    assert.equal(lastStable.status, 0);
    assert.deepEqual(lastStable.stdout.trim().split('\n'), [prior, f343]);

    const missingPrevious = spawnSync('bash', ['-c', lastStableScript, 'rollback-test', 'mutable:latest', f343], {
      cwd: tempDir,
      encoding: 'utf8',
    });
    assert.equal(missingPrevious.status, 0);
    assert.deepEqual(missingPrevious.stdout.trim().split('\n'), [f343]);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('application failures roll back while Better Auth availability remains an independent signal', () => {
  const deploy = read(deployPath);
  const rollback = read(rollbackPath);
  const workflow = yaml.load(read(workflowPath));
  const steps = workflow.jobs.deploy.steps;
  const postDeployRollback = stepByName(steps, 'Roll back after a post-deploy health failure');
  const health = stepByName(steps, 'Verify the production deployment health');
  const publicHealth = stepByName(steps, 'Verify public HTTPS smoke routes');
  const sitemapWarmup = stepByName(steps, 'Prewarm and validate production sitemap snapshots');
  const sitemapCacheReport = stepByName(steps, 'Report production sitemap volume and memory usage');
  const authProbe = stepByName(steps, 'Probe standalone Better Auth separately from application health');
  const authReport = stepByName(steps, 'Report Better Auth availability independently of Node health');
  const healthScript = read(appHealthPath);

  assert.match(deploy, /rollback_candidates\[@\]/);
  assert.match(deploy, /production_rollback_candidates/);
  assert.match(deploy, /wait_for_app[\s\\]*&& bash \/opt\/lunidex-production\/scripts\/deployment\/healthcheck-production\.sh/);
  assert.match(healthScript, /volume\|lunidex-production-next-cache\|true/);
  assert.match(healthScript, /64 \* 1024 \* 1024/);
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
  assert.equal(sitemapWarmup.id, 'sitemap_warmup');
  assert.ok(steps.indexOf(sitemapWarmup) > steps.indexOf(publicHealth));
  assert.match(sitemapWarmup.if, /env\.DEPLOYMENT_MODE == 'deploy'/);
  assert.match(sitemapWarmup.run, /warm-production-sitemaps\.mjs/);
  assert.equal(sitemapCacheReport.id, 'sitemap_cache_report');
  assert.ok(steps.indexOf(sitemapCacheReport) > steps.indexOf(sitemapWarmup));
  assert.match(sitemapCacheReport.run, /report-production-sitemap-cache\.sh/);
  assert.match(postDeployRollback.if, /failure\(\)/);
  assert.match(postDeployRollback.if, /steps\.deploy_production\.outcome == 'success'/);
  assert.match(postDeployRollback.if, /steps\.production_health\.outcome == 'failure'/);
  assert.match(postDeployRollback.if, /steps\.public_health\.outcome == 'failure'/);
  assert.match(postDeployRollback.if, /steps\.sitemap_warmup\.outcome == 'failure'/);
  assert.match(postDeployRollback.if, /steps\.sitemap_cache_report\.outcome == 'failure'/);
  assert.match(postDeployRollback.run, /rollback-production\.sh --last-stable/);
  assert.doesNotMatch(postDeployRollback.if, /better_auth_probe/);
  assert.equal(authProbe['continue-on-error'], true);
  assert.match(authProbe.if, /success\(\)/);
  assert.match(authReport.run, /INCOMPLETE/);
  assert.match(authReport.run, /case "\$BETTER_AUTH_PROBE_OUTCOME"/);
  assert.match(authReport.if, /always\(\)/);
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

test('application health and standalone Better Auth availability are reported separately', () => {
  const appHealth = read(appHealthPath);
  const workflow = read(workflowPath);

  assert.match(appHealth, /api\/healthz/);
  assert.doesNotMatch(appHealth, /NEON_AUTH|NEON_DATABASE_URL|check-neon-production/);
  assert.match(workflow, /Probe standalone Better Auth separately from application health/);
  assert.match(workflow, /curl --fail --silent --show-error --max-time 10 https:\/\/lunidex\.app\/api\/auth\/get-session/);
  assert.match(workflow, /does not cause an app rollback/);
});

test('OVH deployment and cron contracts require PostgreSQL and standalone Better Auth only', () => {
  const workflow = read(workflowPath);
  const deploy = read(deployPath);
  const cron = read(path.join(repositoryRoot, 'scripts/deployment/production-cron-lib.sh'));
  const admin = read(path.join(repositoryRoot, 'scripts/deployment/admin-activate-tcg-sealed-sync.sh'));

  assert.match(workflow, /secrets\.DATABASE_URL/);
  assert.match(workflow, /secrets\.BETTER_AUTH_SECRET/);
  assert.match(workflow, /vars\.BETTER_AUTH_URL/);
  assert.match(deploy, /DATABASE_URL BETTER_AUTH_SECRET BETTER_AUTH_URL LUNIDEX_CRON_SECRET/);
  assert.match(cron, /DATABASE_URL BETTER_AUTH_SECRET BETTER_AUTH_URL LUNIDEX_CRON_SECRET/);
  assert.match(admin, /SELECT 1 AS connectivity_check/);
  assert.match(admin, /APP_IMAGE_REF/);
  assert.ok(admin.includes('ghcr\\.io/teefloo/lunidex@sha256:[0-9a-f]{64}'));
  assert.match(admin, /image_ref" == "\$expected_image_ref"/);
  assert.match(admin, /revision" =~ \^\[0-9a-f\]\{40\}\$/);
  assert.doesNotMatch(admin, /EXPECTED_IMAGE_REF|EXPECTED_SOURCE_SHA|6bed4a085d5ffecfee01b173337b7b2579af52ee57433751a84fc7e07302ae85|da64538965092e4921e22d86fbbf5ae8d6001b53/);
  assert.doesNotMatch(`${workflow}\n${deploy}\n${cron}\n${admin}`, /NEON_DATABASE_URL|NEON_AUTH_/);
});

test('administrative cron activation stages under lunidex-deploy and keeps its SSH key optional', () => {
  const admin = read(path.join(repositoryRoot, 'scripts/deployment/admin-activate-tcg-sealed-sync.sh'));
  const documentation = read(path.join(repositoryRoot, 'docs/operations/enable-production-tcg-sealed-sync.md'));

  assert.match(admin, /readonly REMOTE_USER="lunidex-deploy"/);
  assert.match(admin, /REMOTE_TARGET="\$\{REMOTE_USER\}@\$\{REMOTE_HOST\}"/);
  assert.match(admin, /\/home\/lunidex-deploy\/\.cache\/lunidex-cron-admin/);
  assert.match(admin, /stat -c "%u" "\$path"/);
  assert.match(admin, /id -u lunidex-deploy/);
  assert.match(admin, /LUNIDEX_OVH_SSH_KEY/);
  assert.match(admin, /scp -q "\$\{REMOTE_SSH_OPTIONS\[@\]\}"/);
  assert.doesNotMatch(admin, /\bubuntu\b/);
  assert.match(documentation, /SSH `lunidex-deploy@51\.255\.40\.19`/);
  assert.match(documentation, /LUNIDEX_OVH_SSH_KEY/);
  assert.doesNotMatch(documentation, /\bubuntu\b/);
});

test('production Caddyfile enforces rotated anonymized access logging without telemetry gates', () => {
  const caddyfile = read(caddyfilePath);

  assert.match(caddyfile, /output file \/data\/lunidex-access\.json \{/);
  assert.match(caddyfile, /\bmode 0600\b/);
  assert.match(caddyfile, /\broll_size 10MiB\b/);
  assert.match(caddyfile, /\broll_keep 3\b/);
  assert.match(caddyfile, /\broll_keep_for 168h\b/);
  assert.match(caddyfile, /\brequest delete\b/);
  assert.match(caddyfile, /\bbytes_read delete\b/);
  assert.match(caddyfile, /\buser_id delete\b/);
  assert.match(caddyfile, /\bsize delete\b/);
  assert.match(caddyfile, /\bresp_headers delete\b/);
  assert.match(caddyfile, /\bwrap json\b/);
  assert.match(caddyfile, /^mcp\.lunidex\.app \{\s*reverse_proxy lunidex-mcp:3001\s*\}/m);
  assert.match(caddyfile, /\blog_append route_family \{lunidex_route_family\}/);
  assert.match(caddyfile, /\blog_append http_method \{lunidex_method\}/);
  assert.match(caddyfile, /\blog_append traffic_class \{lunidex_traffic_class\}/);
  assert.match(caddyfile, /mcp\.lunidex\.app\s*\{\s*reverse_proxy\s+lunidex-mcp:3001\s*\}/);
  assert.doesNotMatch(caddyfile, /\blog_skip\b|LUNIDEX_CU_TELEMETRY_|cuTelemetryInactive/);

  const logAppendLines = caddyfile
    .split('\n')
    .filter((line) => /\blog_append\b/.test(line));
  assert.equal(logAppendLines.length, 3);
  for (const line of logAppendLines) {
    assert.match(line, /\{lunidex_(?:route_family|method|traffic_class)\}/);
    assert.doesNotMatch(line, /\{http\.request\.uri\b|\{http\.request\.client_ip\b|\{http\.request\.header\.Cookie\b/);
  }
});

test('Coolify deployment is opt-in and preserves the existing SSH deployment path by default', () => {
  const workflow = yaml.load(read(workflowPath));
  const job = workflow.jobs.deploy;
  const steps = job.steps;

  assert.equal(job.env.COOLIFY_DEPLOY_ENABLED, "${{ vars.COOLIFY_DEPLOY_ENABLED || 'false' }}");
  assert.equal(job.env.COOLIFY_BASE_URL, "${{ vars.COOLIFY_BASE_URL || 'https://coolify.teeflo.me' }}");
  assert.equal(job.env.COOLIFY_APP_UUID, '${{ vars.COOLIFY_APP_UUID }}');

  const sshStepNames = [
    'Prepare the server-only production environment',
    'Configure the separate production SSH connection',
    'Bootstrap the isolated production root through Docker',
    'Prune dangling images for production deploys',
    'Transfer isolated production files and environment',
    'Stop preproduction before durable production deployment',
    'Deploy the production image by immutable digest',
    'Verify the production deployment health',
    'Verify public HTTPS smoke routes',
    'Prewarm and validate production sitemap snapshots',
    'Report production sitemap volume and memory usage',
    'Roll back after a post-deploy health failure',
    'Probe standalone Better Auth separately from application health',
    'Report Better Auth availability independently of Node health',
    'Retrieve optional sanitized heap allocation summary',
    'Retrieve the exact-run sanitized heap memory series',
  ];

  for (const name of sshStepNames) {
    const step = stepByName(steps, name);
    assert.match(step.if ?? '', /env\.DEPLOYMENT_MODE == 'deploy'/, `${name} must require deploy mode`);
    assert.match(step.if ?? '', /env\.COOLIFY_DEPLOY_ENABLED != 'true'/, `${name} must stay active when Coolify is disabled`);
  }

  const coolifyStep = stepByName(steps, 'Deploy validated immutable image via Coolify');
  assert.equal(coolifyStep.if, "env.DEPLOYMENT_MODE == 'deploy' && env.COOLIFY_DEPLOY_ENABLED == 'true'");
  assert.equal(coolifyStep.env.COOLIFY_API_TOKEN, '${{ secrets.COOLIFY_API_TOKEN }}');
  assert.match(coolifyStep.env.IMAGE_REF, /steps\.reused_candidate_image\.outputs\.image_ref \|\| steps\.candidate_image\.outputs\.image_ref/);
  assert.match(coolifyStep.env.IMAGE_DIGEST, /steps\.reused_candidate_image\.outputs\.image_digest \|\| steps\.candidate_image\.outputs\.image_digest/);
  assert.match(coolifyStep.run, /COOLIFY_API_TOKEN/);
  assert.match(coolifyStep.run, /COOLIFY_APP_UUID/);
  assert.match(coolifyStep.run, /COOLIFY_BASE_URL/);
  assert.match(coolifyStep.run, /\^\(ghcr\\\.io\/teefloo\/lunidex\)@sha256:\(\[0-9a-f\]\{64\}\)\$/);
  assert.match(coolifyStep.run, /"\$resolved_digest" != "\$IMAGE_DIGEST"/);
  assert.doesNotMatch(coolifyStep.run, /docker_registry_image_name|docker_registry_image_tag/);
  assert.match(coolifyStep.run, /key:\s*"APP_IMAGE_REF"/);
  assert.match(coolifyStep.run, /value:\s*\$value/);
  assert.match(coolifyStep.run, /is_literal:\s*true/);
  assert.match(coolifyStep.run, /is_preview:\s*false/);
  assert.match(coolifyStep.run, /\/api\/v1\/applications\/\$\{COOLIFY_APP_UUID\}\/envs/);
  assert.match(coolifyStep.run, /\/api\/v1\/deploy\?uuid=\$\{COOLIFY_APP_UUID\}&force=true/);
  assert.match(coolifyStep.run, /\/api\/v1\/deployments\/\$\{deploy_uuid\}/);
  assert.match(coolifyStep.run, /for \(\(attempt = 1; attempt <= 20; attempt \+= 1\)\); do[\s\S]*curl --fail --silent --max-time 5 https:\/\/lunidex\.app\/api\/healthz >\/dev\/null[\s\S]*sleep 3/);
  assert.ok(
    coolifyStep.run.indexOf('https://lunidex.app/api/healthz') <
      coolifyStep.run.indexOf('bash scripts/deployment/check-public-production-health.sh'),
    'readiness wait loop must run before public health check',
  );
  assert.match(coolifyStep.run, /check-public-production-health\.sh/);
  assert.match(coolifyStep.run, /https:\/\/lunidex\.app\/api\/auth\/get-session/);
});

test('compose.coolify.yaml preserves the compose.production.yaml runtime contract with Coolify env_file and external volume', () => {
  const productionCompose = yaml.load(read(composePath));
  const coolifyCompose = yaml.load(read(coolifyComposePath));

  assert.equal(coolifyCompose.name, productionCompose.name);
  assert.deepEqual(coolifyCompose.networks, productionCompose.networks);

  assert.deepEqual(coolifyCompose.volumes, {
    'lunidex-production-next-cache': {
      external: true,
    },
  });
  assert.deepEqual(coolifyCompose.services.app.volumes, [
    'lunidex-production-next-cache:/app/.next/cache',
  ]);

  assert.deepEqual(coolifyCompose.services.app.env_file, ['.env']);
  assert.deepEqual(coolifyCompose.services.app.networks, {
    backend: {
      aliases: ['lunidex-production-app'],
    },
    egress: {},
  });

  const {
    env_file: _prodEnvFile,
    networks: _prodNetworks,
    volumes: _prodVolumes,
    ...prodAppRest
  } = productionCompose.services.app;
  const {
    env_file: _coolifyEnvFile,
    networks: _coolifyNetworks,
    volumes: _coolifyVolumes,
    ...coolifyAppRest
  } = coolifyCompose.services.app;
  assert.deepEqual(coolifyAppRest, prodAppRest);
});
