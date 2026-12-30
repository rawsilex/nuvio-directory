import {
  sortEntries,
  stripAdminFields,
  type AdminEntry,
  type Catalog,
  type CatalogEntry,
  type Scraper,
  type Visibility,
} from './catalog.ts';
import { ensureSchema, logAudit } from './db.ts';
import { mergeWithLkg, applyProviderAvailability, probeEndpoint } from './probe.ts';
import { checkRepoHealth } from './repo-health.ts';

type DbRow = Record<string, any>;

const asStringArray = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
const asScrapers = (v: unknown): Scraper[] => (Array.isArray(v) ? v.filter((x) => x && typeof x.name === 'string') : []);
const toIso = (v: unknown): string => (v ? new Date(v as string).toISOString() : new Date().toISOString());

function rowToAdminEntry(r: DbRow): AdminEntry {
  const base = {
    slug: String(r.slug),
    name: String(r.name),
    author: String(r.author),
    order: Number(r.sort_order ?? 100),
    status: (r.status === 'stale' || r.status === 'offline' ? r.status : 'verified') as CatalogEntry['status'],
    visibility: (r.visibility === 'paused' || r.visibility === 'held' ? r.visibility : 'live') as Visibility,
    languages: asStringArray(r.languages),
    tags: asStringArray(r.content_types),
    contentTypes: asStringArray(r.content_types),
    accessModel: asStringArray(r.access_model),
    lastVerifiedAt: toIso(r.last_verified_at),
    ...(r.last_provider_commit_at ? { lastProviderCommitAt: toIso(r.last_provider_commit_at) } : {}),
    ...(r.is_stale ? { isStale: true } : {}),
    ...(r.is_obfuscated ? { isObfuscated: true } : {}),
    ...(r.description ? { description: String(r.description) } : {}),
    ...(r.notes ? { notes: String(r.notes) } : {}),
    ...(r.manifest_url ? { manifestUrl: String(r.manifest_url) } : {}),
    ...(r.requires_config ? { requiresConfig: true } : {}),
    ...(r.configure_url ? { configureUrl: String(r.configure_url) } : {}),
    ...(r.config_note ? { configNote: String(r.config_note) } : {}),
    ...(r.open_source ? { openSource: true } : {}),
    ...(r.repo_url ? { repoUrl: String(r.repo_url) } : {}),
    ...(r.license ? { license: String(r.license) } : {}),
    ...(r.icon_url ? { iconUrl: String(r.icon_url) } : {}),
    ...(r.admin_note ? { adminNote: String(r.admin_note) } : {}),
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
  };
  if (r.kind === 'addon') {
    return {
      ...base,
      kind: 'addon',
      addonId: String(r.addon_id ?? `addon.${r.slug}`),
      version: String(r.version ?? '0.0.0'),
      types: asStringArray(r.types),
      resources: asStringArray(r.resources),
      ...(r.website_url ? { websiteUrl: String(r.website_url) } : {}),
    };
  }
  return { ...base, kind: 'plugin', scrapers: asScrapers(r.scrapers) };
}

export async function getPublicCatalogFromDb(): Promise<Catalog> {
  const sql = await ensureSchema();
  const rows = await sql`SELECT * FROM entries WHERE visibility = 'live' ORDER BY sort_order ASC, name ASC`;
  const entries = sortEntries(rows.map((r) => stripAdminFields(rowToAdminEntry(r))));
  const updatedAt = rows.map((r) => toIso(r.updated_at)).sort().at(-1) ?? new Date().toISOString();
  return { updatedAt, entries };
}

export async function listAdminEntries(filter?: string): Promise<AdminEntry[]> {
  const sql = await ensureSchema();
  const rows = filter && ['live', 'paused', 'held'].includes(filter)
    ? await sql`SELECT * FROM entries WHERE visibility = ${filter} ORDER BY sort_order ASC, name ASC`
    : filter === 'offline'
      ? await sql`SELECT * FROM entries WHERE status = 'offline' ORDER BY sort_order ASC, name ASC`
      : await sql`SELECT * FROM entries ORDER BY sort_order ASC, name ASC`;
  return rows.map(rowToAdminEntry);
}

