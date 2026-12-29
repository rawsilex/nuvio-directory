# Codebase Map

Technical reference for `nuvio-directory` v1.5.0.

## System Overview

- **Framework:** Astro 5 (`output: 'static'` with `@astrojs/vercel` hybrid SSR routes marked `export const prerender = false`)
- **UI & Styling:** Tailwind CSS v4, self-hosted `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono`, zero runtime UI framework
- **Validation:** Zod (`zod` v3) across catalog data, manifests, submissions, announcements, settings, and analytics beacons
- **Database:** Neon serverless Postgres (`@neondatabase/serverless`) with single-flight schema init and seed from `data/catalog.json`
- **Fallback:** When `DATABASE_URL` is unset, public routes read `data/catalog.json`, chrome returns defaults, and admin write actions return `503`
- **Testing:** Vitest (`tests/core.test.ts` and `tests/security.test.ts`)

## Request & Security Flow

```text
Incoming Request
       |
       v
src/middleware.ts
  - Adds CSP, HSTS, X-Frame-Options: DENY, nosniff, Referrer-Policy, Permissions-Policy
  - If first path segment matches ADMIN_PATH (timing-safe check):
      - If /<portal>/api/*:
          - Mutating verbs require Content-Type: application/json + same-origin Origin/Sec-Fetch-Site (else 403)
          - All actions except POST /api/login require valid DB session cookie (else 401)
      - Sets Cache-Control: no-store, private and X-Robots-Tag: noindex, nofollow
      - Forwards to src/pages/[portal]/*
  - Else if first segment is in PUBLIC_ROOTS:
      - Public SSR catalog routes emit s-maxage=60, stale-while-revalidate=600
      - Public POST /api/submissions validates JSON, origin, size (16 KB), honeypot, rate limits, duplicates
      - Public POST /api/t records privacy-first beacon counts and always replies 204
  - Else:
      - Stealth 404 (plain text, no-store, noindex)
```

## Repository Map

