# Lunidex Agent Guide

## Scope and hierarchy

This file applies to the repository unless a closer `AGENTS.md` adds more specific rules. Before editing a subtree, check for active nested guides (excluding worktrees and temporary copies):

```bash
rg --files -g 'AGENTS.md' -g 'AGENT.md' -g '!.claude/**' -g '!tmp/**' -g '!.worktrees/**'
```

If `rg` is unavailable:

```bash
find . -not -path './.claude/*' -not -path './tmp/*' -not -path './.worktrees/*' -not -path './node_modules/*' -not -path './.next/*' -not -path './.git/*' \( -name 'AGENTS.md' -o -name 'AGENT.md' \) | sort
```

The nearest applicable guide supplements this one and describes only local constraints that differ. `PRODUCT.md` and `DESIGN.md` hold product context and visual design rules. User instructions take precedence; preserve unrelated work already present in the working tree.

## Project overview

Lunidex is a localized, local-first Pokémon dashboard and Pokémon TCG workspace (private npm-workspaces monorepo, MIT-licensed code):

- `src/`: Next.js 16 / React 19 web application (App Router, Tailwind CSS 4, Base UI, Framer Motion, TanStack Query, Zustand).
- `packages/core/`: `@primedex/core` portable TypeScript domain types and pure TCG/sealed-product helpers.
- `neon/migrations/`: historical source schema and migration history reconciled to PostgreSQL 17.
- `scripts/neon/`: Python schema-contract diagnostic and test scripts.
- `supabase/`: archived Deno Edge Function and historical security material (not the web runtime authentication/database path).
- `docs/`: product, design, deployment (`ovh-production.md`, `ovh-vps.md`, `postgres-backup-recovery.md`), and technical guides.

Web display preferences persist locally in IndexedDB; authenticated workspace data syncs via server API to PostgreSQL 17 using standalone Better Auth. Remote Pokémon data comes from PokéAPI (REST/GraphQL) and Pokémon TCG data from TCGdex through `src/lib/api/`.

## Compatibility-sensitive names

Use `Lunidex` for visible product copy, documentation, metadata, and agent descriptions. Preserve these historical technical identifiers unless a deliberate compatibility migration is part of the task:

- `primedex`, `@primedex/core`, and their import paths;
- `usePrimeDexStore`, `src/store/primedex.ts`, `primedex-*` storage/cookie keys, route slugs, and existing public domains.

Do not rename those identifiers as part of a visible rebrand; persisted data and deployments depend on them.

## Setup and environment

