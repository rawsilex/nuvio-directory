import type { APIRoute } from 'astro';
import { z } from 'zod';
import { changeEntryVisibility, removeEntry, saveAdminEntry } from '../../../lib/admin-entry-actions';
import { reviewSubmissionAction } from '../../../lib/admin-review-actions';
import {
  authorizeAdminPortal, buildSessionCookie, createDbSession, deleteDbSession,
  getClientIp, hashRateKey, jsonResponse, noStoreHeaders, notFoundResponse, revokeAllDbSessions, verifyAdminToken,
} from '../../../lib/admin-auth';
import { AnnouncementSchema, deleteAnnouncement, saveAnnouncement, saveSiteSettings, SiteSettingsSchema } from '../../../lib/announcements';
import { VisibilitySchema } from '../../../lib/catalog';
import { checkRateLimit, clearRateLimit, hasDatabase, logAudit, recordRateHit } from '../../../lib/db';
import {
  createDeveloper, deleteDeveloper, generatePassword, setDeveloperDisabled, setDeveloperPassword,
  setDeveloperSlugs, SlugListSchema, UsernameSchema,
} from '../../../lib/developers';
import { getDiscordWebhookUrl, sendTestWebhook } from '../../../lib/discord';
import { listAdminEntries, syncAllEntries } from '../../../lib/entries-db';
import { probeEndpoint } from '../../../lib/probe';
import { reorderEntries } from '../../../lib/reorder';

export const prerender = false;
const IP_LIMIT = 5;
const IP_WINDOW_SEC = 900;
const GLOBAL_LIMIT = 25;
const GLOBAL_WINDOW_SEC = 3600;
const GLOBAL_KEY = 'global-login-circuit';

export const GET: APIRoute = async ({ params, request, url }) => {
  const auth = await authorizeAdminPortal(params.portal, request);
  if (!auth.ok) return notFoundResponse();
  if (!auth.authenticated) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  if (!hasDatabase()) return jsonResponse({ ok: false, error: 'DATABASE_URL not configured' }, 503);

  if (params.action === 'export') {
    const entries = await listAdminEntries();
    await logAudit('export_backup', 'catalog', `${entries.length} entries`);
    return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), entries }, null, 2), {
      status: 200,
      headers: noStoreHeaders({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="nuvio-catalog-backup.json"' }),
    });
  }
  if (params.action === 'entries') {
    return jsonResponse({ ok: true, entries: await listAdminEntries(url.searchParams.get('filter') ?? undefined) });
  }
  return notFoundResponse();
};

