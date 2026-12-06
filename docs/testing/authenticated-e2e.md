# Authenticated E2E on `lunidex-test`

Authenticated browser tests create synthetic accounts and write application state. The supplied isolated-target identity is project `steep-leaf-93377044`, branch `br-rough-breeze-bhn2q3r0`, endpoint `ep-billowing-field-bhazf2me`. The workflow pins the database endpoint and exact Neon Auth host. It does not independently query Neon control-plane project/branch metadata; reconfirm that association through the control plane if the endpoint changes.

## GitHub setup

Protect the GitHub Environment named exactly `lunidex-test` with a required reviewer. Store only these dedicated test values there; do not copy production secrets into it:

- `NEON_DATABASE_URL`
- `NEON_AUTH_BASE_URL`
- `NEON_AUTH_JWKS_URL`
- `NEON_AUTH_COOKIE_SECRET`
- `NEXT_PUBLIC_NEON_AUTH_URL`

The manual Playwright and schema jobs are choices in the existing `.github/workflows/playwright-e2e.yml` workflow. Select one of the two exact PR refs, `codex/tcg-binder-access-prerequisite` or `codex/tcg-demo-account-transfer`, and the matching `manual_target`. Authenticated E2E checks out only that selected branch, runs the read-only schema readiness check, then runs only its authenticated spec. It never installs SQL or runs migrations. GitHub only offers `workflow_dispatch` after the workflow exists on the default branch; when dispatched against a selected branch, the run uses that ref's version of the workflow.

The job shares the `lunidex-test-neon-schema` concurrency group with bootstrap, maps only the dedicated Neon connection/Auth secrets into internal `E2E_AUTH_TEST_NEON_*` variables, disables telemetry, and stores no Playwright screenshots, videos, traces, or artifacts. Locally it binds the app and browser to the already trusted origin `http://127.0.0.1:3000`; the browser calls the same-origin `/api/auth` proxy rather than a remote Auth endpoint. The readiness client reconstructs PostgreSQL connection fields from the URL and explicitly sets `PGSSLMODE=verify-full` (so standard URL parameters such as `sslmode=require` are validated but not passed through to `psql`), opens a read-only transaction with timeouts, and queries PostgreSQL catalogs only. It never reads table rows.

## One-time schema bootstrap

Choose `lunidex-test-preflight` first in the existing workflow. Bootstrap uses two pinned source trees: master `c27b24741c586fae9c4a03b244e9ac3bdefb1b40` for migrations 0001–0010 and repair source `5c6b9fb493d9a11897ebdaa810f01dbe13855199` for 0011–0012. The script has an explicit migration filename order, including both 0007 files. It refuses to proceed if either pinned source, either repair migration, the endpoint identity check, or the empty-schema check fails.

1. Dispatch with `manual_target=lunidex-test-preflight`. This checks the pinned migration files, endpoint identity, and emptiness of `public`, `app`, and `analytics` using catalog metadata only; it performs no writes.
2. Review that run's result and the migration source diff. Dispatch again with `manual_target=lunidex-test-bootstrap` and `schema_confirmation` exactly `BOOTSTRAP LUNIDEX-TEST WITH REVIEWED SCHEMA SHA 5c6b9fb493d9a11897ebdaa810f01dbe13855199`. The workflow repeats all checks before writing. GitHub Environment approval remains required.
3. Migration SQL runs in one PostgreSQL transaction with `ON_ERROR_STOP`; the bootstrap script normalizes only one optional outer `BEGIN`/`COMMIT` pair per file and refuses partial or repeated transaction wrappers and non-transactional statements. On failure it suppresses raw database output and the transaction rolls back.

The no-secret workflow job also runs the schema emptiness classifier against an ephemeral PostgreSQL service. It permits catalog objects only when `pg_depend` proves they are members of an installed extension; any non-extension relation, function, or type in `public`, `app`, or `analytics` blocks bootstrap. Connection/SQL failure, a non-empty app schema, and an unexpected metadata result receive separate safe classifications. No table rows or raw database errors are emitted.

The workflow never applies production migrations and has no Neon API token. PostgreSQL does not expose Neon project/branch control-plane IDs through portable catalog metadata; the expected project and branch labels were supplied for this test target, while the script verifies only the pinned database endpoint ID and exact Auth hostname at runtime. That endpoint-to-project/branch mapping has not been independently proven by this workflow and must be reconfirmed through Neon control-plane inspection if the endpoint changes.

## Local invocation

The preferred path is the reviewed GitHub workflow. The local launcher is available for a clean, isolated checkout after the schema-readiness command succeeds. It requires four internal variables mapped from the dedicated `NEON_DATABASE_URL`, `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`, and `NEON_AUTH_COOKIE_SECRET` values, maps the browser Auth URL to the local `/api/auth` proxy at the trusted `127.0.0.1:3000` origin, and passes only allowlisted test runtime values to Next. The Auth session-cookie flow does not require optional JWT issuer/audience values. Set `E2E_AUTH_TEST_SCHEMA_READY=1` only after `node scripts/e2e/check-lunidex-test-schema-readiness.mjs` succeeds; the launcher never applies migrations.

OAuth remains excluded because the available development provider is shared and has no synthetic test identity. Signup, sign-in, session persistence, binder save, demo transfer, account changes, retry, and account cleanup use generated `@example.test` accounts and the normal application UI.