```text
.env.example                           Environment variable template (DATABASE_URL, ADMIN_PATH, ADMIN_TOKEN, SITE_URL, DISCORD_WEBHOOK_URL)
.gitignore                             Ignored build, env, and local artifacts
CHANGELOG.md                           Release history from 0.1.0 to 1.0.0
HANDOVER.md                            Non-technical owner guide
MAP.md                                 This developer reference
README.md                              Project overview and local quick start
astro.config.mjs                       Astro 5 + Vercel adapter + Tailwind v4 + strict asset/stylesheet config
package.json                           Scripts and runtime/test dependencies
package-lock.json                      Locked dependency tree
tsconfig.json                          TypeScript compiler config
vercel.json                            Edge security headers, CSP, and static cache headers

data/
  catalog.json                         Fallback catalog and initial Neon seed data
  taxonomy.json                        Canonical language slugs, labels, and aliases

public/
  discord-logo.svg                     Discord wordmark asset
  nuvio-logo.png                       Brand icon, favicon, and OG image
  nuvio-wordmark.webp                  Header wordmark asset
  theme-init.js                        External blocking theme bootstrap (dark/light/auto without inline CSP bypass)

scripts/
  sync.ts                              Standalone Node 22 manifest prober CLI (--dry-run, --input, optional Notion source)

src/
  middleware.ts                        Security headers, stealth portal routing, CSRF, and session gate
  node-shims.d.ts                      Minimal Node global/module ambient types

  components/
    CopyButton.astro                   Accessible manifest URL copy button with live feedback
    EntryAvatar.astro                  Remote icon with initials fallback (no inline onerror)
    EntryCard.astro                    Directory listing card with status dot, language tags, and actions
    EntryDetail.astro                  Full detail layout for plugins and HTTP add-ons
    EntrySidebar.astro                 Desktop metadata and action sidebar for detail pages
    FilterBar.astro                    Type and language filter chip bar (presets first, custom languages alphabetically)
    Icons.astro                        Inline SVG icon set (brand + UI stroke icons, grip/move/more controls)
    LanguageField.astro                Reusable preset + custom language chip input with inline errors
    NotFound.astro                     Shared 404 content block
    QuickStart.astro                   Install quick-start card block
    admin/
      AdminLogin.astro                 Calm centered token login form with show/hide toggle
      AnalyticsView.astro              7d/30d SVG chart, KPI grid, countries, top entries, and type split
      AnnouncementsView.astro          Flat banner composer, live preview, and hairline banner list
      EntriesView.astro                Underline tabs, search bar, reorderable entry list, and sheets
      EntryActionSheet.astro           Native bottom action sheet for mobile row lifecycle and reorder controls
      EntryModal.astro                 Bottom-sheet/dialog entry editor plus hold and delete confirmation sheets
      EntryRow.astro                   Compact mobile hairline row upgrading to desktop grid row
      OverviewView.astro               Grouped hairline KPI strip, attention surface, quick grid, and activity log
      PageHeader.astro                 Compact shared header with title, tabular count, and optional action slot
      SubmissionItem.astro             Flat hairline submission review block with duplicate notice and actions
      SubmissionsView.astro            Underline status tabs, review queue list, and reject sheet
      SystemView.astro                 Grouped status/tools/settings rows, danger zone with revoke sheet, and audit log
      ToggleRow.astro                  Full-width flush accessible switch row with optional description

  layouts/
    AdminLayout.astro                  Admin shell (unified wordmark, left hamburger, mobile tabbar, drawer, sidebar)
    Layout.astro                       Public shell (header, mobile popover nav, banner, footer, SEO/JSON-LD tags)

  lib/
    admin-auth.ts                      Portal slug check, timing-safe auth, HMAC token version, cookies, CSRF, DB sessions
    audit-meta.ts                      Shared human-readable audit log labels, icons, and relative timestamps
    admin-entry-actions.ts             Entry validation, save, visibility changes, and deletion with audit logs
    admin-review-actions.ts            Submission approval, hold, and rejection workflow with Discord replies
    analytics.ts                       Beacon schema, bot filter, country extraction, parallel upserts, summary queries
    announcements.ts                   Announcement banners, site settings, and safe public Chrome loader
    catalog.ts                         Schemas, taxonomy alias resolution, sorting, live filtering, DB/JSON loader
    db.ts                              Lazy Neon client, single-flight schema init/seed, rate limits, audit log helpers
    discord.ts                         Hardened Discord webhook delivery with forum auto-threading and embed sanitization
    duplicates.ts                      Normalized URL matching and duplicate/clone detection for submission review
    entries-db.ts                      Entries table mapping, CRUD, live catalog query, and concurrent syncAllEntries
    languages.ts                       Shared preset list, custom language validation/normalization, and slug helpers
    manifest.ts                        Pure parsers for JS plugin manifests and Stremio-style HTTP add-on manifests
    probe.ts                           SSRF-safe HTTPS fetcher (DNS IP check, manual redirects, 5s/512 KB) + LKG merger
    reorder.ts                         Reorder ID permutation validation, next sort order, and atomic unnest SQL update
    seo.ts                             Canonical URLs, sitemap path builder, thin-page gate (<3), JSON-LD helpers
    site.ts                            Site metadata constants, default URL, edge cache header, siteBase()
    developers.ts                      Developer accounts, password hashing, sessions
    developer-edits.ts                 Ownership check, live text edits, link changes to the review queue
    submissions.ts                     Submission Zod schema, request ID formatting, duplicate check, DB CRUD
    url.ts                             Shared public HTTPS URL validator (blocks localhost, IPs, credentials, non-HTTPS)

  pages/
    404.astro                          Custom 404 page
    developer.astro                    Developer portal (SSR, no-store)
    api/developer/[action].ts          Developer login, logout, save, password
    guide.astro                        Build comparison, setup steps, and FAQPage/HowTo JSON-LD
    index.astro                        Main directory homepage (SSR, edge-cached)
    robots.txt.ts                      Prerendered robots.txt pointing to sitemap.xml
    sitemap.xml.ts                     Dynamic SSR sitemap excluding paused/held entries and thin language hubs
    submit.astro                       Public submission form with live preview and checklist
    addons/
      index.astro                      HTTP add-on hub (SSR, edge-cached)
      [slug].astro                     HTTP add-on detail page
    api/
      submissions.ts                   POST /api/submissions handler (CSRF, 16 KB cap, honeypot, cooldown, dedupe)
      t.ts                             POST /api/t silent analytics beacon (cached slugs, IP cap, bot skip, 204)
    languages/
      [lang].astro                     Language hub page with thin-page noindex gate (<3 live entries)
    plugins/
      [slug].astro                     JS plugin detail page
    [portal]/
      index.astro                      Admin Overview / Login page
      [section].astro                  Admin section router (entries, submissions, announcements, analytics, system)
      api/
        [action].ts                    Admin GET/POST API dispatcher (64 KB body cap, login/logout, CRUD, sync, export)

  scripts/
    admin.ts                           Admin bootstrap (theme, drawer, dialog exit fallback, GET prefetch, login/logout)
    admin-entries.ts                   Entries filtering, search, row/action-sheet controls, hold/delete dialogs
    admin-entry-form.ts                Entry modal state, manifest/setup probing, language chips, and save handler
    admin-ops.ts                       Sync all, announcement editor/preview, site settings, webhook test, revoke sessions
    admin-submissions.ts               Submission manifest probing, review actions, and reject dialog handler
    admin-toast.ts                     Semantic bottom toast stack with replace-by-key, hover pause, and ARIA live roles
    admin-reorder.ts                   Pointer Events drag-and-drop, keyboard reordering, auto-scroll, optimistic save
    admin-reorder-dom.ts               DOM move helper (moveBefore/before fallback), drop-target finder, FLIP animation
    client.ts                          Shared client helpers (HTTPS check re-export and clipboard copy)
    directory.ts                       Public theme toggle, image fallback, beacon, banner dismiss, filters/sort/shortcuts
    lang-input.ts                      Reusable custom language chip controller for /submit and Admin entry modal
    mobile-nav.ts                      Top-level public mobile navigation panel anchored beneath visible sticky header
    submit.ts                          Public /submit live preview, validation checklist, submission POST, receipt copy

  styles/
    admin-forms.css                    Pill buttons, rounded inputs, and focus states
    admin-list.css                     Segmented toggles, pill tabs, search bar, entry rows, and drag states
    admin-motion.css                   Centered button spinners, semantic toasts, probe chips, and dialog exit transitions
    admin-sheets.css                   Frosted mobile bottom sheets, centered modals, and action sheet items
    admin-shell.css                    Frosted top bar, elevated surface primitive, pills, drawer, and sidebar
    admin-tokens.css                   Semantic light/dark admin tokens, brand glows, glass, and status colors
    admin-views.css                    KPI tiles, attention strips, quick links, gradient bars, and metadata dl
    global.css                         Design tokens, dark/light theme rules, cards, popovers, dropdowns, transitions

tests/
  core.test.ts                         Taxonomy, manifest parsing, LKG fallback, SSRF IP checks, SEO gate tests
  security.test.ts                     Portal stealth, token rotation, CSRF, URL XSS, visibility stripping, beacon tests
```

