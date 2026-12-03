import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const yaml = require("js-yaml");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workflowPaths = [
  ".github/workflows/audit-ovh-resources.yml",
  ".github/workflows/configure-ovh-caddy-telemetry.yml",
  ".github/workflows/deploy-ovh-production.yml",
  ".github/workflows/deploy-ovh.yml",
  ".github/workflows/ci.yml",
];

test("changed OVH and CI workflow files parse as YAML with workflow triggers", () => {
  for (const relativePath of workflowPaths) {
    const source = readFileSync(path.join(root, relativePath), "utf8");
    const workflow = yaml.load(source, { filename: relativePath });
    assert.equal(typeof workflow, "object", `${relativePath} must parse to an object`);
    assert.equal(typeof workflow.name, "string", `${relativePath} must have a name`);
    assert.equal(typeof workflow.on, "object", `${relativePath} must retain its GitHub trigger mapping`);
    assert.equal(typeof workflow.jobs, "object", `${relativePath} must define jobs`);
  }
});

test("the protected Caddy procedure remains manual-only", () => {
  const workflow = yaml.load(readFileSync(path.join(root, workflowPaths[1]), "utf8"));
  assert.deepEqual(Object.keys(workflow.on), ["workflow_dispatch"]);
  assert.equal(workflow.jobs["configure-caddy"].environment, "ovh-production");
});
