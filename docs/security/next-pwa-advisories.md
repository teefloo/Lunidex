# Production Dependency Advisory Assessment: `next-pwa` & Transitive Moderates

- **Date**: `2026-12-19`
- **Command**: `npm audit --omit=dev --audit-level=high`
- **Result**: Exit code **`0`** (`0` critical, `0` high, **`5` moderate** advisories remaining)
- **Status**: Accepted temporarily — **not reachable from untrusted input at production runtime**

---

## 1. Remaining Moderate Advisories

| Package | Installed version(s) | Direct / Transitive | Advisory | Severity | Runtime path |
| --- | --- | --- | --- | --- | --- |
| `@ducanh2912/next-pwa` | `10.2.9` | Direct (`next.config.ts:4`) | Via `semver`, `workbox-build`, `workbox-webpack-plugin` | Moderate | **Build-time webpack plugin only** |
| `glob` | `7.2.3` | Transitive (`@ducanh2912/next-pwa/node_modules/glob`) | [GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) (`<=14.0.5`) — Absolute `ignore` pattern bypassed when `root`/`cwd` contains braces | Moderate | **Build-time webpack plugin only** |
| `semver` | `7.6.3`, `6.3.1`, `7.8.5` | Transitive (`@ducanh2912/next-pwa`, top-level `semver`, `sharp`) | [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) (`>=6.0.0 <6.3.2`, `>=7.0.0 <7.8.6`) — ReDoS in range parsing | Moderate | **Build-time only / local version check** (see below) |
| `workbox-build` | `7.1.1`, `7.1.0` | Transitive (`@ducanh2912/next-pwa`, `workbox-webpack-plugin`) | Via `glob` | Moderate | **Build-time webpack plugin only** |
| `workbox-webpack-plugin` | `7.1.0` | Transitive (`@ducanh2912/next-pwa`) | Via `workbox-build` | Moderate | **Build-time webpack plugin only** |

---

## 2. Reachability & Risk Analysis

None of the 5 moderate advisories are reachable from untrusted user or network input in the production Next.js runtime:

1. **Build-time PWA chain (4 advisories: `@ducanh2912/next-pwa`, `glob`, `workbox-build`, `workbox-webpack-plugin`)**
   - `@ducanh2912/next-pwa` is imported exclusively in `next.config.ts:4` (`import withPWAInit from "@ducanh2912/next-pwa";`) to generate service worker assets during `next build --webpack`.
   - These packages do not execute inside Next.js Route Handlers, Server Components, Edge middleware/proxy, or client bundles.
   - `glob@7.2.3` only processes trusted local build paths within the repository during asset precache generation.
2. **`semver` (`7.6.3`, `6.3.1`, `7.8.5`)**
   - `semver@7.6.3` (nested under `@ducanh2912/next-pwa`) is confined to the build-time PWA plugin chain.
   - `semver@7.8.5` (nested under `sharp`) is used solely for internal, trusted local version comparisons (`process.versions.node`, `pkg.engines.node`, `globalVipsVersion`) — never with user-supplied version range strings.
   - `semver@6.3.1` (top-level) is likewise not exposed to untrusted input in application request handlers.

Therefore, practical exploitability of these 5 moderate advisories in production is **negligible** under the current architecture.

---

## 3. Why `npm audit fix --force` Is Explicitly Rejected

`npm audit` proposes a single semver-major "fix":

```json
{
  "name": "@ducanh2912/next-pwa",
  "version": "8.3.0",
  "isSemVerMajor": true
}
```

Downgrading from `@ducanh2912/next-pwa@10.2.9` to `8.3.0` is **explicitly rejected** because:

- It is a breaking major downgrade that predates Next.js 16 compatibility and current Workbox configuration behavior used by Lunidex.
- It introduces real regression risk to PWA builds, precaching, and offline fallback generation to chase non-reachable moderate advisories.
- Automated `npm audit fix --force` runs must not downgrade `@ducanh2912/next-pwa`.

---

## 4. Re-Evaluation Triggers

Revisit this assessment immediately when any of the following occurs:

1. **Upstream `@ducanh2912/next-pwa` release**: A new minor or major release updates `workbox-build`, `glob`, and `semver` past the affected ranges without breaking Next.js 16 builds.
2. **Serwist migration evaluation**: If/when Lunidex evaluates migrating from `@ducanh2912/next-pwa` to Serwist (or Next.js native PWA tooling), remove the legacy plugin chain as part of that migration.
3. **Severity escalation or runtime reachability**: Any of these packages receives a **high** or **critical** advisory, or a new dependency introduces a runtime code path passing untrusted input into `glob` or `semver`.
