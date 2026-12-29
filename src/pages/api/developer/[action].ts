import type { APIRoute } from 'astro';
import { z } from 'zod';
import { checkCsrfOrigin, getClientIp, hashRateKey, jsonResponse, notFoundResponse } from '../../../lib/admin-auth';
import { checkRateLimit, clearRateLimit, hasDatabase, recordRateHit } from '../../../lib/db';
import { saveDeveloperEdit } from '../../../lib/developer-edits';
import {
  buildDevCookie, changeOwnPassword, getSessionDeveloper, loginDeveloper, logoutDeveloper, DeveloperError, PasswordSchema,
} from '../../../lib/developers';

export const prerender = false;
const LIMIT = 8;
const WINDOW_SEC = 900;

export const POST: APIRoute = async ({ params, request }) => {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json') || !checkCsrfOrigin(request)) {
    return jsonResponse({ ok: false, error: 'Forbidden' }, 403);
  }
  if (!hasDatabase()) return jsonResponse({ ok: false, error: 'Developer login is unavailable.' }, 503);

  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > 16384) return jsonResponse({ ok: false, error: 'Payload too large.' }, 413);
    body = JSON.parse(text);
    if (!body || typeof body !== 'object') throw new Error();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body.' }, 400);
  }

  try {
    if (params.action === 'login') {
      const username = String(body.username ?? '').trim().toLowerCase().slice(0, 32);
      const password = String(body.password ?? '').slice(0, 128);
      const keys = [hashRateKey('login', `dev:${getClientIp(request)}`), hashRateKey('login', `dev-user:${username}`)];
      const rates = await Promise.all(keys.map((k) => checkRateLimit(k, LIMIT)));
      if (rates.some((r) => !r.allowed)) return jsonResponse({ ok: false, error: 'Too many failed attempts. Try again in 15 minutes.' }, 429);
      const sid = await loginDeveloper(username, password);
      if (!sid) {
        await Promise.all(keys.map((k) => recordRateHit(k, WINDOW_SEC)));
        return jsonResponse({ ok: false, error: 'Wrong username or password.' }, 401);
      }
      await Promise.all(keys.map(clearRateLimit));
      return jsonResponse({ ok: true }, 200, { 'Set-Cookie': buildDevCookie(sid, undefined, request.url) });
    }

    const developer = await getSessionDeveloper(request);
    if (params.action === 'logout') {
      await logoutDeveloper(request);
      return jsonResponse({ ok: true }, 200, { 'Set-Cookie': buildDevCookie('', 0, request.url) });
    }
    if (!developer) return jsonResponse({ ok: false, error: 'Please sign in again.' }, 401);

    if (params.action === 'save') return jsonResponse({ ok: true, ...(await saveDeveloperEdit(developer, body)) });
    if (params.action === 'password') {
      const next = PasswordSchema.parse(body.next);
      const key = hashRateKey('login', `dev-password:${developer.id}`);
      if (!(await checkRateLimit(key, LIMIT)).allowed) return jsonResponse({ ok: false, error: 'Too many failed attempts. Try again in 15 minutes.' }, 429);
      const sid = await changeOwnPassword(developer, String(body.current ?? '').slice(0, 128), next);
      if (!sid) {
        await recordRateHit(key, WINDOW_SEC);
        return jsonResponse({ ok: false, error: 'Current password is wrong.' }, 400);
      }
      await clearRateLimit(key);
      return jsonResponse({ ok: true }, 200, { 'Set-Cookie': buildDevCookie(sid, undefined, request.url) });
    }
  } catch (err) {
    if (err instanceof z.ZodError) return jsonResponse({ ok: false, error: err.issues[0]?.message ?? 'Invalid request.' }, 400);
    if (err instanceof DeveloperError) return jsonResponse({ ok: false, error: err.message }, 400);
    console.error('developer api', err);
    return jsonResponse({ ok: false, error: 'Request failed.' }, 500);
  }
  return notFoundResponse();
};
