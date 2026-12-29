import type { APIRoute } from 'astro';
import { checkCsrfOrigin, getClientIp, hashRateKey, jsonResponse } from '../../lib/admin-auth';
import { getSiteSettings } from '../../lib/announcements';
import { checkRateLimit, hasDatabase, recordRateHit } from '../../lib/db';
import { isDeveloperContact } from '../../lib/developers';
import { notifyNewSubmission } from '../../lib/discord';
import {
  createSubmission,
  findPendingDuplicate,
  formatRequestId,
  isHoneypotTripped,
  setSubmissionThreadId,
  SubmissionInputSchema,
} from '../../lib/submissions';

export const prerender = false;

const SUBMIT_LIMIT = 1;
const SUBMIT_WINDOW_SEC = 21600;

function formatWait(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.ceil((sec % 3600) / 60);
  return h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${Math.max(1, m)}m`;
}

export const POST: APIRoute = async ({ request }) => {
  if (!hasDatabase()) {
    return jsonResponse({ ok: false, error: 'Review queue is temporarily unavailable.' }, 503);
  }
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return jsonResponse({ ok: false, error: 'Expected JSON request.' }, 415);
  }
  if (!checkCsrfOrigin(request)) {
    return jsonResponse({ ok: false, error: 'Invalid origin.' }, 403);
  }

  if (Number(request.headers.get('content-length') || 0) > 16384) {
    return jsonResponse({ ok: false, error: 'Payload too large.' }, 413);
  }
  let raw: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > 16384) return jsonResponse({ ok: false, error: 'Payload too large.' }, 413);
    raw = JSON.parse(text);
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON payload.' }, 400);
  }

  if (raw && typeof raw === 'object' && isHoneypotTripped((raw as Record<string, unknown>).hp)) {
    return jsonResponse({ ok: true, id: 0, requestId: 'NUV-0000' }, 201);
  }

  const parsed = SubmissionInputSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse({ ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid submission.' }, 400);
  }

  if (isDeveloperContact(parsed.data.contactHandle)) {
    return jsonResponse({ ok: false, error: 'Contact handles cannot start with "dev:".' }, 400);
  }

  const settings = await getSiteSettings();
  if (!settings.submissions_open) {
    return jsonResponse({ ok: false, error: 'Submissions are currently paused by maintainers.' }, 403);
  }

  const ipKey = hashRateKey('submit', getClientIp(request));
  const handleKey = hashRateKey('submit', `handle:${parsed.data.contactHandle.trim().toLowerCase()}`);
  const [ipRate, handleRate] = await Promise.all([
    checkRateLimit(ipKey, SUBMIT_LIMIT),
    checkRateLimit(handleKey, SUBMIT_LIMIT),
  ]);
  if (!ipRate.allowed || !handleRate.allowed) {
    const retry = Math.max(ipRate.retryAfterSec, handleRate.retryAfterSec);
    return jsonResponse(
      { ok: false, retryAfterSec: retry, error: `Cooldown active. You can submit again in ${formatWait(retry)}.` },
      429,
      { 'Retry-After': String(retry) },
    );
  }

  const endpoint = parsed.data.requiresConfig ? parsed.data.configureUrl : parsed.data.manifestUrl;
  const dupId = await findPendingDuplicate(endpoint);
  if (dupId !== null) {
    const reqId = formatRequestId(dupId);
    return jsonResponse(
      { ok: false, duplicate: true, requestId: reqId, error: `This endpoint is already pending review (${reqId}).` },
      409,
    );
  }

  const id = await createSubmission(parsed.data);
  await Promise.all([recordRateHit(ipKey, SUBMIT_WINDOW_SEC), recordRateHit(handleKey, SUBMIT_WINDOW_SEC)]);
  const hook = await notifyNewSubmission({
    mode: parsed.data.mode,
    targetSlug: parsed.data.targetSlug || null,
    kind: parsed.data.kind,
    name: parsed.data.name,
    author: parsed.data.author,
    contactHandle: parsed.data.contactHandle,
    description: parsed.data.description,
    languages: parsed.data.languages,
    requiresConfig: parsed.data.requiresConfig,
    manifestUrl: parsed.data.manifestUrl,
    configureUrl: parsed.data.configureUrl,
    openSource: parsed.data.openSource,
    repoUrl: parsed.data.repoUrl,
    license: parsed.data.license,
  });
  if (hook.threadId) await setSubmissionThreadId(id, hook.threadId).catch(() => undefined);
  return jsonResponse({ ok: true, id, requestId: formatRequestId(id) }, 201);
};
