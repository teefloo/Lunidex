# Supabase migration audit — 26 November 2026

This is a handoff snapshot, not authorization to cut over production. The detailed procedure and safety gates remain in [supabase-migration.md](./supabase-migration.md).

## Fresh independent observations

### GitHub and production

- [PR #78](https://github.com/teefloo/Lunidex/pull/78) is open and unmerged at `3d2b92a`; `origin/master` is `620d5b2`.
- The last successful OVH **deploy** found in Actions is run [#44906022100](https://github.com/teefloo/Lunidex/actions/runs/44906022100), source commit `d0f5e1a`, on 21 November. The successful 24 November runs [#45431300090](https://github.com/teefloo/Lunidex/actions/runs/45431300090) and [#45451211741](https://github.com/teefloo/Lunidex/actions/runs/45451211741) were preflights; their transfer/deployment steps were skipped.
- Public probes returned `/api/healthz` **200**, `/api/auth/get-session` **402**, and `/api/user-state` **401** without a session. The public `/en` HTML still mentions Neon. Together with the deployment settings below, this indicates production remains configured for Neon; it is not proof of the exact running image or digest.
- GitHub environment `ovh-production` still has the Neon public variable `NEXT_PUBLIC_NEON_AUTH_URL` and Neon server secret names (`NEON_DATABASE_URL`, `NEON_AUTH_*`); neither `NEXT_PUBLIC_SUPABASE_URL` nor `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_DATABASE_URL`, or `SUPABASE_SECRET_KEY` is present. `NEXT_PUBLIC_NEON_AUTH_URL` is the only public Auth key defined. `AUTO_DEPLOY_ENABLED` is absent and the workflow defaults it to `false`.
- Read-only SSH to `lunidex-deploy@51.255.40.19` failed with `Permission denied (publickey,password)`. Therefore the current OVH image/digest, active containers, loaded environment, CA mount, Caddy configuration and host/container logs remain unverified. The local Docker daemon is also unavailable; no test ran inside an OVH container.

### Supabase Lunidex project

- Project `Lunidex` (`vrovnfsdjfwuuomwsuvj`) is `ACTIVE_HEALTHY` in `eu-west-3`. Hosted migration history contains `20261125130741_lunidex_initial_schema` and `20261125130754_lunidex_rls_permissions`.
- Read-only Auth dashboard inspection: `Site URL` is `http://localhost:3000` and the redirect URL allowlist is empty. The confirmed Reset password template uses `{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=recovery`; with the current setting, recovery links point to localhost and cannot complete on the public site. Custom SMTP is enabled at `smtp.resend.com:465`, with sender name `Lunidex`. Email signup is enabled and requires email confirmation. Google and GitHub providers are disabled. No sender address, SMTP username or password is recorded here.
- Leaked-password protection is off. The dashboard says the feature requires Pro or higher; keep it off to honor the Free-plan/no-extra-cost constraint.
- No Auth setting was changed. User confirmation is pending before changing `Site URL` to `https://lunidex.app` and adding only `https://lunidex.app/**`, `https://www.lunidex.app/**`, and `http://localhost:3000/**` to the redirect allowlist.
- All **31/31** application tables have RLS enabled. Fourteen RLS advisor entries report no policies at INFO severity; this is the intended deny-all posture for tables not exposed to client roles. Inventory reports 12 routines, 33 triggers, 30 foreign keys and 2 views. Server SQL handlers still require explicit owner checks because their privileged connection bypasses RLS.
- The security advisor reports leaked-password protection is disabled and six foreign keys lack indexes. Review both before cutover; no hosted settings or schema were changed during this audit.
- Current hosted data is **not empty**: there are 2 Auth users. One has a synthetic-admin marker but does not use the reserved synthetic address pattern and has no `app.users`, profile or `user_state` row. A second, unmarked user owns one `app.users`, one profile and one `user_state` row, plus associated snapshots. Their origin is unverified. Do not delete, clean up, reset or import over this data without identifying it and obtaining explicit approval.

### Neon source and connection checks

- `NEON_SOURCE_DATABASE_URL` is absent. A read-only export attempt using the old runtime URL failed with SQLSTATE `53000`; it produced no export. No Neon data or identities have been migrated.
- A local Mac connection to Supabase through the configured pooler succeeded with the CA and `NODE_EXTRA_CA_CERTS`: strict TLS verified as TLS 1.3, the session was reused, and a read-only transaction completed. This does not validate the OVH container runtime.

## Previously recorded PR results — not repeated in this audit

- The PR description records CI and `supabase-local` passing on `3d2b92a`. It also reports a hosted synthetic signup, confirmation email, callback and password login succeeded; a fresh recovery email opened the reset form, but the final password submission remained pending. These are reports in the PR, not fresh browser tests.
- That description records `Site URL` as `http://localhost:3000` and Google/GitHub OAuth as unconfigured. The runbook's SMTP section still says no real confirmation or recovery email was delivered, which conflicts with the PR report. Confirm the current Supabase/Resend settings and repeat a controlled inbox test before relying on either record.
- No Supabase-compatible rollback image digest is recorded. The deployment gate in the runbook remains **NO-GO**.

## Local recovery fix

The recovery callback's GET passes `token_hash` to the localized reset page without verifying it. The page captures the credential in memory and removes it from the address bar. PostHog excludes `/auth` from event capture. A local retry defect remained: after `verifyOtp` consumed the link, a rejected `updateUser` caused the next form submission to replay the same one-time OTP.

The provider now remembers the verified hash and user ID in memory. On retry it checks the current Supabase user still matches that ID, then retries only the password update. Regression tests cover a rejected first update followed by a successful retry, and refusal when the active user changes. This does not replace the required browser test of a delivered recovery email.

## Local verification

- `npm run lint` — passed.
- `npm test` — passed, 180 files and 1,063 tests.
- `npm run build` — passed, including its TypeScript phase. Static generation logged a local Supabase TLS chain error (`SELF_SIGNED_CERT_IN_CHAIN`) while querying sealed-product sitemap data, then continued with that sitemap omitted; this was not a test from the OVH container.
- `npm run typecheck` — fails against generated `.next/types/validator.ts` for existing parallel-slot and layout-param types in `(request-rendered)/layout`, `pokemon/[name]/layout`, and `[locale]/layout`. The production build's own TypeScript phase passed. Recheck in a clean checkout; do not edit generated `.next` output to mask it.
- The worktree already had a `next-env.d.ts` change before this audit. It was preserved.

## Next actions

1. Restore read-only OVH access and identify the current image digest and source revision; inspect containers, environment variable names (never values), CA mount/`NODE_EXTRA_CA_CERTS`, and sanitized application/Caddy logs.
2. Identify the two existing Supabase Auth/data records and reconcile their provenance. Preserve both; confirm explicitly before any deletion or cleanup.
3. After user confirmation, set the Site URL and the three redirect patterns listed above. Then complete a fresh recovery from a controlled inbox in a browser, submit the new password, and sign in with it. Do not send credentials or the link in chat.
4. Re-run collection read/write and two-account ownership checks against the candidate application; verify no unintended synthetic rows remain.
5. When Neon access is restored, make and verify a consistent backup, then prepare a dry-run and checksum comparison. Do not import until source, target contents, Auth strategy and rollback gates are reviewed.
6. Publish and validate an immutable Supabase-compatible rollback image and digest. Do not merge or deploy until all runbook gates pass and the operator explicitly authorizes the cutover.
