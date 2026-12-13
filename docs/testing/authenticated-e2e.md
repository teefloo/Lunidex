# Authenticated E2E status

Authenticated browser tests are paused while Lunidex moves to standalone Better Auth and PostgreSQL 17. The previous `lunidex-test` Neon Auth target, bootstrap workflow, schema-readiness process, and secret names are retired and must not be used. No current `npm run` command or CI job provisions or connects to that target.

The authenticated Playwright specs remain in the repository as migration-era test material, but they are force-skipped by `authE2EEnabled`. Their cleanup helper is fail-closed and cannot delete test accounts. The old schema bootstrap, readiness, count, cleanup, and app-launcher entrypoints under `scripts/e2e/` now exit before starting a process or making a database connection. A guard test verifies that each entrypoint fails closed before any database connection or SQL call.

Resume these tests only after a reviewed harness provisions a disposable local PostgreSQL 17 database with the Better Auth schema, uses a dedicated test-only secret and same-origin `/api/auth`, and verifies cleanup against that local database. The harness must never import production credentials or reach production. Until then, run the public and mocked-auth Playwright specs through the normal E2E workflow; account creation, password compatibility, session lifecycle, and persisted authenticated state are unverified by E2E.