export async function getAdminEntry(slug: string): Promise<AdminEntry | null> {
  const sql = await ensureSchema();
  const rows = await sql`SELECT * FROM entries WHERE slug = ${slug} LIMIT 1`;
  return rows[0] ? rowToAdminEntry(rows[0]) : null;
}

export async function upsertEntry(entry: AdminEntry): Promise<AdminEntry> {
  const sql = await ensureSchema();
  const isPlugin = entry.kind === 'plugin';
  const rows = await sql`
    INSERT INTO entries (
      slug, kind, name, author, description, notes, languages, content_types,
      manifest_url, requires_config, configure_url, config_note,
      open_source, repo_url, license, website_url, icon_url, access_model,
      addon_id, version, types, resources, scrapers,
      status, visibility, admin_note, sort_order, last_verified_at,
      last_provider_commit_at, is_stale, is_obfuscated, updated_at
    ) VALUES (
      ${entry.slug}, ${entry.kind}, ${entry.name}, ${entry.author},
      ${entry.description ?? ''}, ${entry.notes ?? null},
      ${JSON.stringify(entry.languages)}::jsonb, ${JSON.stringify(entry.contentTypes ?? [])}::jsonb,
      ${entry.manifestUrl ?? null}, ${Boolean(entry.requiresConfig)},
      ${entry.configureUrl ?? null}, ${entry.configNote ?? null},
      ${Boolean(entry.openSource)}, ${entry.repoUrl ?? null}, ${entry.license ?? null},
      ${!isPlugin ? (entry.websiteUrl ?? null) : null}, ${entry.iconUrl ?? null},
      ${JSON.stringify(entry.accessModel ?? [])}::jsonb,
      ${!isPlugin ? entry.addonId : null}, ${!isPlugin ? entry.version : null},
      ${JSON.stringify(!isPlugin ? entry.types : [])}::jsonb,
      ${JSON.stringify(!isPlugin ? entry.resources : [])}::jsonb,
      ${JSON.stringify(isPlugin ? entry.scrapers : [])}::jsonb,
      ${entry.status}, ${entry.visibility}, ${entry.adminNote ?? null},
      ${entry.order}, ${entry.lastVerifiedAt},
      ${entry.lastProviderCommitAt ?? null}, ${Boolean(entry.isStale)}, ${Boolean(entry.isObfuscated)}, now()
    )
    ON CONFLICT (slug) DO UPDATE SET
      kind = EXCLUDED.kind, name = EXCLUDED.name, author = EXCLUDED.author,
      description = EXCLUDED.description, notes = EXCLUDED.notes,
      languages = EXCLUDED.languages, content_types = EXCLUDED.content_types,
      manifest_url = EXCLUDED.manifest_url, requires_config = EXCLUDED.requires_config,
      configure_url = EXCLUDED.configure_url, config_note = EXCLUDED.config_note,
      open_source = EXCLUDED.open_source, repo_url = EXCLUDED.repo_url,
      license = EXCLUDED.license, website_url = EXCLUDED.website_url,
      icon_url = EXCLUDED.icon_url, access_model = EXCLUDED.access_model,
      addon_id = EXCLUDED.addon_id, version = EXCLUDED.version,
      types = EXCLUDED.types, resources = EXCLUDED.resources, scrapers = EXCLUDED.scrapers,
      status = EXCLUDED.status, visibility = EXCLUDED.visibility,
      admin_note = EXCLUDED.admin_note, sort_order = EXCLUDED.sort_order,
      last_verified_at = EXCLUDED.last_verified_at,
      last_provider_commit_at = EXCLUDED.last_provider_commit_at,
      is_stale = EXCLUDED.is_stale,
      is_obfuscated = EXCLUDED.is_obfuscated,
      updated_at = now()
    RETURNING *
  `;
  return rowToAdminEntry(rows[0]);
}

