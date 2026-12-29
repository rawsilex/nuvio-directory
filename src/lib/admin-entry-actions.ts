import { z } from 'zod';
import { VisibilitySchema, type AdminEntry, type Visibility } from './catalog.ts';
import { logAudit } from './db.ts';
import { unassignSlug } from './developers.ts';
import { deleteEntry, getAdminEntry, setEntryVisibility, upsertEntry } from './entries-db.ts';
import { normalizeLanguageList, toStoredLanguages } from './languages.ts';
import { getNextSortOrder } from './reorder.ts';
import { isSafePublicHttpsUrl } from './url.ts';

const safeOptUrl = z.string().trim().optional().default('').refine(
  (u) => !u || isSafePublicHttpsUrl(u),
  'URL must be a valid public https:// address.',
);

const AdminEntryPayloadSchema = z.object({
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]+$/, 'Slug may only contain lowercase letters, numbers, and hyphens.'),
  kind: z.enum(['plugin', 'addon']),
  name: z.string().trim().min(1).max(80),
  author: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).optional().default(''),
  notes: z.string().trim().max(1000).optional().default(''),
  languages: z.array(z.string()).superRefine((arr, ctx) => {
    const res = normalizeLanguageList(arr);
    if (!res.ok) ctx.addIssue({ code: 'custom', message: res.error });
  }).transform((arr) => {
    const res = normalizeLanguageList(arr);
    return res.ok ? toStoredLanguages(res.value) : arr;
  }),
  requiresConfig: z.boolean().optional().default(false),
  manifestUrl: safeOptUrl,
  configureUrl: safeOptUrl,
  configNote: z.string().trim().max(160).optional().default(''),
  openSource: z.boolean().optional().default(false),
  repoUrl: safeOptUrl,
  license: z.string().trim().max(40).optional().default(''),
  websiteUrl: safeOptUrl,
  iconUrl: safeOptUrl,
  addonId: z.string().trim().max(120).optional().default(''),
  version: z.string().trim().max(40).optional().default(''),
  types: z.array(z.string().trim().min(1)).optional().default([]),
  resources: z.array(z.string().trim().min(1)).optional().default([]),
  scrapers: z.array(z.object({ name: z.string().min(1), icon: safeOptUrl.optional() })).optional().default([]),
  visibility: VisibilitySchema.default('live'),
  adminNote: z.string().trim().max(500).optional().default(''),
  order: z.number().int().min(0).max(9999).optional(),
  status: z.enum(['verified', 'stale', 'offline']).optional(),
}).superRefine((v, ctx) => {
  if (v.requiresConfig && !v.configureUrl) ctx.addIssue({ code: 'custom', message: 'Configuration URL required.' });
  else if (!v.requiresConfig && !v.manifestUrl) ctx.addIssue({ code: 'custom', message: 'Manifest URL required.' });
});

export async function saveAdminEntry(raw: unknown): Promise<AdminEntry> {
  const data = AdminEntryPayloadSchema.parse(raw);
  const existing = await getAdminEntry(data.slug);
  const nowIso = new Date().toISOString();
  const order = existing ? existing.order : await getNextSortOrder();
  const base = {
    slug: data.slug,
    name: data.name,
    author: data.author,
    description: data.description || undefined,
    notes: data.notes || undefined,
    languages: data.languages,
    contentTypes: existing?.contentTypes ?? [],
    accessModel: existing?.accessModel ?? [],
    order,
    status: data.status ?? existing?.status ?? 'verified',
    visibility: data.visibility,
    adminNote: data.adminNote || undefined,
    lastVerifiedAt: existing?.lastVerifiedAt ?? nowIso,
    requiresConfig: data.requiresConfig || undefined,
    manifestUrl: data.requiresConfig ? undefined : (data.manifestUrl || undefined),
    configureUrl: data.requiresConfig ? (data.configureUrl || undefined) : undefined,
    configNote: data.requiresConfig ? (data.configNote || undefined) : undefined,
    openSource: data.openSource || undefined,
    repoUrl: data.repoUrl || undefined,
    license: data.license || undefined,
    iconUrl: data.iconUrl || undefined,
  };
  const entry: AdminEntry = data.kind === 'plugin'
    ? {
        ...base,
        kind: 'plugin',
        scrapers: data.scrapers.map((s) => (s.icon ? { name: s.name, icon: s.icon } : { name: s.name })),
      }
    : {
        ...base,
        kind: 'addon',
        addonId: data.addonId || (existing?.kind === 'addon' ? existing.addonId : `addon.${data.slug}`),
        version: data.version || (existing?.kind === 'addon' ? existing.version : '0.0.0'),
        types: data.types.length ? data.types : (existing?.kind === 'addon' ? existing.types : []),
        resources: data.resources.length ? data.resources : (existing?.kind === 'addon' ? existing.resources : []),
        websiteUrl: data.websiteUrl || undefined,
      };
  const saved = await upsertEntry(entry);
  await logAudit(existing ? 'entry_update' : 'entry_create', saved.slug, `${saved.kind} (${saved.visibility})`);
  return saved;
}

export async function changeEntryVisibility(slug: string, visibility: Visibility, adminNote?: string): Promise<AdminEntry | null> {
  const updated = await setEntryVisibility(slug, visibility, adminNote);
  if (updated) await logAudit(`entry_${visibility}`, slug, adminNote || undefined);
  return updated;
}

export async function removeEntry(slug: string): Promise<boolean> {
  const ok = await deleteEntry(slug);
  if (ok) {
    await unassignSlug(slug);
    await logAudit('entry_remove', slug);
  }
  return ok;
}