- Use Node.js 22 (`engines.node: "22.x"`) and npm with the committed `package-lock.json`. Do not add a second package manager or lockfile.
- Install reproducibly with `npm ci`. `postinstall` automatically runs `node scripts/patch-next-control-flow-errors.mjs`.
- Copy `.env.example` to `.env.local` (ignored, never committed) for optional local configuration.
- Current runtime variables (from `.env.example`; server-only unless prefixed `NEXT_PUBLIC_`):
  - **App/dev**: `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_ENABLE_AGENTATION` (dev overlay on port 4747; keep production CSP strict), `NEXT_PUBLIC_GOOGLE_VERIFICATION`.
  - **Auth & DB**: `DATABASE_URL`, `DATABASE_POOL_MAX`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `BETTER_AUTH_TRUSTED_ORIGINS`, `BETTER_AUTH_EMAIL_VERIFICATION_CUTOFF`, `NEXT_PUBLIC_BETTER_AUTH_ENABLED`, optional `NEXT_PUBLIC_GOOGLE_OAUTH_ENABLED` / `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, and `NEXT_PUBLIC_GITHUB_OAUTH_ENABLED` / `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`.
  - **Email (Resend)**: `RESEND_API_KEY`, `CONTACT_TO_EMAIL`, `CONTACT_FROM_EMAIL`, `AUTH_FROM_EMAIL`.
  - **Observability**: PostHog (`NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN`, `NEXT_PUBLIC_POSTHOG_HOST`, `NEXT_PUBLIC_POSTHOG_ENABLED`, `NEXT_PUBLIC_POSTHOG_ENVIRONMENT`, `NEXT_PUBLIC_POSTHOG_REPLAY_SAMPLE_RATE`, `NEXT_PUBLIC_APP_RELEASE`) and Sentry (`NEXT_PUBLIC_SENTRY_*`, server/build-only `SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, etc.).
  - **Self-hosted cron & Web Push**: `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (public), `LUNIDEX_VAPID_PRIVATE_KEY`, `LUNIDEX_VAPID_SUBJECT`, `LUNIDEX_CRON_SECRET` (server-only).
- Without database/auth configuration, public reference pages remain usable and account/cloud features degrade cleanly.

## Commands

Run commands from the repository root:

| Purpose | Command |
| --- | --- |
| Web development | `npm run dev` |
| Production build | `npm run build` |
| Serve standalone production build | `npm run start` |
| Lint web and core sources | `npm run lint` |
| Type-check web workspace | `npm run typecheck` |
| Type-check shared core | `npx tsc --project packages/core/tsconfig.json --noEmit` |
| Run Vitest unit/integration suite | `npm test` |
| Test Next.js control-flow patch | `npm run test:next-patch` |
| Run SEO checks | `npm run seo:check` |
| Playwright E2E (public specs) | `npm run test:e2e` |
| Playwright custom TCG collections | `npm run test:e2e:tcg-custom` |
| Playwright visual regression | `npm run test:e2e:visual` |
| Mobile/PWA checks | `npm run test:mobile` (`:setup`, `:preflight`, `:helpers`, `:install-webkit`, `:webkit`, `:pwa`, `:ios`) |

`npm run dev` and `npm run build` intentionally pass `--webpack`; keep that flag even though `next.config.ts` also declares a Turbopack root. `npm run start` executes `node .next/standalone/server.js`.

## Verification and CI

`.github/workflows/ci.yml` runs on Node 22 with a PostgreSQL 17 service container:

1. `npm ci`
2. `npm audit --omit=dev --audit-level=high`
3. `npm run lint`
4. `npm run typecheck`
5. `npm test`
6. Deployment safety tests under `scripts/deployment/` (Python `unittest`, Node `--test`, and `bash scripts/deployment/test-production-cron-controls.sh`)
7. `node --test scripts/patch-next-control-flow-errors.test.mjs`
8. `npm run seo:check`
9. `npm run build`
10. Standalone smoke tests (`scripts/test-tcg-card-page-response.mjs`, `scripts/test-sitemap-cache-standalone.mjs`, `scripts/ci/smoke-standalone.mjs`)
11. `npx tsc --project packages/core/tsconfig.json --noEmit`

Run the checks relevant to your change (and the CI sequence for broad handoffs). Fix related lint, type, and test failures instead of ignoring them. Do not substitute web-only checks for database or deployment safety checks.

## Tests

- **Vitest**: `vitest.config.ts` uses `environment: 'node'`, aliases `@/` and `@primedex/core`, and runs `src/**/*.test.ts` and `packages/core/src/**/*.test.ts`. Run `npm test` or `npx vitest run path/to/file.test.ts`. CI runs `npm test`.
- **Playwright E2E**: `playwright.config.ts` runs public specs in `e2e/*.spec.ts` (ignoring `**/tcg-authenticated-*.spec.ts` unless `E2E_AUTH_TESTS=1`). Authenticated E2E is strictly opt-in for a disposable local PostgreSQL 17 + Better Auth harness (`E2E_AUTH_TESTS=1`, `E2E_AUTH_TEST_LOCAL=1`, `E2E_AUTH_TEST_ENVIRONMENT=lunidex-test`, `E2E_AUTH_TEST_TELEMETRY_DISABLED=1`, `E2E_AUTH_TEST_SCHEMA_READY=1`, plus `E2E_AUTH_TEST_DATABASE_URL` and `E2E_AUTH_TEST_BETTER_AUTH_SECRET`).
- **Node & Python tests**: `npm run test:next-patch`, `npm run test:mobile:helpers`, `scripts/deployment/*.test.mjs`, `scripts/deployment/test-production-cron-controls.sh`, and `python3 -m unittest discover -s scripts/deployment ...`.

## Application architecture

- Prefer React Server Components. Add `'use client'` only at the smallest leaf that needs hooks, browser APIs, event handlers, animation, or local state.
- Routes live in `src/app/` (most request-rendered routes and API handlers live under `src/app/(request-rendered)/`, with `src/app/api/tcg/` holding `custom-collections` and `showcase`). Reusable UI lives in `src/components/`, API modules/helpers in `src/lib/`, and the web store in `src/store/primedex.ts`.
- Use `@/` for web imports and `@primedex/core` (and its export-map deep imports) for portable domain logic.
- `src/app/providers.tsx` sets TanStack Query defaults: `staleTime: 10 * 60 * 1000`, `gcTime` is `Infinity` on the server and 60 minutes in browsers (`queryGcTimeForRuntime`), `retry: 1`, `refetchOnWindowFocus: false`, and `refetchOnReconnect: true`.
- Centralize API calls in `src/lib/api/`; do not add ad hoc `fetch` or Axios calls in presentational components.
- Persist only IDs, primitives, filters, and small user-owned records in Zustand (never complete PokéAPI, TCGdex, or GraphQL responses). Check `_hasHydrated` before making UI/effect decisions based on persisted state.
- Keep `src/lib/auth/` (Better Auth) and `src/lib/database/postgres.ts` (PostgreSQL 17 via `pg`/`kysely`) server-only. `src/lib/supabase/` is a retained compatibility path (sync state, custom collection layout cache, leaderboard client).

## Routing, localization, SEO, and UI

- The 8 supported web locales are `en`, `fr`, `es`, `de`, `it`, `ja`, `ko`, and `zh` (`README.pt.md` is README-only, not a web UI locale). Keep `src/lib/languages.ts`, core language data, `src/lib/i18n/`, `src/proxy.ts`, metadata, sitemap, and `hreflang` synchronized.
- `src/proxy.ts` redirects unprefixed routes and rewrites locale-prefixed routes (forwarding the `x-primedex-lang` header and `primedex-lang` cookie). Build client-side internal links with `useLocaleHref`.
- Use `@/lib/i18n` / `useTranslation` in client code and `@/lib/server-i18n` in server components and metadata. Do not hard-code new user-facing strings.
- Preserve canonical URLs, `hreflang`, JSON-LD, Open Graph, `llms.txt`, `ai.txt`, OpenSearch, and `robots` behavior when modifying routes or metadata.
- Use strict TypeScript (no `any` or broad untyped records); prefer named exports for new reusable code.
- Tailwind CSS 4 is loaded through `@import "tailwindcss"` in `src/app/globals.css`, which imports `tw-animate-css`, `../styles/shadcn-tailwind.css`, and ordered partials under `src/styles/global/` (`tokens.css` → `base.css` → `components.css` → `navigation.css` → `home.css` → `pokedex.css` → `shared-layout.css` → `workspace-overrides.css`). Add styles to the matching partial rather than appending to `globals.css`. Reuse `base-nova` primitives and `cn()`. Do not add `tailwind.config.js` or Prettier configuration.
- Use `next/image` with meaningful alt text. Keep icon-only controls accessible with ≥44×44 touch targets, visible keyboard focus, SSR safety, and reduced-motion support.
- `eslint.config.mjs` ignores generated PWA files (`public/sw.js`, `public/workbox-*.js`, `public/fallback-*.js`), `**/*_Conflict.*`, `tmp/**`, and `.claude/**`.

## Security, data boundaries, and deployment

- Keep `DATABASE_URL`, `BETTER_AUTH_SECRET`, OAuth client secrets, `RESEND_API_KEY`, `LUNIDEX_CRON_SECRET`, `LUNIDEX_VAPID_PRIVATE_KEY`, and `SENTRY_AUTH_TOKEN` strictly server-only. Never commit, log, expose, or put them in `NEXT_PUBLIC_*` variables.
- Authenticate via Better Auth (`src/lib/auth/`) and enforce ownership server-side; never trust client-supplied `user_id`.
- Keep security headers and CSP in `next.config.ts` strict. Treat authenticated, personalized, and mutation responses as non-public.
- Do not hand-edit generated PWA outputs (`public/sw.js`, `public/workbox-*.js`, `public/fallback-*.js`); edit their source/configuration instead.
- Production deploys on an OVH VPS managed via Coolify (`compose.coolify.yaml`, Caddy reverse proxy, digest-pinned GHCR images). Independent recovery uses `compose.production.yaml` and `scripts/deployment/`.

## Delivery rules

- Keep commits focused. Pull request titles use `[component] Brief description`, for example `[pokemon] Add shiny toggle to card`.
- Do not merge, force-push, deploy, apply a production migration, or invoke another consequential external action without explicit confirmation.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
