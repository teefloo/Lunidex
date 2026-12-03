# Temporary Neon CU telemetry

This instrumentation is opt-in. It does not issue SQL, read query text, log SQL parameters, or change the Neon compute's idle behavior.

## Runtime window

Instrumentation remains opt-in and disabled by default. The protected **Deploy OVH production** workflow has a `telemetry_window_hours` input (`0` by default, or `48`) for manual deployments. A preflight cannot start telemetry. When `48` is selected for a real deployment, the VPS helper updates only the three telemetry entries in `/opt/lunidex-production/app.env` immediately after the image pull and immediately before replacing the production app. It creates `started_at` from the VPS UTC clock and sets `expires_at = started_at + 172800`; the workflow summary emits only these numeric timestamps.

Automatic `workflow_run` deployments default to `LUNIDEX_CU_TELEMETRY_AUTO_WINDOW_HOURS=0`, read from a repository Actions variable (not a secret). If an owner-approved measurement is scheduled after the natural Cardmarket run, set that variable to `48` immediately before the single expected master deployment, then remove it as soon as the successful deployment run emits its window. Any later automatic deploy while it remains `48` would also start a new 48-hour app window, so keep it present only for that one run. Do not change `AUTO_DEPLOY_ENABLED` or any secret for telemetry.

After the first natural Cardmarket run has been verified, the repository owner can use the separate protected **Configure OVH Caddy telemetry** workflow on `master` to enable the matching Caddy block. Supply the exact start and expiry timestamps from the application deployment summary and type `ENABLE_CADDY_CU_TELEMETRY`. The workflow refuses stale windows, checks that the running app has the exact same values, uses the `ovh-production` environment and the existing deploy SSH identity, and serializes with the production deployment workflow. The job is owner-only because the GitHub environment currently has no required reviewer; repository settings must not be interpreted as providing independent approval.

The Caddy-only workflow validates `/opt/lunidex/compose.yaml` with `docker compose config --quiet` (it never prints expanded config), confirms the running Caddy bind mount/image and snapshots production/preproduction container identities, then renders only the marked telemetry block into the current `/opt/lunidex/Caddyfile`. A byte-equivalence guard proves that removing this block returns the original file exactly, preserving routing and TLS directives. It validates the candidate inside the existing `lunidex-caddy` container before saving a mode-`0600` backup at `/opt/lunidex-production/Caddyfile.cu-telemetry-backup.<workflow-run-id>`. The deploy user must already have write access to the Caddyfile and backup directory; if not, the workflow stops before changing either file and requests an administrative permission fix. It writes/restores the existing Caddyfile in place without `sudo` or a temporary privileged container, then applies it with graceful `docker exec lunidex-caddy caddy reload`; it issues no `compose up`, `start`, `restart`, app command, or preproduction command. A local HTTPS `/api/healthz` probe creates a sample record, then a strict allowlist validator emits only a count and privacy status. Any failure after file replacement restores the backup and reloads Caddy.

Use the separate workflow action `rollback`, enter the backup workflow run ID, and type `ROLLBACK_CADDY_CU_TELEMETRY` to restore only the pre-telemetry Caddyfile and gracefully reload the same Caddy container. The backup and log files are retained. The rollback does not change application containers, Neon, DNS, cron, certificates, or volumes.

Caddy logging stops dynamically at the shared `expires_at` timestamp on the next request, even if cleanup is delayed. No timestamp is pre-seeded in a GitHub variable, so CI time cannot consume the window. The only new file is `/data/lunidex-cu-access.json` on the already-mounted Caddy data volume. Caddy rotates it at 5 MiB, every 30 minutes, retaining at most 96 rolled files for 48 hours (approximately 485 MiB including the active file). The file is mode `0600`; no new volume, certificate, or secret is introduced. Application telemetry also checks the same exact window and stops collecting when it expires. The data remains bounded but may remain on disk until rotation; do not copy raw records into tickets or public reports.

## What is recorded

