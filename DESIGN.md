---
name: Lunidex
description: A localized Pokémon companion for Pokédex reference, team building, and Pokémon TCG collection tracking.
scope: Next.js web application
audited: 2026-12-31
source_of_truth:
  - src/app/globals.css
  - src/styles/global/
  - src/styles/shadcn-tailwind.css
  - src/components/ui/
  - src/components/layout/
  - src/components/home/
  - src/components/tcg/
  - src/app/[locale]/
  - src/app/(request-rendered)/
  - packages/core/src/types/pokemon.ts
  - src/lib/site.ts
---

# Design system Lunidex

This document defines the visual direction and the rules for new screens. The web application is a collection workspace for Pokémon cards, sealed products, and Pokémon reference tools. Artwork carries the product's personality while a clear editorial hierarchy makes catalogues, progress, and actions easy to use.

## Direction

### A field guide for collectors

Treat each screen as a considered catalogue page. Warm paper, quiet ink, generous alignment, and small specimen details make the interface feel collected and maintained. The Pokémon mark, official card illustrations, sprites, and type palette provide the color. Violet marks actions and selection throughout the product.

The home page introduces the collection and its tools through a distinct hero with room for real card artwork. In the workspace, shared page headings and navigation support quick movement between the Pokédex, collection, binders, wishlists, and builders. Keep the same color roles and type hierarchy in both places.

### Design principles

- Let card illustrations and Pokémon artwork occupy the strongest color and largest media area.
- Use editorial type, consistent alignment, and a predictable spacing rhythm to organize dense data.
- Apply violet to the primary action, current selection, progress, and keyboard focus.
- Keep borders, shadows, background texture, and gradients quiet. A visual effect belongs only where it explains hierarchy or media.
- Use Pokémon type, TCG rarity, and ownership colors for the data they describe.
- Keep information, navigation, and actions legible when labels become longer in another locale.

## Color and surfaces

These are the target semantic roles. Use the CSS custom properties in `src/styles/global/tokens.css` (imported by `src/app/globals.css`) as the implementation source of truth. If a value changes in CSS, update this document in the same change.

### Light theme

| Token | Value | Role |
| --- | --- | --- |
| `--background` | `#F5F3EC` | Archival matte paper page canvas |
| `--foreground` | `#111214` | Main text and headings |
| `--card` | `#FFFFFF` | Cards, panels, and menus |
| `--card-foreground` | `#111214` | Text on card surfaces |
| `--popover` | `#FFFFFF` | Floating menus and dialogs |
| `--popover-foreground` | `#111214` | Text on floating surfaces |
| `--muted` | `#EAE6DC` | Quiet fills and loading surfaces |
| `--muted-foreground` | `#575961` | Supporting copy and metadata |
| `--secondary` | `#EAE6DC` | Quiet controls and grouped utility areas |
| `--secondary-foreground` | `#111214` | Text on secondary surfaces |
| `--primary` | `#5140AD` | Primary actions, active state, progress, and focus |
| `--primary-foreground` | `#FFFFFF` | Text on primary surfaces |
| `--accent` | `#EEEBF8` | Soft selected and supporting surface |
| `--accent-foreground` | `#352B6C` | Text on accent surfaces |
| `--border` | `rgba(17, 18, 20, 0.12)` | Quiet boundary and separator |
| `--border-strong` | `rgba(17, 18, 20, 0.24)` | Emphasized boundary |
| `--input` | `rgba(17, 18, 20, 0.28)` | Visible boundary for inputs and controls |
| `--destructive` | `#B63348` | Errors and destructive actions |
| `--ring` | `#5140AD` | Keyboard focus indicator |

### Dark theme

