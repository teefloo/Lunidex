<!-- prettier-ignore -->
<div align="center">

<img src="./public/icon-512.png" alt="Lunidex logo" width="80" />

# Lunidex

**A focused Pokémon workspace for players, trainers, and TCG collectors.**

[![Live app](https://img.shields.io/badge/Live-lunidex.app-ef4440?style=flat-square)](https://lunidex.app)
[![CI](https://img.shields.io/github/actions/workflow/status/teefloo/Lunidex/ci.yml?style=flat-square&label=CI)](https://github.com/teefloo/Lunidex/actions/workflows/ci.yml)
[![Node.js 22](https://img.shields.io/badge/Node.js-22-3c873a?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![React 19](https://img.shields.io/badge/React-19-149eca?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript 5](https://img.shields.io/badge/TypeScript-5-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

[Live app](https://lunidex.app) · [Repository](https://github.com/teefloo/Lunidex) · [Issues](https://github.com/teefloo/Lunidex/issues)

[Overview](#overview) · [Features](#features) · [Quick start](#quick-start) · [Configuration](#configuration) · [Architecture](#architecture) · [Deployment](#deployment)

<img src="./public/screenshot-desktop.png" alt="Lunidex desktop Pokédex and collection dashboard" width="840" />

</div>

<!-- README-I18N:START -->

**English** · [Français](./README.fr.md) · [Español](./README.es.md) · [Deutsch](./README.de.md) · [Italiano](./README.it.md) · [日本語](./README.ja.md) · [한국어](./README.ko.md) · [中文](./README.zh.md) · [Português](./README.pt.md)

<!-- README-I18N:END -->

## Overview

Lunidex is an independent, open-source npm-workspaces monorepo centered on Pokémon TCG collection tracking, with a Pokédex, team-building utilities, and an account-backed personal workspace.

Lunidex is open-source software distributed under the MIT License. See [`LICENSE`](./LICENSE) for the complete license text.

The web app exposes Pokémon records from its configured PokéAPI data source and supports eight interface locales: English, French, Spanish, German, Italian, Japanese, Korean, and Simplified Chinese. Portuguese is available as a translated repository README, but is not a web UI locale.

Public reference pages work without an account. The personal workspace—favorites, caught Pokémon, teams, quiz progress, TCG collections, wishlists, saved searches, notes, decks, and related features—uses standalone Better Auth and PostgreSQL 17 when configured and synchronized. Web display preferences use IndexedDB.

> [!NOTE]
> Pokémon, Pokémon character names, trademarks, artwork, imagery, and related intellectual property belong to their respective rights holders. Lunidex is an independent fan project and is not affiliated with, endorsed by, sponsored by, or otherwise officially connected with Nintendo, Creatures Inc., GAME FREAK inc., or The Pokémon Company.

<div align="center">
  <img src="./public/screenshot-mobile.png" alt="Lunidex mobile Pokédex view" width="280" />
</div>

## Features

| Area | What you can do |
| --- | --- |
| **Pokédex and reference** | Browse and filter Pokémon records exposed by the configured data source; inspect stats, types, abilities, moves, evolutions, forms, encounters, sprites, and localized species data. Search moves, abilities, and items. |
| **Team and battle lab** | Build teams of up to six, analyze type and move coverage, review synergy and roles, compare up to three Pokémon, use the 18-type chart, plan EVs and IVs, calculate breeding outcomes, and run a Gen 9 battle simulator. |
| **Progress and play** | Track favorites, caught Pokémon, Living Dex progress, activity, badges, and quiz statistics. Play three quiz challenges across three game modes, including daily runs, and track a Nuzlocke run. |
| **Sharing and social tools** | Import Pokémon recognized from Showdown text, export team images, share read-only team links, create public profiles, manage friends, view quiz leaderboards, and use account-backed battle rooms. |
| **Pokémon TCG workspace** | Browse cards and sets, filter the catalog, compare cards, track owned and wanted cards, review set progress, save searches and notes, build decks, and display upstream price fields when TCGdex provides them. |
| **PWA and persistence** | Install the web app as a PWA. The service worker caches the app shell and selected upstream resources for resilient repeat visits, while account data remains behind the server API. |

## Explore the app

Replace `en` with any supported locale: `en`, `fr`, `es`, `de`, `it`, `ja`, `ko`, or `zh`.

| Surface | Route |
| --- | --- |
| Home | [`/en`](https://lunidex.app/en) |
| Pokédex | [`/en/pokedex`](https://lunidex.app/en/pokedex) |
| Pokémon detail | [`/en/pokemon/pikachu`](https://lunidex.app/en/pokemon/pikachu) |
| Team builder | [`/en/team`](https://lunidex.app/en/team) |
| Type chart | [`/en/types`](https://lunidex.app/en/types) |
| Quiz | [`/en/quiz`](https://lunidex.app/en/quiz) |
| Battle simulator | [`/en/battle`](https://lunidex.app/en/battle) |
| TCG catalog | [`/en/tcg`](https://lunidex.app/en/tcg) |
| TCG collection | [`/en/tcg/collection`](https://lunidex.app/en/tcg/collection) |
| Dashboard | [`/en/dashboard`](https://lunidex.app/en/dashboard) |

Collection, dashboard, social, and other personal surfaces may require an authenticated sync session.

## Quick start

### Prerequisites

- [Node.js](https://nodejs.org/) 22
- npm and the committed `package-lock.json`
- [Git](https://git-scm.com/)

Clone the repository, install the workspaces, and start the web app:

```bash
git clone https://github.com/teefloo/Lunidex.git
cd Lunidex
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The locale proxy redirects an unprefixed URL to a supported locale such as `/en`, using the `primedex-lang` cookie or the browser language when available.

> [!IMPORTANT]
> Development and production builds intentionally use webpack: `npm run dev` runs `next dev --webpack`, and `npm run build` runs `next build --webpack`. Keep the flag even though the Next.js configuration also declares a Turbopack root.

## Configuration

No environment variables are required for public reference browsing. Copy the template when enabling optional account, server, contact, push, or development integrations:

```bash
cp .env.example .env.local
```

| Variable(s) | Scope | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | Web / public | Canonical site and API base URL. Defaults to `https://lunidex.app`. |
| `NEXT_PUBLIC_BETTER_AUTH_ENABLED` | Web / public | Enables standalone Better Auth client UI when set to `true`. |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `BETTER_AUTH_TRUSTED_ORIGINS` | Server-only | Standalone Better Auth signing secret, canonical base URL, and trusted origins. |
| `BETTER_AUTH_EMAIL_VERIFICATION_CUTOFF` | Server-only | UTC ISO timestamp cutoff distinguishing legacy accounts from new signups requiring email verification. |
| `DATABASE_URL`, `DATABASE_POOL_MAX` | Server-only | PostgreSQL 17 connection string (`lunidex-postgres` on `lunidex_backend` in production) and pool size (`1–30`, default `10`). |
| `NEXT_PUBLIC_GOOGLE_OAUTH_ENABLED`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Public flag + Server secret | Optional Google OAuth sign-in configuration. |
| `NEXT_PUBLIC_GITHUB_OAUTH_ENABLED`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Public flag + Server secret | Optional GitHub OAuth sign-in configuration. |
| `NEXT_PUBLIC_GOOGLE_VERIFICATION` | Web / public | Optional Google Search Console verification value. |
| `NEXT_PUBLIC_ENABLE_AGENTATION` | Development | Enables the Agentation UI-review overlay when set to `true`. |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Web / public | Optional browser push subscription key. |
| `LUNIDEX_VAPID_PRIVATE_KEY`, `LUNIDEX_VAPID_SUBJECT` | Server-only | Optional server-side Web Push delivery configuration. |
| `LUNIDEX_CRON_SECRET` | Server-only | Bearer secret authorizing self-hosted scheduled API routes. |
| `RESEND_API_KEY`, `CONTACT_TO_EMAIL`, `CONTACT_FROM_EMAIL`, `AUTH_FROM_EMAIL` | Server-only | Contact-form and auth verification/password-reset email delivery via Resend. |

> [!WARNING]
> Never expose connection strings, `BETTER_AUTH_SECRET`, OAuth client secrets, `LUNIDEX_CRON_SECRET`, VAPID private material, or Resend keys through `NEXT_PUBLIC_*`, source files, logs, or commits.

<details>
<summary><strong>Enable Agentation during development</strong></summary>

Add this value to `.env.local` and restart the dev server:

```dotenv
NEXT_PUBLIC_ENABLE_AGENTATION=true
```

The development helper uses `http://localhost:4747`; its development origin and CSP support are already configured.

</details>

## Scripts

Run root commands from the repository root:

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Next.js development server. |
| `npm run build` | Create a production build. |
| `npm run start` | Serve the production build. |
| `npm run lint` | Lint web and core sources. |
| `npm run typecheck` | Type-check the web workspace. |
| `npx tsc --project packages/core/tsconfig.json --noEmit` | Type-check `@primedex/core`. |
| `npm run db:neon:export` | Export the retained source data for migration. |
| `npm run db:neon:import` | Apply the Neon schema and import a prepared export. |
| `npm run db:neon:verify` | Compare the source and Neon migration result. |

> [!WARNING]
> The Neon import and verification commands access external databases. Read [`neon/AGENTS.md`](./neon/AGENTS.md) and [`scripts/neon/AGENTS.md`](./scripts/neon/AGENTS.md) first, and use an approved disposable or staging target.

The CI workflow in `.github/workflows/ci.yml` installs dependencies, runs lint, type-checking, SEO validation, and the production build.

## Architecture

```text
.
├── src/                 Next.js 16 / React 19 web application
├── packages/core/       `@primedex/core` portable domain types and TCG/sealed-product helpers
├── neon/migrations/     Historical source schema & migration history (reconciled to PostgreSQL 17)
├── supabase/            Archived Edge Function and historical security material
├── scripts/neon/        Controlled export, import, and verification scripts
├── public/              PWA icons, screenshots, card assets, and static files
└── docs/                Product, design, migration, audit, and implementation notes
```

```text
Web (Next.js App Router)
  ├── Server and client route components
  ├── TanStack Query ──▶ shared API clients ──▶ PokéAPI + TCGdex
  ├── Zustand ──▶ IndexedDB display preferences
  └── Route Handlers ──▶ Better Auth + PostgreSQL 17 (OVH VPS)

```

Key boundaries:

- **Web:** Next.js 16 App Router, React 19, TypeScript, Tailwind CSS 4, Base UI, Framer Motion, TanStack Query, and the PWA layer.
- **Shared core:** the web app uses portable domain types and pure TCG/sealed-product helpers.
- **Data access:** web requests go through the centralized API façade in src/lib/api; presentational components do not add ad hoc API clients.
- **Persistence:** web display preferences use IndexedDB with a browser fallback. Authenticated workspace data syncs through the server API and is stored in PostgreSQL 17 (`user_state`).
- **Localization:** locale-prefixed routes and translation bundles support `en`, `fr`, `es`, `de`, `it`, `ja`, `ko`, and `zh`.

> [!IMPORTANT]
> Lunidex is the visible product name, but primedex, `@primedex/core`, `usePrimeDexStore`, storage keys, route slugs, and existing public domains are compatibility-sensitive historical identifiers. Keep them unchanged unless a deliberate migration is part of the task.

## Data sources and attribution

| Source | Used for |
| --- | --- |
| [PokéAPI](https://pokeapi.co/) REST and GraphQL | Pokémon, species text, stats, types, moves, abilities, evolutions, encounters, and localized names. |
| [PokéAPI sprites](https://github.com/PokeAPI/sprites) | Pokémon and item sprites and related artwork assets. |
| [TCGdex](https://www.tcgdex.net/) | Pokémon TCG cards, sets, rarities, images, catalog fields, and price fields when supplied upstream. |
| PostgreSQL 17 + Better Auth | Standalone authentication, user state, profiles, friends, leaderboards, battle rooms, and server-backed workspace features on the OVH VPS (`lunidex-postgres` on `lunidex_backend`). |

Upstream availability, localized coverage, images, and price fields can change. Lunidex is not a card marketplace and does not guarantee market valuations or price-history coverage.

The original Lunidex code is distributed under the MIT License in [`LICENSE`](./LICENSE). The MIT License does not cover Pokémon intellectual property, artwork, imagery, game data, or other third-party materials; those remain subject to their respective owners and source terms.

## Deployment

Lunidex production runs on an OVH VPS-1 (`2 vCPU`, `4 GiB` RAM, `2 GiB` swap) managed via Coolify (`https://coolify.teeflo.me`, `Custom (None)` build pack) using [`compose.coolify.yaml`](./compose.coolify.yaml):

- **CI/CD pipeline:** GitHub Actions builds digest-pinned `linux/amd64` images, pushes them to GHCR, and triggers Coolify deployment when `COOLIFY_DEPLOY_ENABLED=true`.
- **Runtime stack:** Next.js 16 (`lunidex-production-app`), PostgreSQL 17 (`lunidex-postgres` on the private `lunidex_backend` network), standalone Better Auth, Resend transactional email, Caddy reverse proxy (`lunidex-caddy`), and MCP Lunidex (`mcp.lunidex.app`).
- **Backups & recovery:** Off-VPS encrypted PostgreSQL backups are handled by Octo (`gdrive:LunidexBackups/`). Independent VPS recovery without Coolify uses `/opt/lunidex-production/compose.production.yaml` and `rollback-production.sh` with the PostgreSQL 17 baseline.

See the [OVH production runbook](./docs/deployment/ovh-production.md), [OVH VPS guide](./docs/deployment/ovh-vps.md), and [PostgreSQL backup & recovery guide](./docs/deployment/postgres-backup-recovery.md) for details.

## Related docs

- [Product context](./PRODUCT.md)
- [Design system](./DESIGN.md)
- [Neon migration runbook](./docs/neon-migration.md)
- [Technical guides](./docs/README.md) (TCGdex, PokéAPI, Next.js, and localization)
- [GitHub issues](https://github.com/teefloo/Lunidex/issues)
