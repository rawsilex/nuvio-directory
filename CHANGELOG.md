# Changelog

All notable changes to the Nuvio Community Directory are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Developer accounts, managed from a new **Developers** admin section.
- Developer portal at `/developer/`. Text edits publish immediately; link changes go through the review queue.

### Security
- Passwords are hashed with scrypt, sessions are stored hashed, and login, password change and link submissions are rate limited.
- The public submit API rejects contact handles starting with `dev:`, which identifies developer submissions.

## [1.5.0] - 2026-12-29

### Changed
- Unified the brand lockup across Public Header, Admin Topbar, Sidebar, Drawer, and Login using `nuvio-wordmark.webp` with a subtle `Console` pill and shared `--surface-sheen` elevation token so both sides feel like one app.
- Added a frosted native mobile bottom tab bar (`Overview`, `Entries`, `Review` with live pending badge, `Analytics`) on `< 1024px` while keeping the left-side `[☰]` hamburger button and slide-over drawer.
- Replaced disconnected KPI and Quick Action card grids on Overview and Analytics with calm hairline-divided grouped surfaces (`adm-kpi-strip` and `adm-quick-grid`), clickable KPI cells, desktop header quick links (`View Site`, `Manage`), and shared `auditMeta()` labels across Overview and System Audit Log.
- Upgraded Announcements composer with a live mini public-header preview frame (`adm-preview-frame`) and single-row footer (`Edit` | live switch | `Delete`) with in-place state sync.
- Upgraded `EntryActionSheet` to grouped inset sections matching native mobile sheets, refined `40px` ringed entry avatars, and calmer desktop row actions on rest.
- Tightened the public mobile hero `Live` stats pill to stay on one crisp line, harmonized `<h1>` typography across `/addons/` and `/languages/[lang]/`, and elevated public mobile filter controls with shared sheen elevation.
- Mounted the Admin slide-over drawer directly under `<body>` with smooth left-edge transitions (`220ms cubic-bezier(0.16, 1, 0.3, 1)`), frosted backdrop fade, body scroll-lock, focus restoration, and clean close on backdrop tap, `Escape`, nav link tap, or desktop resize (`>= 1024px`).
- Added persistent cross-document view-transition names (`adm-topbar`, `adm-sidebar`, `adm-tabbar`, `adm-main`) so only `<main>` cross-fades and settles while the shell remains steady, paired with explicit `background-color: var(--bg-canvas)` on `html`, `body`, `::view-transition`, `::view-transition-old(root)`, and `::view-transition-new(root)`.
- Added CSP-safe GET-only `<link rel="prefetch">` on `pointerdown`/`mouseenter` for same-origin admin section links.
- Replaced pill-in-pill filter tabs on Entries and Submissions with a sleek scrollable underline tab bar, added a search clear (`×`) button and empty-filter state with 1-tap `Clear filters`, and bumped mobile row menu buttons to `40px`.
- Upgraded Admin toasts to frosted glass (positioned cleanly above the mobile bottom tab bar) with tap-to-dismiss and duplicate-message deduplication, added a pulsing indicator for active probe chips, and styled `<select class="adm-input">` controls with custom chevrons.

### Added
- Added a confirmation bottom sheet (`#revoke-dialog`) before revoking all active sessions in System Danger Zone.

### Fixed
- Avoided unnecessary DOM node re-appending in `src/scripts/directory.ts` when switching `All | Plugins | Add-ons` without changing sort order, preventing mobile image repaint flicker.
- Raised `.mobile-filter-select` mobile font size to `16px` to prevent iOS Safari auto-zoom and extended `-webkit-tap-highlight-color: transparent` to `label`, `summary`, `select`, and checkboxes.
- Fixed scraper count pluralization (`1 scraper` vs `N scrapers`) in probe status messages across Entries, Entry Modal, and Submissions.
- Scoped remaining `:hover` rules inside `@media (hover: hover)` across admin stylesheets and replaced the warning-tinted `#sync-result` strip with neutral/semantic status styling.
- Shortened the mobile submission review note placeholder to prevent horizontal clipping on narrow screens.

## [1.4.1] - 2026-12-29