| Token | Value | Role |
| --- | --- | --- |
| `--background` | `#090A0D` | Matte obsidian page canvas |
| `--foreground` | `#F5F5F2` | Main text and headings |
| `--card` | `#111317` | Cards, panels, and menus |
| `--card-foreground` | `#F5F5F2` | Text on card surfaces |
| `--popover` | `#111317` | Floating menus and dialogs |
| `--popover-foreground` | `#F5F5F2` | Text on floating surfaces |
| `--muted` | `#181B21` | Quiet fills and loading surfaces |
| `--muted-foreground` | `#9A9CA6` | Supporting copy and metadata |
| `--secondary` | `#181B21` | Quiet controls and grouped utility areas |
| `--secondary-foreground` | `#F5F5F2` | Text on secondary surfaces |
| `--primary` | `#C9B8FF` | Primary actions, active state, progress, and focus |
| `--primary-foreground` | `#141029` | Text on primary surfaces |
| `--accent` | `#231F33` | Soft selected and supporting surface |
| `--accent-foreground` | `#EDE8FF` | Text on accent surfaces |
| `--border` | `#22242A` | Quiet boundary and separator |
| `--border-strong` | `#3A3D47` | Emphasized boundary |
| `--input` | `#494D5A` | Visible boundary for inputs and controls |
| `--destructive` | `#FF8D9B` | Errors and destructive actions |
| `--ring` | `#C9B8FF` | Keyboard focus indicator |

Use color-mix or an existing semantic token to create tints. Use type colors from `TYPE_COLORS` in `packages/core/src/types/pokemon.ts` for type labels, active type filters, and charts. Keep unmuted rarity colors near their labels, swatches, or cards. Use the established action colors for favorites, teams, comparison, and ownership.

The public brand values in `src/lib/site.ts` remain part of the Lunidex mark, icons, and metadata. Page and app launch surfaces use the semantic canvas tokens above. Keep these contexts deliberate when editing the public integration colors.

## Type and information hierarchy

Keep Nunito and Pixelify Sans available through `src/app/root-layout-document.tsx`. The localized landing hero uses the locally hosted Uncut Sans bold face for Latin-script titles. Its CSS font is optional and is not preloaded. CJK titles continue through Nunito and the existing system fallback chain. Use Pixelify sparingly for the wordmark or a compact playful detail, and use the system monospace stack for card numbers, catalog IDs, and technical metadata. Uncut Sans is licensed under SIL Open Font License 1.1 and its license text is kept with the font asset in `src/lib/fonts/OFL.txt`.

| Level | Guidance |
| --- | --- |
| Page title | A clear left-aligned anchor, sized fluidly with `clamp()`, with room for long translated names |
| Section heading | 20–28px, concise, with a consistent rule or aligned section header where useful |
| Body | 14–17px with 1.5–1.7 line height |
| Metadata | 11–13px, muted ink, compact and readable |
| Micro-label | 10–12px, brief, used sparingly for catalog metadata and explicit state |

Do not use uppercase for paragraphs or long translated copy. Keep the reading measure comfortable and line-wrap all user and Pokémon names. Do not truncate meaningful titles to maintain a rigid card height. Compare text and control colors against both themes and meet WCAG AA contrast for normal-size text.

## Layout, spacing, and geometry

- Use an 8px spacing rhythm, with 4px reserved for small internal offsets.
- Center page content in the existing responsive page shell. Use about 24px gutters on wide screens and 16px at compact widths, respecting safe areas.
- Start grids with the minimum legible number of columns and expand with available width. Make search and filter controls wrap or open an intentional compact view when a row becomes tight.
- Use `10px` (`--radius-control: 0.625rem`) for controls and `14px` (`--radius-surface: 0.875rem`) for standard panels and cards. Use `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` for UI transitions. Reserve larger radii for artwork or a distinct feature showcase.
- Use one-pixel borders to group related content. Reserve shadows for a floating surface, dialog, or media that needs separation.
- Keep card actions and input controls at least 44px tall or wide for touch.
- Align headings, controls, counts, and artwork to the same content grid.

## Navigation and shared components

Reuse the established route registry, shared header, responsive navigation, page shell, Base UI primitives, and `cn()`. The current route should be clear through a foreground, text weight, small marker, or restrained tinted surface. Keep route groups recognizable and menu structure concise. At narrow widths, preserve the same destinations and labels in an accessible menu or compact navigation.

Use `PageHeader` or the established route-level heading structure for a page title, brief context, and optional primary action. Keep it open and compact enough for the page content to follow immediately. Prefer a named button or visible link for the strongest action. Keep icon-only controls accessible by name and show keyboard focus with `--ring`.