- Caddy writes one local access record per completed request to `/data/lunidex-cu-access.json`; a summarizer converts those events to counts by UTC hour, route family, normalized HTTP method, status class, and coarse traffic class.
- The app writes low-cardinality aggregate counters to its local Docker stdout log once per minute when there were Neon HTTP calls or public-cache events, and drains any final pending counters when the configured window expires. `neon_sql` counts actual driver HTTP fetches (a batch is one network call); `neon_auth` counts fetches to configured Neon Auth/JWKS origins. `public_cache` is reserved for fixed cache family labels with `hit`, `miss`, or `coalesced` outcomes, but those producers arrive only in the separate optimization step; the instrumentation-only baseline will not report cache activity. HTTP status is reduced to a class. A network failure is recorded as `network_error`.
- Each app counter also has a fixed `routeFamily` matching Caddy's allowlist. It separates account/API keys/export, profile, friends, battle room, quiz, user state, price alerts/history, collection shares, showcase, push, analytics, each production cron, v1 sealed, sealed catalogue/product/private routes, public sealed market, home (`home_page`), public profile (`public_profile_page`), sitemap index (`sitemap_index`), sitemap files (`sitemap_file`), auth, and health. The home label covers `/` and all eight localized roots. Profile and sitemap labels are static and never include a handle, sitemap name, locale, URL path, or slug. A source scan in this tree finds 22 API route handlers importing Neon modules; all 22 wrap their handler in `withObservedRouteHandler` with a fixed route template. The three baseline families required for the later cache Step B are explicitly wrapped: `/api/tcg/price-history/:id` (`price_history_api`), `/api/tcg/sealed/market-catalogue` (`sealed_catalogue_api`), and `/api/tcg/sealed/market-products/:id` (`sealed_product_api`). The corresponding public sealed-market SSR catalogue and product loads are explicitly scoped as `sealed_market_page`. Node `AsyncLocalStorage` is initialized from the Node-only Next instrumentation path. The label is captured when the driver/Auth fetch starts and contains no request URL, card/product ID, or SQL fingerprint. Requests outside a scoped handler/page remain `unscoped`; this is not full API coverage.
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

This instrumentation step does not introduce or change application caches, write deduplication, or price freshness. The later cache step is designed to affect only public catalogue, product, and price-history reads; it keeps private responses out of shared caches and observes existing price-history write semantics.

Anonymous server-rendered auth checks already return before contacting Neon Auth when the request has no session cookie. The browser's first visible-page check still calls the same-origin `get-session` route; it cannot safely infer an HttpOnly session cookie from JavaScript. Avoiding that request would require server-provided session state and a revalidation-contract change, so this optimization leaves auth behavior and session revalidation unchanged.

### Read-only compute-state sampling

