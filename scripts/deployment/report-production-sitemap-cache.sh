#!/usr/bin/env bash
set -Eeuo pipefail

expected_children="${1:-}"
expected_ids_json="${2:-}"
if [[ ! "$expected_children" =~ ^(88|96)$ || -z "$expected_ids_json" ]]; then
  echo 'Expected 88 or 96 validated sitemap children.' >&2
  exit 64
fi

cd /opt/lunidex-production
mount_state="$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/app/.next/cache"}}{{.Type}}|{{.Name}}|{{.RW}}{{end}}{{end}}' lunidex-production-app)"
if [[ "$mount_state" != 'volume|lunidex-production-next-cache|true' ]]; then
  echo "Unexpected production sitemap cache mount: $mount_state" >&2
  exit 1
fi

docker_stats_memory="$(docker stats --no-stream --format '{{.MemUsage}}' lunidex-production-app)"
report="$(docker compose -f compose.production.yaml exec -T -e "LUNIDEX_DOCKER_STATS_MEMORY=$docker_stats_memory" app node --input-type=module -e '
import { readdir, readFile, stat, statfs } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const root = "/app/.next/cache";
const snapshots = join(root, "lunidex-sitemap-snapshots");
const expectedChildren = Number(process.argv[1]);
const expectedIds = JSON.parse(process.argv[2]);
if (!Array.isArray(expectedIds) || expectedIds.length !== expectedChildren + 1 || expectedIds[0] !== "index") {
  throw new Error("Warmup did not provide the exact index-linked snapshot IDs.");
}
let files = [];
try { files = await readdir(snapshots, { withFileTypes: true }); } catch (error) {
  if (error?.code !== "ENOENT") throw error;
}
const documents = files.filter((entry) => entry.isFile() && /^sitemap-.+\.json\.gz$/.test(entry.name));
let snapshotBytes = 0;
for (const file of documents) snapshotBytes += (await stat(join(snapshots, file.name))).size;
const findDocuments = execFileSync("find", [snapshots, "-maxdepth", "1", "-type", "f", "-name", "sitemap-*.json.gz"], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
if (findDocuments.length !== documents.length) throw new Error("Node and find disagree on sitemap snapshot file count.");
const missing = expectedIds.filter((id) => !documents.some((file) => file.name === `sitemap-${id}.json.gz`));
if (missing.length > 0) throw new Error(`Missing index-linked sitemap snapshot files: ${missing.join(", ")}`);
const duBytes = Number(execFileSync("du", ["-sb", snapshots], { encoding: "utf8" }).trim().split(/\s+/)[0]);
const filesystem = await statfs(root);
const freeBytes = filesystem.bavail * filesystem.bsize;
if (freeBytes < 64 * 1024 * 1024) throw new Error("Sitemap cache volume has less than 64 MiB free.");
let appRssBytes = null;
for (const pid of await readdir("/proc")) {
  if (!/^\d+$/.test(pid)) continue;
  try {
    const args = (await readFile(`/proc/${pid}/cmdline`, "utf8")).split("\0");
    if (!args[0]?.endsWith("node") || args[1] !== "server.js") continue;
    const status = await readFile(`/proc/${pid}/status`, "utf8");
    const rssMatch = /^VmRSS:\s+(\d+)\s+kB$/m.exec(status);
    if (rssMatch) { appRssBytes = Number(rssMatch[1]) * 1024; break; }
  } catch {}
}
let cgroupMemoryBytes = null;
let cgroupLimitBytes = null;
try { cgroupMemoryBytes = Number((await readFile("/sys/fs/cgroup/memory.current", "utf8")).trim()); } catch {}
try {
  const maximum = (await readFile("/sys/fs/cgroup/memory.max", "utf8")).trim();
  cgroupLimitBytes = maximum === "max" ? null : Number(maximum);
} catch {}
console.log(JSON.stringify({
  volume: { type: "volume", name: "lunidex-production-next-cache", writable: true },
  sitemapSnapshotCount: documents.length,
  findSnapshotCount: findDocuments.length,
  indexLinkedSnapshotCount: expectedIds.length,
  sitemapSnapshotBytes: snapshotBytes,
  duSnapshotDirectoryBytes: duBytes,
  cacheVolumeFreeBytes: freeBytes,
  appRssBytes,
  cgroupMemoryBytes,
  cgroupLimitBytes,
  dockerStatsMemoryUsage: process.env.LUNIDEX_DOCKER_STATS_MEMORY ?? null,
}));
' "$expected_children" "$expected_ids_json")"

printf '%s\n' "$report"
