#!/usr/bin/env bash
set -Eeuo pipefail

job="$1"
case "$job" in
  metrics-retention|tcg-sealed-sync) ;;
  *) echo "Unknown production Lunidex cron job." >&2; exit 64 ;;
esac

cd /opt/lunidex-production
source /opt/lunidex-production/scripts/deployment/production-cron-lib.sh

if [[ ! -f /opt/lunidex-production/LEGACY_SCHEDULES_DISABLED ]]; then
  echo "LEGACY_SCHEDULES_DISABLED is missing; production cron invocation refused." >&2
  exit 78
fi
if ! production_cron_is_authorized /opt/lunidex-production "$job"; then
  echo "Production cron job '$job' is not individually authorized; scheduled invocation skipped."
  exit 0
fi

app_container="$(/usr/bin/docker ps --format '{{.Names}}' | /usr/bin/grep -E '^(app-)?lunidex-production-app$' | /usr/bin/head -n 1 || true)"
if [[ -z "$app_container" ]]; then
  echo "Lunidex production app container is not running." >&2
  exit 1
fi

if /usr/bin/flock --nonblock --conflict-exit-code 75 \
  /run/lunidex-cron/shared.lock \
  /usr/bin/docker exec -i "$app_container" \
  node --input-type=module -e '
    const routes = {
      "metrics-retention": "/api/cron/metrics-retention",
      "tcg-sealed-sync": "/api/cron/tcg-sealed-sync",
    };
    const job = process.argv[1];
    const route = routes[job];
    const secret = process.env.LUNIDEX_CRON_SECRET;
    if (!route || !secret) {
      console.error("Production cron configuration is unavailable.");
      process.exit(1);
    }
    try {
      const startedAt = performance.now();
      const response = await fetch("http://127.0.0.1:3000" + route, {
        headers: { authorization: "Bearer " + secret },
        signal: AbortSignal.timeout(300_000),
      });
      if (job === "tcg-sealed-sync" && response.ok) {
        let sync;
        try {
          const payload = await response.json();
          if (payload && typeof payload === "object" && !Array.isArray(payload)
            && payload.sync && typeof payload.sync === "object" && !Array.isArray(payload.sync)) {
            sync = payload.sync;
          }
        } catch {
          // Do not log response content; malformed replies are summarized as unavailable.
        }
        const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
        const safeCount = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
        const catalogueProducts = safeCount(sync?.catalogue_count);
        const priceGuideEntries = safeCount(sync?.guide_count);
        const matchedProducts = safeCount(sync?.matched);
        const summary = [catalogueProducts, priceGuideEntries, matchedProducts]
          .map((value) => value === null ? "unavailable" : String(value));
        console.log(job + ": HTTP " + response.status
          + " duration_ms=" + durationMs
          + " catalogue_products=" + summary[0]
          + " price_guide_entries=" + summary[1]
          + " matched_products=" + summary[2]);
        if (summary.includes("unavailable")) process.exitCode = 1;
      } else {
        const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
        console.log(job + ": HTTP " + response.status + " duration_ms=" + durationMs);
      }
      if (!response.ok) process.exitCode = 1;
    } catch (error) {
      console.error(job + ": request failed (" + (error instanceof Error ? error.name : "unknown error") + ")");
      process.exitCode = 1;
    }
  ' "$job"; then
  exit 0
else
  status="$?"
  if [[ "$status" == "75" ]]; then
    echo "Production cron skipped because another Lunidex scheduled task holds the shared lock."
    exit 0
  fi
  exit "$status"
fi