For a 24–48 hour window, the optional standalone sampler reads the Neon control plane once per minute. It calls only `GET /api/v2/projects/{project_id}/branches/{branch_id}/endpoints`, filters the single `read_write` endpoint, and issues no SQL. The endpoint-list API returns the endpoint's state and, when available, `last_active`, `started_at`, and `suspended_at`; it does not return CU-hours. See [Neon's endpoint API reference](https://neon.com/docs/reference/api/branches/list-project-branch-endpoints).

Run it manually from a trusted host only if an already available Neon API credential is confirmed to have sufficiently limited read access for this GET. The endpoint documentation shows Bearer authentication but does not establish that a project-only/read-only key is available. Do not create or promote a key for this sampler. If the required access level cannot be confirmed, do not launch it and mark the control-plane observation **INCOMPLETE**. When the access check passes, inject the existing credential into the process environment through a secure local mechanism. Do not type a literal key in a shell command or put it in command arguments, shell history, or the output file:

```sh
umask 077
: "${NEON_API_KEY:?Use an already available credential only after confirming its read scope}"
export NEON_PROJECT_ID='<project id>'
export NEON_BRANCH_ID='<main branch id>'
mkdir -m 700 -p /private/tmp/lunidex-neon-cu-2026-12-02
node scripts/neon/sample-compute-state.mjs --duration-hours 24 --output /private/tmp/lunidex-neon-cu-2026-12-02/compute-state.jsonl
unset NEON_API_KEY
```

Use `--duration-hours 48` for a 48-hour run. The file is created exclusively with mode `0600`; an existing path is refused. The sampler is capped at 2,881 records (the first sample plus one sample per minute through the requested end boundary) and 1 MiB, stops at the requested duration, and never catches up missed minutes or overlaps requests. It compares real UTC timestamps as well as a monotonic timer; an interval outside 60 seconds ±15 seconds marks the run **INCOMPLETE**, including after machine sleep when the local monotonic clock does not account for it. Each JSONL row contains only the UTC sample timestamp, one allowlisted state (`active`, `suspended`, `transitional`, `disabled`, or `unknown`), valid API timestamps when present, and a result category (`ok`, `http_error`, `network_error`, or `invalid_response`). It does not record IDs, hostnames, response bodies, headers, HTTP status codes, or the API key. Authentication/rate-limit failures and malformed responses are written as one anonymized row and stop the run as **INCOMPLETE**; transient network failures are recorded and the next attempt remains on the normal minute boundary, but any missing state makes the final window **INCOMPLETE**. Treat gaps as **INCOMPLETE**. The sampler makes no retry burst and does not query Postgres.

The endpoint state samples can show observed active/idle transitions, but a 60-second interval can miss shorter transitions and cannot prove an exact wake count. `idle` is categorized as `suspended` for reporting. Do not infer CU-hours or savings from these state samples.

After the run, produce an aggregate-only report locally:

```sh
node scripts/neon/summarize-compute-state.mjs --duration-hours 24 /private/tmp/lunidex-neon-cu-2026-12-02/compute-state.jsonl
```

The summarizer checks the expected sample count and each adjacent interval (45–75 seconds), then emits only coverage, counts, approximate active/suspended minutes, observed active↔suspended transitions, gaps, errors, and invalid-record counts. Any gap, missing/extra sample, error, non-stable/unknown state, or malformed record yields **INCOMPLETE**. The state-minute totals approximate each interval using its preceding stable sample; observed transition counts are a lower bound because changes between 60-second samples can be missed. The report never copies source rows or calculates CU-hours.

Neon's separate [project consumption-history API](https://neon.com/docs/reference/api/consumption/get-consumption-history-per-project-v2) returns `compute_unit_seconds`, but the current API documentation lists it for Launch, Scale, Agent, Business, and Enterprise accounts and says history begins after upgrading to an eligible plan. It is not documented as available on Free; a Free-plan request may return 403. Therefore this Free-plan workflow measures endpoint state only. Obtain actual CU-hour totals from the existing Neon Free usage/billing view if available; otherwise mark CU-hour comparison **INCOMPLETE**. Do not substitute active time for compute usage.

## Comparative measurement protocol

Run the measurement twice: first for a 24–48 hour baseline after the instrumentation-only release, then for a 24–48 hour window after the separate cache optimization release. Use the same UTC start/end boundaries where practical, and include weekdays/weekends consistently. Record the exact image SHA and observation window for each run. Do not declare a gain from a shorter or differently scoped interval.

Run the state sampler for the same window and retain its local JSONL file only until the aggregate report is complete. If an API credential is unavailable, access is denied, the sampler stops early, or any interval is missing, mark state coverage **INCOMPLETE** instead of substituting a SQL probe. CU-hours are a separate billing metric and must come from an actual usage source; the state sampler cannot supply them. Do not add a periodic SQL, `pg_stat_statements`, or health query.

For route-level attribution, summarize the local Caddy file rather than copying raw logs. Compare per UTC hour: HTTP request counts by fixed route family, normalized method, status class, and coarse traffic class; application Neon SQL fetches and Auth fetches by route family and fixed operation family; and, after the cache release, public-cache hit/miss/coalesced counts. During the instrumentation-only baseline, cache counters may be absent because the new cache implementation is not deployed yet. Keep the existing Cardmarket job executions separate from web traffic in the time window; do not trigger it manually.

For context, record the corresponding request volume, page/session counts from existing aggregate analytics when available, and hourly VPS container RAM/CPU readings from existing resource reports. Do not infer human traffic from `unclassified`, and do not attribute every compute wake to a route solely from nearby timestamps. Compare windows with similar traffic or normalize SQL/Auth counts and CU-hours per 1,000 HTTP requests; show both raw totals and normalized values. Report wake/suspend transitions only when a read-only control-plane history or sufficiently frequent control-plane samples actually show them; otherwise report the count as unavailable, not zero.

For application route attribution, calculate the `unscoped` share as `unscoped neon_sql + unscoped neon_auth counts` divided by all `neon_sql + neon_auth` counts in the same window. If that share exceeds 5%, report route attribution **INCOMPLETE** and do not make route-specific causal claims. Also mark the before/after route comparison **INCOMPLETE** if any of the three target baseline families has no comparable observations in one window; absence of traffic is not evidence of zero SQL cost.

Keep the privacy-filtered HTTP logs and the control-plane JSONL file only through aggregation, then delete them through the documented cleanup. Report a numerical consumption improvement only after the before/after windows have completed and their scope, traffic, and billing data are comparable. The target of under 70 CU-h/month (aspirationally under 50) remains unverified until a representative billing cycle confirms it.

Neon compute activity and CU-hours must be compared separately. Do not poll Postgres or run periodic `SELECT`/statistics queries for this observation; the sampler uses only the documented control-plane endpoint-list GET and does not query the database.
