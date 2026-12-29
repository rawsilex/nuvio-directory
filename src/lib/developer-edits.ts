import { z } from 'zod';
import type { AdminEntry } from './catalog.ts';
import { checkRateLimit, ensureSchema, logAudit, recordRateHit } from './db.ts';
import { DEV_CONTACT_PREFIX, DeveloperError, type Developer } from './developers.ts';
import { notifyNewSubmission } from './discord.ts';
import { getAdminEntry } from './entries-db.ts';
import { createSubmission, setSubmissionThreadId, SubmissionInputSchema, type SubmissionInput } from './submissions.ts';

export const LINK_KEYS = ['manifestUrl', 'configureUrl', 'repoUrl', 'websiteUrl', 'iconUrl'] as const;
const REVIEW_LIMIT = 10;
const REVIEW_WINDOW_SEC = 3600;
type Links = Record<(typeof LINK_KEYS)[number], string>;

const text = z.string().trim();
export const DeveloperEditSchema = z.object({
  slug: text.min(1),
  description: text.min(1, 'Description required.').max(200),
  notes: text.max(1000).default(''),
  configNote: text.max(140).default(''),
  languages: z.array(z.string()).max(20),
  manifestUrl: text.default(''),
  configureUrl: text.default(''),
  repoUrl: text.default(''),
  websiteUrl: text.default(''),
  iconUrl: text.default(''),
});

const liveLinks = (e: AdminEntry): Links => ({
  manifestUrl: e.manifestUrl ?? '',
  configureUrl: e.configureUrl ?? '',
  repoUrl: e.repoUrl ?? '',
  websiteUrl: e.kind === 'addon' ? (e.websiteUrl ?? '') : '',
  iconUrl: e.iconUrl ?? '',
});

const contactFor = (d: Developer): string => `${DEV_CONTACT_PREFIX}${d.username}`;

export async function getPendingLinks(developer: Developer, slug: string): Promise<{ id: number; links: Partial<Links> } | null> {
  const sql = await ensureSchema();
  const rows = await sql`
    SELECT id, payload FROM submissions
    WHERE status = 'pending' AND target_slug = ${slug} AND contact_handle = ${contactFor(developer)}
    ORDER BY id DESC LIMIT 1
  `;
  if (!rows[0]) return null;
  const p = rows[0].payload as Partial<Links>;
  return { id: Number(rows[0].id), links: Object.fromEntries(LINK_KEYS.map((k) => [k, p[k] ?? ''])) };
}

export async function saveDeveloperEdit(developer: Developer, raw: unknown): Promise<{ review: boolean }> {
  const edit = DeveloperEditSchema.parse(raw);
  if (!developer.slugs.includes(edit.slug)) throw new DeveloperError('You cannot edit this entry.');
  const entry = await getAdminEntry(edit.slug);
  if (!entry) throw new DeveloperError('Entry no longer exists.');

  const current = liveLinks(entry);
  const next = Object.fromEntries(LINK_KEYS.map((k) => [k, edit[k] || current[k]])) as Links;
  if (entry.requiresConfig) next.manifestUrl = current.manifestUrl;
  else next.configureUrl = current.configureUrl;
  if (entry.kind !== 'addon') next.websiteUrl = '';
  const changed = LINK_KEYS.some((k) => next[k] !== current[k]);

  const parsed = SubmissionInputSchema.safeParse({
    mode: 'update',
    targetSlug: entry.slug,
    kind: entry.kind,
    name: entry.name.slice(0, 60),
    author: entry.author.slice(0, 60),
    contactHandle: contactFor(developer),
    description: edit.description,
    notes: edit.notes,
    languages: edit.languages,
    contentTypes: entry.contentTypes,
    accessModel: entry.accessModel,
    requiresConfig: Boolean(entry.requiresConfig),
    configNote: edit.configNote,
    ...next,
    openSource: Boolean(next.repoUrl),
    license: entry.license ?? '',
    rules: true,
  });
  if (!parsed.success) throw new DeveloperError(parsed.error.issues[0]?.message ?? 'Invalid edit.');
  const input: SubmissionInput = parsed.data;

  const pending = await getPendingLinks(developer, entry.slug);
  const unchanged = pending !== null && LINK_KEYS.every((k) => (pending.links[k] ?? '') === input[k]);
  const rateKey = `developer-review:${developer.id}`;
  if (changed && !unchanged && !(await checkRateLimit(rateKey, REVIEW_LIMIT)).allowed) {
    throw new DeveloperError('Too many link changes. Try again in an hour.');
  }

  const sql = await ensureSchema();
  await sql`
    UPDATE entries SET description = ${input.description}, notes = ${input.notes || null},
      languages = ${JSON.stringify(input.languages)}::jsonb,
      config_note = ${entry.requiresConfig ? input.configNote || null : null}, updated_at = now()
    WHERE slug = ${entry.slug}
  `;
  await logAudit('developer_edit', entry.slug, developer.username);

  const { hp: _hp, rules: _rules, ...payload } = input;
  if (pending && changed && unchanged) {
    await sql`UPDATE submissions SET payload = ${JSON.stringify(payload)}::jsonb WHERE id = ${pending.id}`;
    return { review: true };
  }

  const id = changed ? await createSubmission(input) : null;
  if (pending) await sql`DELETE FROM submissions WHERE id = ${pending.id} AND status = 'pending'`;
  if (id === null) return { review: false };
  await recordRateHit(rateKey, REVIEW_WINDOW_SEC);
  const hook = await notifyNewSubmission({
    mode: 'update', targetSlug: entry.slug, kind: input.kind, name: input.name, author: input.author,
    contactHandle: input.contactHandle, description: input.description, languages: input.languages,
    requiresConfig: input.requiresConfig, manifestUrl: input.manifestUrl, configureUrl: input.configureUrl,
    openSource: input.openSource, repoUrl: input.repoUrl, license: input.license,
  });
  if (hook.threadId) await setSubmissionThreadId(id, hook.threadId).catch(() => undefined);
  return { review: true };
}