export const POST: APIRoute = async ({ params, request }) => {
  const auth = await authorizeAdminPortal(params.portal, request);
  if (!auth.ok) return notFoundResponse();

  const action = params.action;
  if (Number(request.headers.get('content-length') || 0) > 65536) {
    return jsonResponse({ ok: false, error: 'Payload too large.' }, 413);
  }
  let body: Record<string, any> = {};
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > 65536) return jsonResponse({ ok: false, error: 'Payload too large.' }, 413);
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return jsonResponse({ ok: false, error: 'Invalid JSON body.' }, 400);
    body = parsed;
  } catch { return jsonResponse({ ok: false, error: 'Invalid JSON body.' }, 400); }

  if (action === 'login') {
    if (!hasDatabase()) return jsonResponse({ ok: false, error: 'DATABASE_URL not configured.' }, 503);
    const keyHash = hashRateKey('login', getClientIp(request));
    const [ipRate, globalRate] = await Promise.all([checkRateLimit(keyHash, IP_LIMIT), checkRateLimit(GLOBAL_KEY, GLOBAL_LIMIT)]);
    if (!ipRate.allowed || !globalRate.allowed) {
      const retry = Math.max(ipRate.retryAfterSec, globalRate.retryAfterSec);
      return jsonResponse({ ok: false, error: `Too many failed attempts. Retry in ${Math.ceil(retry / 60)} min.` }, 429, { 'Retry-After': String(retry) });
    }
    const candidate = typeof body.token === 'string' ? body.token.trim() : '';
    if (!verifyAdminToken(candidate, auth.token)) {
      await Promise.all([recordRateHit(keyHash, IP_WINDOW_SEC), recordRateHit(GLOBAL_KEY, GLOBAL_WINDOW_SEC)]);
      return jsonResponse({ ok: false, error: 'Invalid token.' }, 401);
    }
    await clearRateLimit(keyHash);
    const sid = await createDbSession(auth.token);
    await logAudit('login', 'admin');
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': buildSessionCookie(sid, undefined, request.url) });
  }

  if (action === 'logout') {
    if (auth.authenticated) {
      await deleteDbSession(request);
      if (hasDatabase()) await logAudit('logout', 'admin');
    }
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': buildSessionCookie('', 0, request.url) });
  }

  if (!auth.authenticated) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);

  if (action === 'probe') {
    const parsed = z.object({ kind: z.enum(['plugin', 'addon']), url: z.string().trim().min(1), requiresConfig: z.boolean().optional().default(false) }).safeParse(body);
    if (!parsed.success) return jsonResponse({ ok: false, error: 'Invalid probe parameters.' }, 400);
    const result = await probeEndpoint(parsed.data.kind, parsed.data.url, parsed.data.requiresConfig);
    return jsonResponse({ ok: result.ok, result });
  }

  if (!hasDatabase()) return jsonResponse({ ok: false, error: 'DATABASE_URL not configured.' }, 503);

  try {
    if (action === 'developer-create') {
      const p = z.object({ username: UsernameSchema, slugs: SlugListSchema }).parse(body);
      const { developer, password } = await createDeveloper(p.username, p.slugs);
      await logAudit('developer_create', developer.username);
      return jsonResponse({ ok: true, username: developer.username, password });
    }
    if (action === 'developer-update') {
      const p = z.object({ id: z.number().int().positive(), op: z.enum(['slugs', 'reset', 'disable', 'enable', 'delete']), slugs: SlugListSchema.default([]) }).parse(body);
      const password = p.op === 'reset' ? generatePassword() : undefined;
      const ok = password ? await setDeveloperPassword(p.id, password)
        : p.op === 'slugs' ? await setDeveloperSlugs(p.id, p.slugs)
        : p.op === 'delete' ? await deleteDeveloper(p.id)
        : await setDeveloperDisabled(p.id, p.op === 'disable');
      if (!ok) return jsonResponse({ ok: false, error: 'Account not found.' }, 404);
      await logAudit(`developer_${p.op}`, String(p.id));
      return jsonResponse({ ok: true, password });
    }
    if (action === 'entry') return jsonResponse({ ok: true, entry: await saveAdminEntry(body) });
    if (action === 'visibility') {
      const p = z.object({ slug: z.string().trim().min(1), visibility: VisibilitySchema, adminNote: z.string().trim().max(500).optional() }).safeParse(body);
      if (!p.success) return jsonResponse({ ok: false, error: 'Invalid visibility request.' }, 400);
      const updated = await changeEntryVisibility(p.data.slug, p.data.visibility, p.data.adminNote);
      return updated ? jsonResponse({ ok: true, entry: updated }) : jsonResponse({ ok: false, error: 'Not found' }, 404);
    }
    if (action === 'delete-entry') {
      const slug = typeof body.slug === 'string' ? body.slug.trim() : '';
      if (!slug) return jsonResponse({ ok: false, error: 'Missing slug.' }, 400);
      return (await removeEntry(slug)) ? jsonResponse({ ok: true }) : jsonResponse({ ok: false, error: 'Not found' }, 404);
    }
    if (action === 'sync-all') return jsonResponse({ ok: true, summary: await syncAllEntries() });
    if (action === 'reorder-entries') {
      const out = await reorderEntries(body);
      return out.ok ? jsonResponse({ ok: true, count: out.count }) : jsonResponse({ ok: false, error: out.error }, out.status);
    }
    if (action === 'submission-review') {
      const p = z.object({ id: z.coerce.number().int().positive(), decision: z.enum(['approve_live', 'approve_hold', 'reject']), reviewNote: z.string().trim().max(500).optional() }).safeParse(body);
      if (!p.success) return jsonResponse({ ok: false, error: 'Invalid review request.' }, 400);
      const out = await reviewSubmissionAction(p.data.id, p.data.decision, p.data.reviewNote);
      return jsonResponse(out, out.status);
    }
    if (action === 'announcement-save') {
      const p = AnnouncementSchema.safeParse(body);
      if (!p.success) return jsonResponse({ ok: false, error: p.error.issues[0]?.message ?? 'Invalid announcement.' }, 400);
      await saveAnnouncement(p.data);
      await logAudit('announcement_save', p.data.tone, p.data.message.slice(0, 80));
      return jsonResponse({ ok: true });
    }
    if (action === 'announcement-delete') {
      const id = Number(body.id);
      if (!Number.isInteger(id) || id <= 0) return jsonResponse({ ok: false, error: 'Invalid ID.' }, 400);
      await deleteAnnouncement(id);
      await logAudit('announcement_delete', String(id));
      return jsonResponse({ ok: true });
    }
    if (action === 'settings-save') {
      const p = SiteSettingsSchema.safeParse(body);
      if (!p.success) return jsonResponse({ ok: false, error: p.error.issues[0]?.message ?? 'Invalid settings.' }, 400);
      await saveSiteSettings(p.data);
      await logAudit('settings_save', 'site_settings');
      return jsonResponse({ ok: true });
    }
    if (action === 'revoke-sessions') {
      await revokeAllDbSessions();
      await logAudit('revoke_all_sessions', 'admin_sessions');
      return jsonResponse({ ok: true }, 200, { 'Set-Cookie': buildSessionCookie('', 0, request.url) });
    }
    if (action === 'test-webhook') {
      if (!getDiscordWebhookUrl()) {
        return jsonResponse({ ok: false, message: 'DISCORD_WEBHOOK_URL is not configured.', error: 'DISCORD_WEBHOOK_URL is not configured.' }, 400);
      }
      const res = await sendTestWebhook();
      await logAudit('webhook.test', res.ok ? (res.mode ?? 'ok') : 'failed', res.ok ? 'Connected' : res.error);
      if (res.ok) {
        const message = res.mode === 'forum' ? 'Connected! Test thread created in your forum channel.' : 'Connected! Test message posted to Discord.';
        return jsonResponse({ ok: true, mode: res.mode, message }, 200);
      }
      const status = res.error?.includes('invalid') || res.error?.includes('not set') ? 400 : 502;
      return jsonResponse({ ok: false, message: res.error, error: res.error }, status);
    }
  } catch (err) {
    const msg = err instanceof z.ZodError ? err.issues[0]?.message : (err instanceof Error ? err.message : 'Request failed.');
    return jsonResponse({ ok: false, error: msg || 'Request failed.' }, 400);
  }
  return notFoundResponse();
};