### Fixed
- Eliminated the public mobile black flash when switching between `All`, `Plugins`, and `Add-ons` by removing root-level `startViewTransition` on client-side filter toggles and painting `::view-transition` explicitly with `var(--bg-canvas)` for cross-document navigations.
- Fixed Admin Overview grammar (`1 offline entry needs attention`, `1 submission`, `1 link click`) and replaced the misleading red dot on `Paused / held: 0` with a neutral muted dot (`amber` only when `> 0`).
- Clarified the Overview analytics KPI from `7-day activity` (`views + copies + configures` vs `1 actions`) to honest `7-day views` with link clicks counted below.
- Renamed the Quick Actions tile from `Announcements` (which truncated to `Announceme...` on mobile) to `Banners`.
- Removed the duplicate `• 1 offline` pill next to the Overview heading when the attention row already reports offline entries.

### Changed
- Removed purple/cyan radial ambient washes and gradient chart fills from the Admin Console so its matte neutral dark charcoal and light canvas match the public site exactly.
- Replaced loud tinted alert banners on Overview with calm matte elevated rows and removed nested bordered icon boxes inside Quick Actions, Recent Activity, and System Tools.
- Scoped hover states inside `@media (hover: hover)` across public and admin stylesheets so tapped mobile controls do not stick in hover tint states.

## [1.4.0] - 2026-12-29

