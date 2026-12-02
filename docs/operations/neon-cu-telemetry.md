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
- The app writes low-cardinality aggregate counters to its local Docker stdout log once per minute when there were Neon HTTP calls. `neon_sql` counts actual driver HTTP fetches (a batch is one network call); `neon_auth` counts fetches to configured Neon Auth/JWKS origins. HTTP status is reduced to a class. A network failure is recorded as `network_error`.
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

Neon compute activity and CU-hours must be compared separately using the Neon control-plane API. Do not poll Postgres or run periodic `SELECT`/statistics queries for this observation; control-plane reads do not query the database.
