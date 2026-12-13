#!/usr/bin/env bash
set -Eeuo pipefail

cd /opt/lunidex-production
docker compose -f compose.production.yaml ps
status="$(docker inspect --format '{{.State.Health.Status}}' lunidex-production-app)"
[[ "$status" == 'healthy' ]] || {
  echo "Production app process/container health is $status." >&2
  exit 1
}
cache_mount="$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/app/.next/cache"}}{{.Type}}|{{.Name}}|{{.RW}}{{end}}{{end}}' lunidex-production-app)"
[[ "$cache_mount" == 'volume|lunidex-production-next-cache|true' ]] || {
  echo "Production app does not have the expected writable sitemap cache volume mounted: $cache_mount" >&2
  exit 1
}
docker compose -f compose.production.yaml exec -T app node --input-type=module -e \
  "const response = await fetch('http://127.0.0.1:3000/api/healthz', { signal: AbortSignal.timeout(5000) }); if (!response.ok) process.exit(1); const payload = await response.json(); if (payload.status !== 'ok') process.exit(1); console.log('Production app process health passed; this check measures the Lunidex process only; Better Auth/PostgreSQL are checked separately.');"
docker compose -f compose.production.yaml exec -T app node --input-type=module -e \
  "import { open, statfs, unlink } from 'node:fs/promises'; const dir = '/app/.next/cache'; const space = await statfs(dir); if (space.bavail * space.bsize < 64 * 1024 * 1024) throw new Error('Production sitemap cache volume has less than 64 MiB free.'); const probe = dir + '/.lunidex-sitemap-volume-probe-' + process.pid; const handle = await open(probe, 'wx', 0o600); await handle.close(); await unlink(probe); console.log('Production sitemap cache volume is writable with at least 64 MiB free.');"