export async function setEntryVisibility(slug: string, visibility: Visibility, adminNote?: string): Promise<AdminEntry | null> {
  const sql = await ensureSchema();
  const rows = adminNote !== undefined
    ? await sql`UPDATE entries SET visibility = ${visibility}, admin_note = ${adminNote || null}, updated_at = now() WHERE slug = ${slug} RETURNING *`
    : await sql`UPDATE entries SET visibility = ${visibility}, updated_at = now() WHERE slug = ${slug} RETURNING *`;
  return rows[0] ? rowToAdminEntry(rows[0]) : null;
}

export async function deleteEntry(slug: string): Promise<boolean> {
  const sql = await ensureSchema();
  const rows = await sql`DELETE FROM entries WHERE slug = ${slug} RETURNING slug`;
  return rows.length > 0;
}

export async function knownSlugsSet(): Promise<Set<string>> {
  const sql = await ensureSchema();
  const rows = await sql`SELECT slug FROM entries WHERE visibility = 'live'`;
  return new Set(rows.map((r) => String(r.slug)));
}

export async function syncAllEntries(): Promise<{ total: number; verified: number; stale: number; offline: number }> {
  const entries = await listAdminEntries();
  const nowIso = new Date().toISOString();
  const counts = { total: entries.length, verified: 0, stale: 0, offline: 0 };
  const CONCURRENCY = 4;
  for (let i = 0; i < entries.length; i += CONCURRENCY) {
    const batch = entries.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map(async (prev) => {
      const target = prev.requiresConfig ? (prev.configureUrl ?? prev.manifestUrl) : prev.manifestUrl;
      const probe = target
        ? await probeEndpoint(prev.kind, target, Boolean(prev.requiresConfig))
        : { ok: false, parsed: null, configReachable: false, error: 'Missing endpoint URL' };
      let merged = mergeWithLkg(stripAdminFields(prev), {
        kind: prev.kind, slug: prev.slug, name: prev.name, author: prev.author,
        languages: prev.languages, manifestUrl: prev.manifestUrl,
        requiresConfig: prev.requiresConfig, configureUrl: prev.configureUrl,
        configNote: prev.configNote, openSource: prev.openSource, repoUrl: prev.repoUrl,
        license: prev.license, order: prev.order, description: prev.description,
        iconUrl: prev.iconUrl, websiteUrl: prev.kind === 'addon' ? prev.websiteUrl : undefined,
      }, probe.parsed, nowIso, probe.configReachable);
      merged = await applyProviderAvailability(merged, probe.parsed);
      const providerJsUrls = probe.parsed && 'providerJsUrls' in probe.parsed ? probe.parsed.providerJsUrls : undefined;
      const health = await checkRepoHealth({
        kind: prev.kind,
        repoUrl: prev.repoUrl,
        manifestUrl: prev.manifestUrl,
        providerJsUrls,
        prev: {
          lastProviderCommitAt: prev.lastProviderCommitAt,
          isStale: prev.isStale,
          isObfuscated: prev.isObfuscated,
        },
        nowMs: Date.parse(nowIso),
      });
      await upsertEntry({
        ...merged,
        ...(health.lastProviderCommitAt ? { lastProviderCommitAt: health.lastProviderCommitAt } : {}),
        isStale: health.isStale,
        isObfuscated: health.isObfuscated,
        visibility: prev.visibility, adminNote: prev.adminNote, notes: prev.notes, contentTypes: prev.contentTypes, accessModel: prev.accessModel,
      });
      counts[merged.status]++;
    }));
  }
  await logAudit('sync_all', 'catalog', `${counts.verified} verified, ${counts.stale} stale, ${counts.offline} offline`);
  return counts;
}