Use existing button, input, card, badge, dialog, sheet, tabs, progress, skeleton, and toast primitives. Extend their semantic variants when possible. Keep search fields and filter chips visibly distinct from results, show the selected filter in text or state, and provide a clear path to reset or edit a query. On empty states, state why the list is empty and show the next useful action. Loading and error states should preserve the content geometry and provide a recovery action when applicable.

## Collection imagery and data

- Preserve physical card ratios and show card art with `next/image`, meaningful alt text, and stable dimensions.
- Scale artwork to the available card region with `object-fit: contain`. Keep card name, set, number, language, ownership, and actions readable around it.
- Give binder and sealed product covers consistent media frames so mixed product art remains easy to browse.
- Use data colors only with the corresponding type, rarity, ownership, progress, or feedback label.
- Keep a visible hierarchy between the illustration, card name, set and number, collection state, and controls.
- Use artwork from existing product data or public assets. Do not invent CSS-drawn substitutes for card illustrations.

## Interaction and responsive behavior

Transitions should respond quickly and clarify a state change. Use short opacity, color, or small positional changes. Interactive cards can gain a subtle local lift or a border emphasis on pointer hover and keyboard focus. Keep any motion optional and do not animate large collections simultaneously.

Honor `prefers-reduced-motion` by removing parallax, tilt, long entrances, and looping motion. Preserve immediate state and content feedback. Provide visible focus, sufficient contrast, semantic landmarks, clear input labels, and keyboard-operable controls. Validate with long localized labels and names before finalizing a compact row.

The supported locales are `en`, `fr`, `es`, `de`, `it`, `ja`, `ko`, and `zh`. Get UI strings from the existing server or client translation helpers. Preserve locale-aware links, `next/image` behavior, server rendering, canonical metadata, and the established local-first behavior. Set each layout's `themeColor` to the corresponding page canvas, keep the PWA launch color on its existing brand token, and keep the error screen legible with the dark canvas and light ink.

## Implementation priorities

1. Establish shared light and dark color roles, typography, spacing, and surface boundaries.
2. Refine the navigation and page-heading pattern, then align the dashboard and top-level route hierarchy.
3. Give the home page and collection hub a clear artwork-led composition.
4. Apply the same hierarchy to Pokémon tools, deck/team builders, wishlists, sealed products, binders, and detail views.
5. Improve filters, empty, loading, and error states without changing the existing product behavior.
6. Check desktop, tablet, and phone widths, both themes, all existing locale mechanisms, keyboard use, and reduced motion.

Before adding a dependency or importing a copied component, check whether the existing primitive already covers the need. Any future exceptions should document the route, user need, and exact token or interaction used.

## CSS module map

`src/app/globals.css` is a thin `@import` orchestrator. Global styles live in ordered partials under `src/styles/global/` to preserve exact cascade order:

| Order | File | Responsibility |
| --- | --- | --- |
| 1 | `src/styles/global/tokens.css` | `@font-face` fallbacks, `@custom-variant dark`, `@theme`, `:root`, `.dark` tokens |
| 2 | `src/styles/global/base.css` | Touch-action defaults, `html`/`body` rules, heading typography defaults |
| 3 | `src/styles/global/components.css` | `@layer components`, `@keyframes`, scrollbars, `@utility` helpers, selection, reduced motion |
| 4 | `src/styles/global/navigation.css` | Global header "More" menu, `.tcg-*` local nav, `.primary-bottom-nav`, disclosures, `@theme inline` & `@layer base` |
| 5 | `src/styles/global/home.css` | Landing page styles (legacy + Archive Corridor + Field Lab) |
| 6 | `src/styles/global/pokedex.css` | `.pokedex-redesign` dark and light theme rules |
| 7 | `src/styles/global/shared-layout.css` | Global visual system, cobalt landing, `.site-footer`, `.site-header`, mobile sheet, contrast floor utilities |
| 8 | `src/styles/global/workspace-overrides.css` | Quiet collection workspace overrides and final overrides (loaded last) |