## Data Model & Lifecycle

Tables created idempotently in `src/lib/db.ts`:

- `entries` (`slug` PK, index `idx_entries_vis_order` on `(visibility, sort_order)`)
- `submissions` (`id` BIGSERIAL PK, `discord_thread_id` nullable TEXT, index `idx_submissions_status_created` on `(status, created_at DESC)`)
- `analytics_daily` (PK `(day, event, slug)`)
- `analytics_country_daily` (PK `(day, country, event)`)
- `auth_rate_limits` (`key_hash` PK, index `idx_auth_rate_limits_reset` on `(reset_at)`)
- `audit_logs` (`id` BIGSERIAL PK, index `idx_audit_logs_created` on `(created_at DESC)`)
- `admin_sessions` (`token_hash` PK, index `idx_admin_sessions_expires` on `(expires_at)`)
- `developers` (`id` BIGSERIAL PK, unique `username`, scrypt `password_hash`, `slugs` JSONB)
- `developer_sessions` (`token_hash` PK)
- `announcements` (`id` BIGSERIAL PK, `tone` CHECK in `'info' | 'update' | 'warning'`)
- `site_settings` (`key` PK)

Moderation visibility and probe health are stored separately:

- **Visibility** (`live | paused | held`): controlled only by admins. Public pages, `sitemap.xml`, and `/api/t` slug caching only include `live` entries. `admin_note` is stripped before any public response.
- **Health** (`verified | stale | offline`): set by manifest probing (`src/lib/probe.ts`). Failed probes preserve the last verified scraper list and metadata (`stale`), and never overwrite descriptions with raw error text.

## Developer Workflows

```bash
npm run dev                                        # Local dev server (uses data/catalog.json if DATABASE_URL is unset)
npm test                                           # Vitest unit and security suites
npm run build                                      # Production build (Vercel adapter)
node --experimental-strip-types scripts/sync.ts --dry-run
```

Common edits:

- **Add an entry field:** update `src/lib/catalog.ts`, `src/lib/db.ts`, `src/lib/entries-db.ts`, `src/lib/admin-entry-actions.ts`, `src/components/admin/EntryModal.astro`, `src/scripts/admin-entry-form.ts`, and `src/components/EntryDetail.astro`.
- **Add a public route:** create the file under `src/pages/`, add its first segment to `PUBLIC_ROOTS` in `src/middleware.ts`, and include it in `getIndexablePaths()` in `src/lib/seo.ts` if indexable.
- **Add an admin API action:** add a branch in `src/pages/[portal]/api/[action].ts` and call it via `apiPost()` in `src/scripts/admin.ts`, `admin-entries.ts`, or `admin-ops.ts`.
