import { resolveLanguages } from './catalog.ts';
import { siteBase } from './site.ts';

const SNOWFLAKE_RE = /^\d{17,22}$/;
const WEBHOOK_HOSTS = new Set(['discord.com', 'ptb.discord.com', 'canary.discord.com', 'discordapp.com']);
const WEBHOOK_PATH_RE = /^\/api\/webhooks\/\d{17,22}\/[A-Za-z0-9_-]{20,120}\/?$/;
const CONTROL_ZW_RE = /[\x00-\x08\x0b-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]+/g;

export interface ParsedWebhook { baseUrl: string; defaultThreadId: string | null; }
interface EmbedField { name: string; value: string; inline?: boolean; }
interface DiscordEmbed { title: string; description?: string; color: number; fields?: EmbedField[]; footer?: { text: string }; timestamp?: string; }
interface WebhookResult { ok: boolean; status?: number; mode?: 'channel' | 'forum'; threadId: string | null; error?: string; }

export interface SubmissionNotification {
  mode: 'new' | 'update'; targetSlug?: string | null; kind: 'plugin' | 'addon'; name: string;
  author: string; contactHandle: string; description: string; languages: string[];
  requiresConfig?: boolean; manifestUrl?: string | null; configureUrl?: string | null;
  openSource?: boolean; repoUrl?: string | null; license?: string | null;
}

export interface DecisionNotification {
  outcome: 'approved_live' | 'approved_held' | 'rejected'; kind: 'plugin' | 'addon'; name: string;
  slug?: string | null; openSource?: boolean; repoUrl?: string | null; license?: string | null;
  author?: string | null; contactHandle?: string | null; reviewNote?: string | null;
  threadId?: string | null; siteUrl?: string;
}

export const getDiscordWebhookUrl = (): string | undefined => process.env.DISCORD_WEBHOOK_URL?.trim() || undefined;

export function parseDiscordWebhookUrl(raw?: string): ParsedWebhook | null {
  const input = raw?.trim();
  if (!input) return null;
  try {
    const u = new URL(input);
    const host = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    if (!WEBHOOK_HOSTS.has(host) || !WEBHOOK_PATH_RE.test(u.pathname)) return null;
    for (const key of u.searchParams.keys()) if (key !== 'thread_id') return null;
    const tids = u.searchParams.getAll('thread_id');
    if (tids.length > 1 || (tids.length === 1 && !SNOWFLAKE_RE.test(tids[0]!))) return null;
    return { baseUrl: `https://${host}${u.pathname.replace(/\/$/, '')}`, defaultThreadId: tids[0] ?? null };
  } catch { return null; }
}

export function cleanText(value: unknown, maxLen: number, escapeBrackets = true): string {
  const base = String(value ?? '').replace(CONTROL_ZW_RE, ' ').replace(/\s+/g, ' ').trim();
  const text = (escapeBrackets ? base.replace(/[[\]]/g, (m) => `\\${m}`) : base).replace(/@/g, '@\u200b');
  return text.length <= maxLen ? text : `${text.slice(0, Math.max(0, maxLen - 1)).replace(/\\$/, '').trimEnd()}…`;
}

export function safeLink(label: string, url?: string | null): string {
  const raw = (url ?? '').trim();
  if (!raw.startsWith('https://') || /[\s<>)]/.test(raw)) return 'None';
  try { return new URL(raw).protocol === 'https:' ? `[${label}](${raw})` : 'None'; }
  catch { return 'None'; }
}

const bound = (v: string, n: number): string => (v.length <= n ? v : `${v.slice(0, n - 1)}…`);
const kindLabel = (k: 'plugin' | 'addon'): string => (k === 'addon' ? 'HTTP Add-on' : 'JS Plugin');
const statusError = (s: number): string =>
  s === 404 ? 'Webhook not found (404). Check DISCORD_WEBHOOK_URL.'
    : s === 429 ? 'Discord rate-limited the webhook (429). Retry shortly.'
      : `Discord returned HTTP ${s}.`;

const postWebhook = (url: string, body: Record<string, unknown>) =>
  fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'NuvioDirectory/1.2' },
    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(3000),
  });

async function sendWebhook(embed: DiscordEmbed, opts: { threadId?: string | null; threadName?: string } = {}): Promise<WebhookResult> {
  const raw = getDiscordWebhookUrl();
  if (!raw) return { ok: false, threadId: null, error: 'DISCORD_WEBHOOK_URL is not set.' };
  const parsed = parseDiscordWebhookUrl(raw);
  if (!parsed) return { ok: false, threadId: null, error: 'DISCORD_WEBHOOK_URL is invalid.' };
  const explicit = opts.threadId && SNOWFLAKE_RE.test(opts.threadId) ? opts.threadId : null;
  const threadId = explicit ?? parsed.defaultThreadId;
  const bounded: DiscordEmbed = {
    ...embed,
    title: bound(embed.title, 140),
    description: embed.description ? bound(embed.description, 260) : undefined,
    fields: embed.fields?.map((f) => ({ ...f, value: bound(f.value || '—', 240) })),
    footer: embed.footer ? { text: bound(embed.footer.text, 100) } : undefined,
  };
  const body = { username: 'Nuvio Directory', allowed_mentions: { parse: [] }, embeds: [bounded] };
  try {
    const res = await postWebhook(threadId ? `${parsed.baseUrl}?thread_id=${threadId}` : parsed.baseUrl, body);
    if (res.ok) return { ok: true, status: res.status, mode: 'channel', threadId };
    if (res.status === 400 && !threadId && opts.threadName) {
      const errData = (await res.json().catch(() => null)) as { code?: number; message?: string } | null;
      if (errData?.code === 220001 || /thread_name/i.test(String(errData?.message ?? ''))) {
        const retry = await postWebhook(`${parsed.baseUrl}?wait=true`, { ...body, thread_name: cleanText(opts.threadName, 90, false) });
        if (!retry.ok) return { ok: false, status: retry.status, threadId: null, error: statusError(retry.status) };
        const created = (await retry.json().catch(() => null)) as { channel_id?: unknown } | null;
        const createdId = typeof created?.channel_id === 'string' && SNOWFLAKE_RE.test(created.channel_id) ? created.channel_id : null;
        return { ok: true, status: retry.status, mode: 'forum', threadId: createdId };
      }
    }
    return { ok: false, status: res.status, threadId: null, error: statusError(res.status) };
  } catch (err) {
    const timeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return { ok: false, threadId: null, error: timeout ? 'Discord webhook timed out.' : 'Failed to reach Discord webhook.' };
  }
}