### Changed
- Unified the Admin Console with Nuvio's visual DNA: elevated `16px` rounded surfaces with soft translucent borders and subtle inner sheen (strictly 1 bordered layer), ambient radial brand washes on Login and Overview, frosted glass chrome, matching pill primary/secondary CTAs, rounded pill search inputs, and Nuvio's gradient bar fill on Analytics.
- Upgraded Admin branding across the sticky `56px` mobile header, frosted slide-over drawer, desktop sidebar, and Admin Login with the official Nuvio icon mark and sleek `Console` pill matching the public `Live index` indicator.
- Upgraded Overview with a health status pill, balanced `2×2` elevated KPI tiles, subtle accent/amber Action Needed strips, a `2×2` Quick Actions grid, and a grouped Recent Activity surface with category icon badges.
- Upgraded Entries to one elevated list surface with `38px` rounded-`[10px]` icon tiles, glowing status dots, bounded scrollable pill filter tabs, public-matched pill search bar, and a frosted bottom Entry Action Sheet.
- Upgraded Submissions to individual elevated cards with mode/type pills, hairline metadata, pill **Test Manifest** + inline status chip, and thumb-friendly **Approve & Publish** + paired **Hold**/**Reject** actions.
- Upgraded Announcements, System, and Entry Modal to cohesive elevated surfaces, frosted bottom sheets (`rounded-t-[20px]` mobile / `rounded-2xl` desktop), icon-backed tools rows, and a distinct muted-red Danger Zone.
- Split dialog/sheet styles from `src/styles/admin-forms.css` into `src/styles/admin-sheets.css` so every file stays well within the line limit.

### Added
- Accessible `eye` and `eye-off` stroke icons in `Icons.astro` for the Admin Login token visibility toggle.

### Fixed
- Retained and verified `v1.3.1` fixes for the scrolled public hamburger menu, dead-center `[aria-busy="true"]::before` button spinners, `pageshow` bfcache resets, double-tap protection, and semantic bottom toast feedback with probe latency.

## [1.3.1] - 2026-12-29

### Fixed
- Fixed the public mobile hamburger menu floating in the middle of the screen when scrolled by moving it and its backdrop outside the sticky `backdrop-filter` header, removing `anchor()` and UA `margin: auto` popover centering, and snapping dynamically to the visible header bottom.
- Fixed the Admin Login (and all `.adm-btn`) loading spinner rendering stuck in the top-left corner caused by `.is-loading::after` colliding with `.adm-btn::after`'s hit-target expander; migrated to a unified dead-center `[aria-busy="true"]::before` spinner with zero layout jump.
- Added `pageshow` reset handlers on both public and admin layouts so back-forward cache restores clear stuck loading bars and busy buttons.
- Guarded submission review buttons, probe actions, login, save, sync, webhook test, and revoke buttons against duplicate taps while requests are in flight.
- Fixed public `/submit` spinner contrast on primary buttons (`var(--cta-text)`).

### Changed
- Aligned Admin Console visual identity with the public site via shared theme/elevation tokens, `color-scheme` and `theme-color` meta tags, matching top `2px` route progress bar, and the `nuvio` wordmark lockup on Admin Login.
- Upgraded Admin feedback to a semantic bottom toast stack (`src/scripts/admin-toast.ts`) with success, error, warning, and info tones, crisp icons, replace-by-key deduping, hover/focus pause, tap-to-dismiss, and `role="alert"` for errors.
- Added `latencyMs` to `ProbeResult` so **Test Manifest** and **Probe** show semantic toasts (`Reachable · <n> scrapers (<ms>ms)` / `Unreachable — <reason>`) alongside hairline inline status chips instead of bare grey text.
- Added tactile press feedback, `-webkit-tap-highlight-color: transparent`, `touch-action: manipulation`, and Firefox/Safari dialog exit animation fallback (`[data-closing]`), all respecting `prefers-reduced-motion`.

## [1.3.0] - 2026-12-29

### Changed
- Redesigned the Admin Console mobile-first with a flat monochrome hairline aesthetic, removing nested card clutter, oversized buttons, and floating numeric counters across all views.
- Replaced the overflowing mobile status pill bar on Entries with a scrollable underline tab bar and compact single-line rows (`~66px` tall) pairing a dedicated drag handle, icon, two-line summary, and a `[⋯]` trigger opening the native bottom action sheet.
- Upgraded Overview and Analytics KPIs to a flat `2×2` hairline cross-hair grid (`4` columns on desktop) with `tabular-nums`, conditional attention links, and hairline-divided bar rows.
- Converted the Add/Edit Entry modal and confirmation dialogs to native mobile bottom sheets (`max-height: 92dvh`, sticky header/footer, safe-area padding) upgrading to centered dialogs on desktop, with `16px` mobile inputs and flush `ToggleRow` switch rows.
- Flattened Submissions, Announcements, System, and Login views onto single hairline-divided surfaces with grouped native-settings status and tool rows, thumb-friendly action spacing, and a slim `52px` frosted top bar.

### Refactored
- Replaced `src/styles/admin.css` and `src/styles/admin-reorder.css` with five modular mobile-first stylesheets (`admin-tokens.css`, `admin-shell.css`, `admin-list.css`, `admin-views.css`, `admin-forms.css`) with zero `!important` declarations.
- Extracted shared admin primitives: `PageHeader.astro`, `ToggleRow.astro`, `EntryRow.astro`, `EntryActionSheet.astro`, and `SubmissionItem.astro`.
- Split `src/lib/admin-actions.ts` into `src/lib/admin-entry-actions.ts` and `src/lib/admin-review-actions.ts`, updating `src/pages/[portal]/api/[action].ts` directly.
- Split `src/scripts/admin-entries.ts` (extracted `admin-entry-form.ts`) and `src/scripts/admin-reorder.ts` (extracted `admin-reorder-dom.ts`), keeping all admin modules focused and well under the line ceiling.

### Fixed
- Eliminated mobile status tab clipping, orphan wrapped trash buttons, and unlabeled scraper counts on narrow viewports (`360px`–`430px`).
- Added native `closedby="any"` light-dismiss with a Safari click-outside fallback across all admin `<dialog>` sheets and drawers.
- Restored dynamic `aria-label` updates on the login token Show/Hide toggle and corrected the Sync All button reset label.

## [1.2.0] - 2026-12-29

### Added
- Custom language support end-to-end across `/submit`, Admin Add/Edit Entry, validation (`src/lib/languages.ts`), Postgres storage, Discord embeds, live previews, and public desktop/mobile directory filters.
- Reusable `LanguageField.astro` and `src/scripts/lang-input.ts` with preset chips, removable custom chips, explicit **Add** button for mobile keyboards, and inline validation errors.
- Touch- and Firefox-safe drag-and-drop entry reordering (`src/scripts/admin-reorder.ts`) using Pointer Events, dedicated grip handles, keyboard `ArrowUp`/`ArrowDown` and `↑`/`↓` move buttons, viewport edge auto-scroll, and optimistic rollback.
- Atomic `reorder-entries` Admin API endpoint (`src/lib/reorder.ts`) performing a single parameterized `UPDATE ... FROM unnest(...)` query and logging `entries.reorder` in `audit_logs`.
- Duplicate and clone warning badges on pending submissions (`src/lib/duplicates.ts`) comparing normalized manifest, configuration, and repository URLs against existing entries.
- Inline optional Review Note input on pending submission cards, passed to approve, hold, reject, and Discord thread replies.

### Changed
- Removed the numeric `Sort Order` input from the Admin entry modal; new entries append to the bottom (`MAX(sort_order) + 1`) and updates preserve existing order.
- Ordered public filter languages with presets first in canonical order, followed by custom languages alphabetically with entry counts.
- Added plain-English helper lines under `Configuration Required`, `Open Source`, URL fields, and `Languages *` on both `/submit` and Admin Add/Edit Entry.
- Upgraded pending submission cards with clickable HTTPS links, `Closed source` fallback badge, resolved language chips, and explicit `Target Slug` tags for update requests.

### Fixed
- Approving an `update` submission whose `targetSlug` no longer exists now returns a clear `400` error instead of creating a silent duplicate.
- Disabled drag-and-drop and move controls whenever search or status filters are active on Admin Entries to prevent scrambling hidden items.
- Normalized custom language filter keys on `EntryCard` `data-langs` so custom names with spaces, parentheses, or Unicode characters filter properly.
- Added `credentials: 'same-origin'` on `/submit` POST requests and `>= 40px` touch targets on mobile reorder and modal controls.
- Enabled Probe action directly on `Configuration Required` URLs inside the Admin entry modal.

### Security
- Rejected control characters, zero-width characters, URLs, HTML/markdown specials, and digits-only values in custom language names (2-32 chars, max 12 per entry).
- Guarded `reorder-entries` behind existing portal auth, CSRF, JSON content-type, body-size limits, and full unique ID permutation validation.

## [1.1.0] - 2026-12-29

### Added
- Optional Discord webhook notifications (`DISCORD_WEBHOOK_URL`) for new `/submit` entries and Admin approve, hold, and reject decisions.
- Automatic Forum channel detection that creates one review thread per submission, stores `discord_thread_id` in Postgres, and posts review decisions back into that thread.
- Standard text channel support and existing thread targeting via `?thread_id=`.
- Admin System status indicator (`Discord Webhook: Configured / Not set`) and **Test Webhook** action logged as `webhook.test` in `audit_logs`.

### Security
- Strict webhook URL validation restricting hosts to Discord domains, valid numeric IDs and tokens, HTTPS-only, no credentials, and optional numeric `thread_id` only.
- Payload sanitization stripping control and zero-width characters, escaping markdown links, enforcing `allowed_mentions: { parse: [] }`, bounding embed sizes, and blocking redirects with a 3-second timeout.
- Never exposes `DISCORD_WEBHOOK_URL`, `ADMIN_PATH`, `ADMIN_TOKEN`, or `DATABASE_URL` in embeds, HTML, JS, API JSON, or backups.

## [1.0.0] - 2026-12-29

### Added
- Stealth Admin Console mounted behind `ADMIN_PATH` with responsive desktop sidebar and mobile drawer.
- Entry lifecycle controls separating moderation visibility (`live`, `paused`, `held`, `remove`, sort order, private `admin_note`) from manifest probe health (`verified`, `stale`, `offline`).
- Live `/submit` review queue (`pending`, `approved`, `rejected`) with one-click manifest testing and approve-live or approve-on-hold actions.
- Site-wide Announcement banner manager with tone selector, optional link, and dismissible state.
- Privacy-first Country Analytics (`7d` and `30d` views, copies, configure clicks, country breakdown via `x-vercel-ip-country`, top entries) with zero PII or tracking cookies.
- System tools: live site settings (`/submit` open/closed, official links), one-click Sync All, JSON backup export, active session revocation, and audit log.
- Plain-English `HANDOVER.md` for non-technical maintainers and `MAP.md` for developers.

### Security
- Centralized `src/middleware.ts` enforcing strict CSP (`script-src 'self'`, `style-src 'self'`), security headers, stealth `404` on unknown portal paths, and CSRF (`Origin`, `Sec-Fetch-Site`, `Content-Type`) checks.
- Revocable SHA-256 database sessions bound to an HMAC-derived `ADMIN_TOKEN` version, timing-safe credential checks, and per-IP plus global brute-force rate limits.

## [0.9.0] - 2026-12-26

### Added
- Vercel Neon Postgres integration (`@neondatabase/serverless`) with idempotent single-flight schema initialization and automatic seed from `data/catalog.json`.
- Hybrid Astro 5 deployment on `@astrojs/vercel` with edge CDN caching (`s-maxage=60, stale-while-revalidate=600`) on public catalog routes and `no-store` on dynamic admin/API routes.

### Changed
- Kept `data/catalog.json` as an automatic zero-database fallback for local development, CI, and tests.

## [0.8.0] - 2026-12-22

### Added
- Public `/submit` portal supporting new submissions and updates for both JS plugins and HTTP add-ons.
- Live directory card preview and strict client-side HTTPS URL validation.
- Support for `requiresConfig` entries (showing a `Configure` action instead of static manifest copy) and `openSource` repository and license metadata.

### Fixed
- Prevented manifest sync from flagging `requiresConfig` add-ons as offline by checking HTTPS reachability instead of JSON manifest parsing.

## [0.7.0] - 2026-12-18

### Added
- Standalone Node 22 manifest prober and CLI (`scripts/sync.ts`) with `--dry-run` mode and Last-Known-Good (LKG) scraper fallback.

### Security
- Hardened SSRF guards: HTTPS-only enforcement, DNS resolution blocking loopback/private/CGNAT/link-local IPv4 and IPv6 (including hex and dotted IPv4-mapped ranges), manual redirect hop validation, 5-second timeout, and 512 KB response cap.

### Fixed
- Stopped failed probes from overwriting public entry descriptions with raw network error messages.

## [0.6.0] - 2026-12-14

### Added
- Dedicated `/guide` page comparing Google Play Store builds (HTTP add-ons only) and GitHub Releases builds (full JS plugin and HTTP add-on support), with step-by-step setup and troubleshooting.
- `HowTo` and `FAQPage` JSON-LD structured data on `/guide`.

### Fixed
- Ranked `verified` entries ahead of `stale` and pushed `offline` entries to the bottom in default Featured sorting.

## [0.5.0] - 2026-12-10

### Added
- Dark, Light, and Auto (System) theme switcher with live OS `prefers-color-scheme` sync.
- Blocking external `public/theme-init.js` script to eliminate theme flash on load without relaxing strict CSP.
- Native cross-document `@view-transition` fade, top route progress bar, and `scrollbar-gutter: stable` to eliminate horizontal layout shift.

## [0.4.0] - 2026-12-06

### Added
- Dedicated detail pages (`/plugins/[slug]` and `/addons/[slug]`) with scraper lists, capabilities, compatibility callouts, and one-click manifest copy.
- Dedicated `/addons` hub and `/languages/[lang]` regional hubs.
- Dynamic `sitemap.xml`, `robots.txt`, canonical URL builder, and JSON-LD builders (`WebSite`, `ItemList`, `SoftwareApplication`, `BreadcrumbList`).

### Changed
- Added thin-page SEO gate marking language pages with fewer than 3 live entries as `noindex, follow` and excluding them from `sitemap.xml`.

## [0.3.0] - 2026-12-02

### Added
- Interactive search, type filter, canonical language filter, and sorting with URL query parameter sync (`?type=&lang=&q=&sort=`).
- Keyboard shortcuts (`/` to focus search, `Escape` to clear/blur) and accessible clipboard copy with live status feedback.

### Fixed
- Normalized community language aliases via `data/taxonomy.json` to prevent duplicate language filters.
- Handled broken remote icons cleanly without inline `onerror` attributes.

## [0.2.0] - 2026-11-26

### Added
- Public directory homepage with responsive card grid, status indicators, and self-hosted variable typography.
- Strict Content Security Policy and baseline security headers in `vercel.json`.

### Fixed
- Raised mobile touch targets to at least 44px across navigation, filter chips, and card buttons.

## [0.1.0] - 2026-11-20

### Added
- Initial Astro 5 + TypeScript + Tailwind CSS v4 repository setup.
- Zod schemas for JS plugins, HTTP add-ons, and strict HTTPS URL validation.
- Pure manifest parsers for Nuvio JS scraper manifests and HTTP add-on manifests, backed by Vitest unit tests.
