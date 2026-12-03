import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const yaml = require("js-yaml");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workflow = yaml.load(readFileSync(path.join(root, ".github/workflows/audit-ovh-resources.yml"), "utf8"));
const job = workflow.jobs.inspect_first_natural_tcg_sync;
const script = readFileSync(path.join(root, "scripts/deployment/verify-tcg-natural-run.py"), "utf8");

test("natural TCG report is a separate owner-only opt-in using production's existing read-only SSH", () => {
  const inputs = workflow.on.workflow_dispatch.inputs;
  assert.equal(inputs.inspect_first_natural_tcg_sync.type, "boolean");
  assert.equal(inputs.inspect_first_natural_tcg_sync.default, false);
  assert.equal(inputs.tcg_sync_confirmation.default, "");
  assert.match(job.if, /github\.actor == github\.repository_owner/);
  assert.match(job.if, /refs\/heads\/codex\/neon-cu-measurement-instrumentation/);
  assert.match(job.if, /refs\/heads\/master/);
  assert.equal(job.environment, "ovh-production");
  assert.equal(job.permissions.contents, "read");
  assert.equal(job.permissions.packages, undefined);
  const steps = job.steps;
  const allText = steps.map((step) => `${step.run ?? ""}\n${JSON.stringify(step.env ?? {})}`).join("\n");
  assert.match(allText, /VERIFY_TCG_SEALED_SYNC_NATURAL_RUN/);
  assert.match(allText, /OVH_PRODUCTION_DEPLOY_SSH_KEY/);
  assert.doesNotMatch(allText, /sudo\s|NEON_API_KEY|OVH_DEPLOY_SSH_KEY/);
  assert.match(steps.find((step) => step.name === "Require complete successful natural-run evidence").run,
    /AUDIT_RESULT.*COMPLETE/);
  assert.match(steps.find((step) => step.name === "Report the filtered TCG result").if, /always\(\)/);
  const reportStep = steps.find((step) => step.name === "Inspect only the natural TCG service summary and systemd state");
  const postprocess = reportStep.run;
  assert.match(postprocess, /output_name="\$\{name#TCG_SYNC_\}"/);
  assert.match(postprocess, /printf '%s=%s\\n' "\$output_name" "\$value" >> "\$GITHUB_OUTPUT"/);
  assert.match(job.outputs.audit_result, /steps\.tcg_report\.outputs\.RESULT/);
  assert.match(job.outputs.service_start_utc, /steps\.tcg_report\.outputs\.SERVICE_START_UTC/);
  assert.match(job.outputs.service_exit_utc, /steps\.tcg_report\.outputs\.SERVICE_EXIT_UTC/);
  assert.match(job.outputs.http_status, /steps\.tcg_report\.outputs\.HTTP_STATUS/);
});

test("remote TCG verifier only reads the scheduled systemd unit and emits sanitized numeric summary fields", () => {
  assert.match(script, /systemctl", "show"/);
  assert.match(script, /systemctl", "is-enabled"/);
  assert.match(script, /journalctl/);
  assert.match(script, /2026-12-03 04:47:00 UTC/);
  assert.match(script, /timedelta\(minutes=15\)/);
  assert.doesNotMatch(script, /systemctl", "(?:start|restart|enable|disable|stop)"/);
  assert.doesNotMatch(script, /docker|curl|psql|NEON_DATABASE_URL|LUNIDEX_CRON_SECRET/);
  assert.doesNotMatch(script, /print\(message\)|print\(entry\)|sys\.stdout\.write\(.*MESSAGE/);
  assert.match(script, /TCG_SYNC_\{key\.upper\(\)\}/);
  assert.match(script, /"result": "INCOMPLETE"/);
  assert.match(script, /"result"\] = "COMPLETE" if successful else "FAILED"/);
});
