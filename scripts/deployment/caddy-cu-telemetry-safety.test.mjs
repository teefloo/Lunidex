import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const yaml = require("js-yaml");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workflow = yaml.load(readFileSync(path.join(root, ".github/workflows/configure-ovh-caddy-telemetry.yml"), "utf8"));
const job = workflow.jobs["configure-caddy"];
const remoteScript = readFileSync(path.join(root, "scripts/deployment/apply-caddy-cu-telemetry.sh"), "utf8");
const preproductionWorkflow = yaml.load(readFileSync(path.join(root, ".github/workflows/deploy-ovh.yml"), "utf8"));
const accessValidator = path.join(root, "scripts/deployment/validate-caddy-cu-access.py");

test("Caddy telemetry workflow is owner-only, master-only, confirmed, and read-only scoped", () => {
  assert.ok(workflow.on.workflow_dispatch.inputs.confirmation.required);
  assert.match(job.if, /github\.ref == 'refs\/heads\/master'/);
  assert.match(job.if, /github\.actor == github\.repository_owner/);
  assert.equal(job.environment, "ovh-production");
  assert.equal(job.permissions.contents, "read");
  assert.equal(job.permissions.packages, undefined);
  assert.equal(workflow.concurrency.group, "lunidex-ovh-production");
  assert.equal(preproductionWorkflow.jobs.deploy.concurrency.group, workflow.concurrency.group);
  const steps = job.steps;
  const scriptText = steps.map((step) => `${step.run ?? ""}\n${JSON.stringify(step.env ?? {})}`).join("\n");
  assert.match(scriptText, /OVH_PRODUCTION_DEPLOY_SSH_KEY/);
  assert.doesNotMatch(scriptText, /OVH_DEPLOY_SSH_KEY|NEON_API_KEY|sudo\s/);
  assert.doesNotMatch(scriptText, /docker compose[^\n]*(?:\bup\b|\bstart\b|\brestart\b)/i);
  assert.match(steps.find((step) => step.name === "Validate owner, branch, exact confirmation, and operation inputs").run,
    /ENABLE_CADDY_CU_TELEMETRY/);
  assert.match(steps.find((step) => step.name === "Validate owner, branch, exact confirmation, and operation inputs").run,
    /ROLLBACK_CADDY_CU_TELEMETRY/);
});

test("remote procedure validates Compose quietly, snapshots app identities, validates Caddy before reload, and has independent rollback", () => {
  assert.match(remoteScript, /docker compose -f compose\.yaml config --quiet/);
  assert.doesNotMatch(remoteScript, /docker compose[^\n]*(?:\bup\b|\bstart\b|\brestart\b)/i);
  assert.doesNotMatch(remoteScript, /\bsudo\b/);
  assert.match(remoteScript, /container_snapshot lunidex-production-app/);
  assert.match(remoteScript, /container_snapshot lunidex-app/);
  assert.match(remoteScript, /caddy validate[\s\S]*restore_backup/);
  assert.match(remoteScript, /caddy reload --config \/etc\/caddy\/Caddyfile/);
  assert.match(remoteScript, /Caddyfile\.cu-telemetry-backup\./);
  assert.match(remoteScript, /restore_backup "\$backup_path"/);
  assert.match(remoteScript, /-w "\$caddyfile"/);
  assert.match(remoteScript, /flock -n 8/);
  assert.match(remoteScript, /\.deploy\.lock/);
  assert.doesNotMatch(remoteScript, /docker run|--userns|--cap-add|\bsudo\b/i);
  assert.ok(remoteScript.indexOf("caddy validate") < remoteScript.indexOf('cat -- "$candidate_path" > "$caddyfile"'));
  assert.doesNotMatch(remoteScript, /docker (?:stop|restart)\s+(?:lunidex-app|lunidex-production-app)/);
  assert.doesNotMatch(remoteScript, /docker (?:start|exec)\s+lunidex-app/);
  assert.doesNotMatch(remoteScript, /docker compose -f compose\.yaml (?!config --quiet)/);
  assert.match(remoteScript, /No Compose services were started, stopped, or restarted/);
});

test("live access validator accepts only safe Caddy fields and fixed labels without echoing records", () => {
  const safe = JSON.stringify({
    level: "info", ts: 1800000000, logger: "http.log.access.log0", msg: "handled request",
    duration: 0.001, status: 200, route_family: "health_api", http_method: "GET", traffic_class: "unclassified",
  });
  const run = (line) => spawnSync("python3", [accessValidator], { input: `${line}\n`, encoding: "utf8" });
  const accepted = run(safe);
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.match(accepted.stdout, /records=1; privacy=ok/);

  for (const unsafe of [
    JSON.stringify({ ...JSON.parse(safe), request: {} }),
    JSON.stringify({ ...JSON.parse(safe), secret_value: "sensitive-request-value" }),
    JSON.stringify({ ...JSON.parse(safe), nested: { authorization: "secret" } }),
    JSON.stringify({ ...JSON.parse(safe), route_family: "/u/private-handle" }),
    `${safe.slice(0, -1)},"route_family":"private-user-path"}`,
    "not-json-sensitive-request-value",
  ]) {
    const rejected = run(unsafe);
    assert.equal(rejected.status, 78);
    assert.doesNotMatch(rejected.stdout + rejected.stderr, /sensitive-request-value|secret/);
  }
});
