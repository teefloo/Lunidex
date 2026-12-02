# Temporary Neon CU telemetry

This instrumentation is opt-in. It does not issue SQL, read query text, log SQL parameters, or change the Neon compute's idle behavior.

## Runtime window

Enable it only for a planned 24–48 hour observation window. Set the same values in the production app environment (`app.env`) and the Caddy Compose environment (`.env`):

```dotenv
LUNIDEX_CU_TELEMETRY_ENABLED=true
LUNIDEX_CU_TELEMETRY_STARTED_AT=<UTC Unix seconds>
LUNIDEX_CU_TELEMETRY_EXPIRES_AT=<UTC Unix seconds, 24–48 hours after start>
```

Use a start time at or shortly before the deployment. The app and Caddy reject missing, disabled, not-yet-started, expired, shorter-than-24-hour, and longer-than-48-hour windows. The Caddy access logger stops recording automatically when the window expires. Keep the existing app and Caddy Docker log rotation settings; the Caddy file is also rotated every 30 minutes, capped at 5 MiB and three rolled files, with 24-hour rolled-file retention and owner-only mode `0600`.

When the observation is complete, remove these three variables from both files and reload Caddy/recreate the app through the normal approved deployment procedure. Expiry is enforced even if this cleanup is delayed.

## What is recorded

- Caddy writes one local access record per completed request to `/data/lunidex-cu-access.json`; a summarizer converts those events to counts by UTC hour, route family, normalized HTTP method, status class, and coarse traffic class.
- The app writes low-cardinality aggregate counters to its local Docker stdout log once per minute when there were Neon HTTP calls or public-cache events. `neon_sql` counts actual driver HTTP fetches (a batch is one network call); `neon_auth` counts fetches to configured Neon Auth/JWKS origins. `public_cache` reports fixed cache family labels with `hit`, `miss`, or `coalesced` outcomes. HTTP status is reduced to a class. A network failure is recorded as `network_error`.
- Each app counter also has a fixed `routeFamily` matching Caddy's allowlist. API attribution comes from the source-defined route template in `withObservedRouteHandler`; the public sealed market SSR load is explicitly scoped as `sealed_market_page`. Node `AsyncLocalStorage` is initialized from the Node-only Next instrumentation path. The label is captured when the driver/Auth fetch starts and contains no request URL, card/product ID, or SQL fingerprint. Requests outside a scoped handler/page remain `unscoped`.
- Caddy route families and client classes are fixed labels. It does not retain URI/path, query, hostname, client IP, protocol, raw method, headers, cookies, authorization, response headers, body, or user ID. HTTP methods are allowlisted; other method tokens become `OTHER`.
- `external_hermes` is assigned only when the incoming User-Agent matches the literal Hermes token. Generic crawler tokens become `automated`; all other clients are `unclassified`. This does not prove that `unclassified` requests are human, and Hermes traffic without that token cannot be attributed.

## Reading the local access file

On the VPS, Caddy's `/data` volume contains the privacy-filtered file. The report script outputs only allowlisted aggregate labels and never reprints input fields:

```sh
node scripts/neon/summarize-cu-access-logs.mjs /path/to/lunidex-cu-access.json
```

Pass active or rolled JSON log files as additional arguments. The script accepts `.gz` rolled files. Do not copy raw Docker/Caddy logs into tickets or public reports.

## Measurement limits

The SQL hook counts network requests, not individual SQL statements or normalized query fingerprints. It deliberately does not inspect the driver's request body. It therefore cannot identify the most frequent individual SQL query; use an existing provider-side query-statistics view if it is available without resetting counters or creating activity. The Auth counter covers the application fetch transport to the configured provider origins; it does not count browser-to-Lunidex proxy requests (Caddy does) or unrelated hostnames.

Public sealed data and public price-history responses use a process-local bounded TTL cache and single-flight deduplication. No authenticated portfolio, collection, account, profile, or mutation response enters these caches. The public price-history endpoint keeps its existing `private, no-store` response header; the cache is internal to the app process, not a CDN cache. Price-history POST requests are only coalesced while identical work is in flight; their completed result is never cached.

Price-history capture is already requested through a React Query key with a six-hour `staleTime` and `retry: false`, so a single open card view does not poll the POST. On each successful independent capture, `recordPriceHistoryCardSeen` intentionally advances both `last_seen_at` (the exact rolling 180-day retention cutoff) and `last_checked_at` (the daily refresh eligibility cutoff), including when the latest localized card has no observations. Skipping same-day UPSERTs would leave `last_seen_at` stale and can expire a recently viewed target up to a day early; checking first would add another SQL round trip. Therefore independent sequential captures keep the existing write. The observations themselves use a source/day uniqueness constraint and update only when the upstream observation timestamp is newer. This patch only coalesces overlapping identical POST work.

Anonymous server-rendered auth checks already return before contacting Neon Auth when the request has no session cookie. The browser's first visible-page check still calls the same-origin `get-session` route; it cannot safely infer an HttpOnly session cookie from JavaScript. Avoiding that request would require server-provided session state and a revalidation-contract change, so this optimization leaves auth behavior and session revalidation unchanged.

## Comparative measurement protocol

Run the measurement twice: first for a 24–48 hour baseline after the instrumentation-only release, then for a 24–48 hour window after the separate cache optimization release. Use the same UTC start/end boundaries where practical, and include weekdays/weekends consistently. Record the exact image SHA and observation window for each run. Do not declare a gain from a shorter or differently scoped interval.

At each window boundary, take a read-only Neon control-plane snapshot for `main` and record the UTC timestamp, cumulative `compute_time_seconds`, cumulative `active_time_seconds` when exposed, current compute state, and last-active timestamp. Calculate deltas from start to end; distinguish CU-hours from active hours. Control-plane state snapshots do not query PostgreSQL. If a valid project-scoped read-only API credential is unavailable, mark these fields **INCOMPLETE** instead of substituting a SQL probe. Do not add a periodic SQL, `pg_stat_statements`, or health query.

For route-level attribution, summarize the local Caddy file rather than copying raw logs. Compare per UTC hour: HTTP request counts by fixed route family, normalized method, status class, and coarse traffic class; application Neon SQL fetches and Auth fetches by route family and fixed operation family; and, after the cache release, public-cache hit/miss/coalesced counts. During the instrumentation-only baseline, cache counters may be absent because the new cache implementation is not deployed yet. Keep the existing Cardmarket job executions separate from web traffic in the time window; do not trigger it manually.

For context, record the corresponding request volume, page/session counts from existing aggregate analytics when available, and hourly VPS container RAM/CPU readings from existing resource reports. Do not infer human traffic from `unclassified`, and do not attribute every compute wake to a route solely from nearby timestamps. Compare windows with similar traffic or normalize SQL/Auth counts and CU-hours per 1,000 HTTP requests; show both raw totals and normalized values. Report wake/suspend transitions only when a read-only control-plane history or sufficiently frequent control-plane samples actually show them; otherwise report the count as unavailable, not zero.

Keep the privacy-filtered logs only for the configured 24–48 hour window and delete them through the documented cleanup after aggregation. Report a numerical consumption improvement only after the before/after windows have completed and their scope, traffic, and control-plane deltas are comparable. The target of under 70 CU-h/month (aspirationally under 50) remains unverified until a representative billing cycle confirms it.

Neon compute activity and CU-hours must be compared separately using the Neon control-plane API. Do not poll Postgres or run periodic `SELECT`/statistics queries for this observation; control-plane reads do not query the database.