export async function notifyNewSubmission(s: SubmissionNotification): Promise<{ threadId: string | null }> {
  try {
    const type = kindLabel(s.kind);
    const isUpdate = s.mode === 'update';
    const langs = resolveLanguages(s.languages).map((l) => l.label).join(', ') || 'Unspecified';
    const fields: EmbedField[] = [{ name: 'Type', value: type, inline: true }];
    if (isUpdate && s.targetSlug) fields.push({ name: 'Target Slug', value: `\`${cleanText(s.targetSlug, 80)}\``, inline: true });
    fields.push(
      { name: 'Languages', value: cleanText(langs, 240), inline: true },
      { name: 'Source Link', value: s.requiresConfig ? `Configure: ${safeLink('Open', s.configureUrl)}` : `Manifest: ${safeLink('Open', s.manifestUrl)}` },
      { name: 'Source Code', value: s.openSource && s.repoUrl ? `${safeLink('Repository', s.repoUrl)}${s.license ? ` \u2022 ${cleanText(s.license, 40)}` : ''}` : 'Closed source / Not provided' },
      { name: 'Submitted By', value: cleanText(`${s.author} (${s.contactHandle})`, 240) },
    );
    const res = await sendWebhook({
      color: 0x3b82f6, title: cleanText(`${isUpdate ? 'Update Request' : 'New Submission'}: ${s.name}`, 140),
      description: cleanText(s.description, 260), fields,
      footer: { text: 'Pending review in Admin Console' }, timestamp: new Date().toISOString(),
    }, { threadName: `[${isUpdate ? 'Update' : 'New'}] ${cleanText(s.name, 60, false)} (${type})` });
    return { threadId: res.threadId };
  } catch { return { threadId: null }; }
}

export async function notifySubmissionDecision(d: DecisionNotification): Promise<boolean> {
  try {
    const type = kindLabel(d.kind);
    const repoField: EmbedField[] = d.openSource && d.repoUrl
      ? [{ name: 'Source Code', value: `${safeLink('Repository', d.repoUrl)}${d.license ? ` \u2022 ${cleanText(d.license, 40)}` : ''}` }] : [];
    const note = d.reviewNote?.trim();
    const noteField: EmbedField[] = note ? [{ name: 'Review Note', value: cleanText(note, 240) }] : [];
    const slug = d.slug ? encodeURIComponent(d.slug) : '';
    const liveUrl = d.outcome === 'approved_live' && slug ? `${siteBase(d.siteUrl)}/${d.kind === 'plugin' ? 'plugins' : 'addons'}/${slug}/` : null;
    const cfg = d.outcome === 'approved_live'
      ? { color: 0x22c55e, label: 'Approved & Live', fields: [...(liveUrl ? [{ name: 'Live Page', value: safeLink('Open Listing', liveUrl) }] : []), { name: 'Type', value: type, inline: true }, ...repoField, ...noteField] }
      : d.outcome === 'approved_held'
        ? { color: 0xf59e0b, label: 'Approved (On Hold)', fields: [{ name: 'Status', value: 'Saved hidden until released', inline: true }, { name: 'Type', value: type, inline: true }, ...repoField, ...noteField] }
        : { color: 0xef4444, label: 'Rejected', fields: [{ name: 'Type', value: type, inline: true }, { name: 'Submitted By', value: cleanText(`${d.author ?? 'Unknown'}${d.contactHandle ? ` (${d.contactHandle})` : ''}`, 240) }, { name: 'Review Note', value: note ? cleanText(note, 240) : 'No reason provided' }] };
    const res = await sendWebhook({
      color: cfg.color, title: cleanText(`${cfg.label}: ${d.name}`, 140), fields: cfg.fields,
      footer: { text: 'Nuvio Directory Review' }, timestamp: new Date().toISOString(),
    }, { threadId: d.threadId });
    return res.ok;
  } catch { return false; }
}

export async function sendTestWebhook(): Promise<{ ok: boolean; mode?: 'channel' | 'forum'; error?: string }> {
  const res = await sendWebhook({
    color: 0x22c55e, title: 'Webhook Connected',
    description: 'Submissions and admin review decisions will post here automatically.',
    footer: { text: 'Nuvio Directory' }, timestamp: new Date().toISOString(),
  }, { threadName: 'Webhook Connection Test' });
  return { ok: res.ok, mode: res.mode, error: res.error };
}
