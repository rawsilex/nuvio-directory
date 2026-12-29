# Nuvio Community Directory

Community index for Nuvio JS plugins and HTTP add-ons with automated HTTPS manifest checks, public submissions, and a private admin console.
Live site: https://nuvio-plugin-library.vercel.app

## Key Features

- Browse, search, filter by type or canonical/custom language, and sort with shareable URL parameters.
- Separate detail views for JS plugins (`/plugins/[slug]`) and HTTP add-ons (`/addons/[slug]`), plus `/addons`, `/languages/[lang]`, and `/guide`.
- Support for `requiresConfig` sites that generate personal manifests externally, alongside open-source repository metadata.
- Public `/submit` queue with custom language chips, live card preview, strict HTTPS validation, duplicate detection, honeypot protection, and rate limits.
- Private admin console mounted behind `ADMIN_PATH` with drag-and-drop entry reordering, duplicate review badges, submissions, banners, country analytics, backups, manifest sync, and session revocation.
- Strict CSP (`script-src 'self'`, `style-src 'self'`), CSRF origin checks, SSRF-guarded manifest probing, and automatic fallback to `data/catalog.json` when no database is configured.

## Developer accounts

In the admin console open **Developers**, create a username and assign the entry slugs they own. Send them the one-time password; they sign in at `/developer/`. Description, notes, languages and setup note go live at once. Link changes appear in **Submissions** for approval.

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev
```

Useful scripts:

```bash
npm test      # Run Vitest unit and security tests
npm run build # Build production output for Vercel
npm run sync  # Probe catalog endpoints from the CLI (pass --dry-run to preview)
```

## Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | For live admin, queue, and analytics | Neon Postgres connection string. Falls back to `data/catalog.json` when unset. |
| `ADMIN_PATH` | For admin console | Secret URL slug (at least 8 chars, URL-safe, not a reserved path). |
| `ADMIN_TOKEN` | For admin console | Secret login token (at least 8 chars; 16+ recommended) used to derive session versions. |
| `SITE_URL` | Optional | Public origin override (default: `https://nuvio-plugin-library.vercel.app`). |
| `DISCORD_WEBHOOK_URL` | Optional | Discord webhook URL for submission and review notifications (supports forum auto-threading). |

## Documentation

- [HANDOVER.md](./HANDOVER.md) — plain-English setup and day-to-day owner guide.
- [MAP.md](./MAP.md) — architecture, request flow, exact file map, and data model.
- [CHANGELOG.md](./CHANGELOG.md) — version history from `0.1.0` to `1.2.0`.
