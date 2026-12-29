import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ensureSchema, hasDatabase } from './db.ts';

export const ADMIN_COOKIE_NAME = 'nuvio_admin';
export const SESSION_TTL_SEC = 3600;
const PORTAL_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const RESERVED_PORTALS = new Set([
  'api', 'plugins', 'addons', 'languages', 'guide', 'submit', 'developer', '_astro',
  'admin', 'login', 'dashboard', 'wp-admin', 'console', 'sitemap.xml', 'robots.txt',
]);

const sha256 = (input: string): Buffer => createHash('sha256').update(input).digest();
const sha256Hex = (input: string): string => createHash('sha256').update(input).digest('hex');
const safeEqual = (a: string, b: string): boolean => timingSafeEqual(sha256(a), sha256(b));

export function isValidPortalSlug(slug: string | undefined): slug is string {
  return Boolean(slug && PORTAL_RE.test(slug) && !RESERVED_PORTALS.has(slug.toLowerCase()));
}

export function getAdminEnv(): { portal: string; token: string } | null {
  const portal = process.env.ADMIN_PATH?.trim();
  const token = process.env.ADMIN_TOKEN?.trim();
  return isValidPortalSlug(portal) && token && token.length >= 8 ? { portal, token } : null;
}

export function verifyPortalParam(param: string | undefined, configuredPortal?: string): boolean {
  const expected = configuredPortal ?? process.env.ADMIN_PATH?.trim();
  return Boolean(param && isValidPortalSlug(expected) && safeEqual(param, expected));
}

export function verifyAdminToken(candidate: string, configuredToken?: string): boolean {
  const expected = configuredToken ?? process.env.ADMIN_TOKEN?.trim();
  return Boolean(candidate && expected && expected.length >= 8 && safeEqual(candidate, expected));
}

export const deriveTokenVersion = (token: string): string =>
  createHmac('sha256', token).update('ver-v1').digest('hex');

export function readCookie(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return undefined;
}

export function buildSessionCookie(value: string, maxAge = SESSION_TTL_SEC, requestUrl = ''): string {
  const isLocalHttp = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(requestUrl);
  return `${ADMIN_COOKIE_NAME}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${isLocalHttp ? '' : '; Secure'}`;
}

export function checkCsrfOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  if (!origin || (fetchSite && fetchSite !== 'same-origin')) return false;
  let originHost: string;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    originHost = parsed.host.toLowerCase();
  } catch {
    return false;
  }
  const urlHost = new URL(request.url).host.toLowerCase();
  const host = request.headers.get('host')?.trim().toLowerCase();
  const fwdHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase();
  return originHost === urlHost || originHost === host || Boolean(fwdHost && originHost === fwdHost);
}

export function getClientIp(request: Request): string {
  const vercelIp = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
  const realIp = request.headers.get('x-real-ip')?.trim();
  return vercelIp || realIp || '0.0.0.0';
}

export function hashRateKey(scope: 'login' | 'submit', ip: string): string {
  const salt = process.env.ADMIN_TOKEN?.trim() || 'nuvio-salt';
  return sha256Hex(`${salt}:${scope}:${ip}`);
}

export const noStoreHeaders = (extra: Record<string, string> = {}): Headers =>
  new Headers({ 'Cache-Control': 'no-store, private', 'X-Robots-Tag': 'noindex, nofollow', ...extra });

export const jsonResponse = (body: unknown, status = 200, extra: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: noStoreHeaders({ 'Content-Type': 'application/json; charset=utf-8', ...extra }) });

export const notFoundResponse = (): Response =>
  new Response('Not Found', { status: 404, headers: noStoreHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }) });

export async function createDbSession(token: string): Promise<string> {
  const sql = await ensureSchema();
  const raw = randomBytes(32).toString('base64url');
  await Promise.all([
    sql`DELETE FROM admin_sessions WHERE expires_at <= now()`,
    sql`INSERT INTO admin_sessions (token_hash, token_ver, expires_at) VALUES (${sha256Hex(raw)}, ${deriveTokenVersion(token)}, now() + interval '1 hour')`,
  ]);
  return raw;
}

export async function verifyDbSession(request: Request, configuredToken?: string): Promise<boolean> {
  const token = configuredToken ?? process.env.ADMIN_TOKEN?.trim();
  const raw = readCookie(request.headers.get('cookie'), ADMIN_COOKIE_NAME);
  if (!token || token.length < 8 || !raw || !hasDatabase()) return false;
  const sql = await ensureSchema();
  const hash = sha256Hex(raw);
  const rows = await sql`SELECT token_ver, expires_at, last_seen_at FROM admin_sessions WHERE token_hash = ${hash}`;
  const row = rows[0];
  if (!row || !safeEqual(String(row.token_ver), deriveTokenVersion(token)) || new Date(String(row.expires_at)).getTime() <= Date.now()) return false;
  const lastSeenMs = new Date(String(row.last_seen_at)).getTime();
  if (!Number.isFinite(lastSeenMs) || Date.now() - lastSeenMs > 300_000) {
    await sql`UPDATE admin_sessions SET last_seen_at = now() WHERE token_hash = ${hash}`;
  }
  return true;
}

export async function deleteDbSession(request: Request): Promise<void> {
  const raw = readCookie(request.headers.get('cookie'), ADMIN_COOKIE_NAME);
  if (!raw || !hasDatabase()) return;
  const sql = await ensureSchema();
  await sql`DELETE FROM admin_sessions WHERE token_hash = ${sha256Hex(raw)}`;
}

export async function revokeAllDbSessions(): Promise<void> {
  if (!hasDatabase()) return;
  const sql = await ensureSchema();
  await sql`DELETE FROM admin_sessions`;
}

export async function countActiveDbSessions(): Promise<number> {
  if (!hasDatabase()) return 0;
  const sql = await ensureSchema();
  const rows = await sql`SELECT count(*)::int AS c FROM admin_sessions WHERE expires_at > now()`;
  return Number(rows[0]?.c ?? 0);
}

export async function authorizeAdminPortal(portalParam: string | undefined, request: Request) {
  const env = getAdminEnv();
  if (!env || !verifyPortalParam(portalParam, env.portal)) {
    return { ok: false, authenticated: false, portal: '', token: '' };
  }
  return { ok: true, authenticated: await verifyDbSession(request, env.token), portal: env.portal, token: env.token };
}
