import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import { getCatalog } from './catalog.ts';

export type SqlClient = NeonQueryFunction<false, false>;
let cachedClient: SqlClient | undefined;
let cachedUrl: string | undefined;
let schemaReady: Promise<void> | undefined;

export const hasDatabase = (): boolean => Boolean(process.env.DATABASE_URL?.trim());

function getSql(): SqlClient {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error('DATABASE_URL is not configured');
  if (!cachedClient || cachedUrl !== url) { cachedClient = neon(url); cachedUrl = url; schemaReady = undefined; }
  return cachedClient;
}

async function initSchemaAndSeed(sql: SqlClient): Promise<void> {
  await Promise.all([
    sql`CREATE TABLE IF NOT EXISTS entries (
      slug TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, author TEXT NOT NULL,
      description TEXT NOT NULL, notes TEXT, languages JSONB NOT NULL, content_types JSONB NOT NULL DEFAULT '[]'::jsonb,
      manifest_url TEXT, requires_config BOOLEAN NOT NULL DEFAULT false, configure_url TEXT, config_note TEXT,
      open_source BOOLEAN NOT NULL DEFAULT false, repo_url TEXT, license TEXT, website_url TEXT, icon_url TEXT,
      access_model JSONB NOT NULL DEFAULT '[]'::jsonb, addon_id TEXT, version TEXT,
      types JSONB NOT NULL DEFAULT '[]'::jsonb, resources JSONB NOT NULL DEFAULT '[]'::jsonb, scrapers JSONB NOT NULL DEFAULT '[]'::jsonb,
      status TEXT NOT NULL DEFAULT 'verified', visibility TEXT NOT NULL DEFAULT 'live', admin_note TEXT,
      sort_order INT NOT NULL DEFAULT 100, last_verified_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE TABLE IF NOT EXISTS submissions (
      id BIGSERIAL PRIMARY KEY, mode TEXT NOT NULL, target_slug TEXT, kind TEXT NOT NULL, name TEXT NOT NULL,
      contact_handle TEXT NOT NULL, payload JSONB NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
      review_note TEXT, discord_thread_id TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), reviewed_at TIMESTAMPTZ
    )`,
    sql`CREATE TABLE IF NOT EXISTS analytics_daily (
      day DATE NOT NULL, event TEXT NOT NULL, slug TEXT NOT NULL DEFAULT '', count INT NOT NULL DEFAULT 0,
      PRIMARY KEY (day, event, slug)
    )`,
    sql`CREATE TABLE IF NOT EXISTS analytics_country_daily (
      day DATE NOT NULL, country CHAR(2) NOT NULL, event TEXT NOT NULL, count INT NOT NULL DEFAULT 0,
      PRIMARY KEY (day, country, event)
    )`,
    sql`CREATE TABLE IF NOT EXISTS auth_rate_limits (
      key_hash TEXT PRIMARY KEY, failures INT NOT NULL DEFAULT 0, reset_at TIMESTAMPTZ NOT NULL
    )`,
    sql`CREATE TABLE IF NOT EXISTS audit_logs (
      id BIGSERIAL PRIMARY KEY, action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE TABLE IF NOT EXISTS admin_sessions (
      token_hash TEXT PRIMARY KEY, token_ver TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), expires_at TIMESTAMPTZ NOT NULL,
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE TABLE IF NOT EXISTS developers (
      id BIGSERIAL PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
      slugs JSONB NOT NULL DEFAULT '[]'::jsonb, disabled BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE TABLE IF NOT EXISTS developer_sessions (
      token_hash TEXT PRIMARY KEY, developer_id BIGINT NOT NULL, expires_at TIMESTAMPTZ NOT NULL
    )`,
    sql`CREATE TABLE IF NOT EXISTS announcements (
      id BIGSERIAL PRIMARY KEY, message TEXT NOT NULL,
      tone TEXT NOT NULL DEFAULT 'info' CHECK (tone IN ('info', 'update', 'warning')),
      link_label TEXT, link_url TEXT, active BOOLEAN NOT NULL DEFAULT false,
      dismissible BOOLEAN NOT NULL DEFAULT true, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE TABLE IF NOT EXISTS site_settings (
      key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
  ]);

  await Promise.all([
    sql`ALTER TABLE submissions ADD COLUMN IF NOT EXISTS discord_thread_id TEXT`,
    sql`CREATE INDEX IF NOT EXISTS idx_entries_vis_order ON entries (visibility, sort_order)`,
    sql`CREATE INDEX IF NOT EXISTS idx_submissions_status_created ON submissions (status, created_at DESC)`,
    sql`CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions (expires_at)`,
    sql`CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC)`,
    sql`CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_reset ON auth_rate_limits (reset_at)`,
  ]);

  const countRows = await sql`SELECT count(*)::int AS c FROM entries`;
  if (Number(countRows[0]?.c ?? 0) > 0) return;

  const seedEntries = getCatalog().entries;
  for (let i = 0; i < seedEntries.length; i += 6) {
    await Promise.all(seedEntries.slice(i, i + 6).map((e) => {
      const isPlugin = e.kind === 'plugin';
      return sql`
        INSERT INTO entries (
          slug, kind, name, author, description, languages, content_types,
          manifest_url, requires_config, configure_url, config_note,
          open_source, repo_url, license, website_url, icon_url,
          addon_id, version, types, resources, scrapers,
          status, visibility, sort_order, last_verified_at
        ) VALUES (
          ${e.slug}, ${e.kind}, ${e.name}, ${e.author}, ${e.description ?? ''},
          ${JSON.stringify(e.languages)}::jsonb,
          ${JSON.stringify(e.tags ?? [])}::jsonb,
          ${e.manifestUrl ?? null}, ${Boolean(e.requiresConfig)}, ${e.configureUrl ?? null}, ${e.configNote ?? null},
          ${Boolean(e.openSource)}, ${e.repoUrl ?? null}, ${e.license ?? null},
          ${!isPlugin ? (e.websiteUrl ?? null) : null}, ${e.iconUrl ?? null},
          ${!isPlugin ? e.addonId : null}, ${!isPlugin ? e.version : null},
          ${JSON.stringify(!isPlugin ? e.types : [])}::jsonb,
          ${JSON.stringify(!isPlugin ? e.resources : [])}::jsonb,
          ${JSON.stringify(isPlugin ? e.scrapers : [])}::jsonb,
          ${e.status}, 'live', ${e.order}, ${e.lastVerifiedAt}
        ) ON CONFLICT (slug) DO NOTHING
      `;
    }));
  }
}

export async function ensureSchema(): Promise<SqlClient> {
  const sql = getSql();
  schemaReady ??= initSchemaAndSeed(sql).catch((err) => { schemaReady = undefined; throw err; });
  await schemaReady;
  return sql;
}

export interface RateCheck { allowed: boolean; retryAfterSec: number; failures: number; }

export async function checkRateLimit(keyHash: string, limit: number): Promise<RateCheck> {
  const sql = await ensureSchema();
  const rows = await sql`SELECT failures, reset_at FROM auth_rate_limits WHERE key_hash = ${keyHash}`;
  const row = rows[0];
  if (!row) return { allowed: true, retryAfterSec: 0, failures: 0 };
  const resetMs = new Date(row.reset_at as string).getTime();
  if (resetMs <= Date.now()) {
    await sql`DELETE FROM auth_rate_limits WHERE key_hash = ${keyHash}`;
    return { allowed: true, retryAfterSec: 0, failures: 0 };
  }
  const failures = Number(row.failures ?? 0);
  return { allowed: failures < limit, retryAfterSec: Math.max(1, Math.ceil((resetMs - Date.now()) / 1000)), failures };
}

export async function recordRateHit(keyHash: string, windowSec: number): Promise<number> {
  const sql = await ensureSchema();
  const resetAt = new Date(Date.now() + windowSec * 1000).toISOString();
  const [, rows] = await Promise.all([
    sql`DELETE FROM auth_rate_limits WHERE reset_at <= now()`,
    sql`
      INSERT INTO auth_rate_limits (key_hash, failures, reset_at) VALUES (${keyHash}, 1, ${resetAt})
      ON CONFLICT (key_hash) DO UPDATE SET
        failures = CASE WHEN auth_rate_limits.reset_at <= now() THEN 1 ELSE auth_rate_limits.failures + 1 END,
        reset_at = CASE WHEN auth_rate_limits.reset_at <= now() THEN EXCLUDED.reset_at ELSE auth_rate_limits.reset_at END
      RETURNING failures
    `,
  ]);
  return Number(rows[0]?.failures ?? 1);
}

export async function clearRateLimit(keyHash: string): Promise<void> {
  const sql = await ensureSchema();
  await sql`DELETE FROM auth_rate_limits WHERE key_hash = ${keyHash}`;
}

export async function logAudit(action: string, target: string, detail?: string): Promise<void> {
  const sql = await ensureSchema();
  await sql`INSERT INTO audit_logs (action, target, detail) VALUES (${action}, ${target}, ${detail ?? null})`;
}

export interface AuditLogRow { id: number; action: string; target: string; detail: string | null; createdAt: string; }

export async function listAuditLogs(limit = 50): Promise<AuditLogRow[]> {
  const sql = await ensureSchema();
  const rows = await sql`SELECT id, action, target, detail, created_at FROM audit_logs ORDER BY created_at DESC, id DESC LIMIT ${limit}`;
  return rows.map((r) => ({
    id: Number(r.id),
    action: String(r.action),
    target: String(r.target),
    detail: r.detail ? String(r.detail) : null,
    createdAt: new Date(r.created_at as string).toISOString(),
  }));
}
