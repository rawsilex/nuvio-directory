import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { readCookie } from './admin-auth.ts';
import { ensureSchema, hasDatabase } from './db.ts';

export const DEV_COOKIE_NAME = 'nuvio_dev';
export const DEV_SESSION_TTL_SEC = 43200;

export const UsernameSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9_.-]{3,32}$/, 'Username: 3-32 letters, numbers, dot, dash or underscore.');
export const PasswordSchema = z.string().min(10, 'Password needs at least 10 characters.').max(128);
export const SlugListSchema = z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9-]+$/, 'Invalid entry slug.')).max(50);

export const DEV_CONTACT_PREFIX = 'dev:';
export const isDeveloperContact = (handle: string): boolean => handle.trim().toLowerCase().startsWith(DEV_CONTACT_PREFIX);

export class DeveloperError extends Error {}

export interface Developer { id: number; username: string; slugs: string[]; disabled: boolean; }

const sha256Hex = (v: string): string => createHash('sha256').update(v).digest('hex');
const derive = (password: string, salt: string): Promise<Buffer> =>
  new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 32, (err, key) => (err ? reject(err) : resolve(key))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await derive(password, salt)).toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hex] = stored.split(':');
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = await derive(password, salt);
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

export const generatePassword = (): string => randomBytes(12).toString('base64url');

const toDeveloper = (r: Record<string, any>): Developer => ({
  id: Number(r.id),
  username: String(r.username),
  slugs: Array.isArray(r.slugs) ? r.slugs.map(String) : [],
  disabled: Boolean(r.disabled),
});

export async function listDevelopers(): Promise<Developer[]> {
  const sql = await ensureSchema();
  return (await sql`SELECT * FROM developers ORDER BY username ASC`).map(toDeveloper);
}

async function assertSlugsExist(slugs: string[]): Promise<void> {
  const sql = await ensureSchema();
  const known = new Set((await sql`SELECT slug FROM entries`).map((r) => String(r.slug)));
  const missing = slugs.filter((s) => !known.has(s));
  if (missing.length) throw new Error(`Unknown entry slug: ${missing.join(', ')}`);
}

export async function createDeveloper(username: string, slugs: string[]): Promise<{ developer: Developer; password: string }> {
  await assertSlugsExist(slugs);
  const sql = await ensureSchema();
  const password = generatePassword();
  const rows = await sql`
    INSERT INTO developers (username, password_hash, slugs)
    VALUES (${username}, ${await hashPassword(password)}, ${JSON.stringify([...new Set(slugs)])}::jsonb)
    ON CONFLICT (username) DO NOTHING RETURNING *
  `;
  if (!rows[0]) throw new Error('That username already exists.');
  return { developer: toDeveloper(rows[0]), password };
}

export async function setDeveloperSlugs(id: number, slugs: string[]): Promise<boolean> {
  await assertSlugsExist(slugs);
  const sql = await ensureSchema();
  return (await sql`UPDATE developers SET slugs = ${JSON.stringify([...new Set(slugs)])}::jsonb WHERE id = ${id} RETURNING id`).length > 0;
}

export async function revokeDeveloperSessions(id: number): Promise<void> {
  const sql = await ensureSchema();
  await sql`DELETE FROM developer_sessions WHERE developer_id = ${id}`;
}

export async function setDeveloperPassword(id: number, password: string): Promise<boolean> {
  const sql = await ensureSchema();
  const rows = await sql`UPDATE developers SET password_hash = ${await hashPassword(password)} WHERE id = ${id} RETURNING id`;
  await revokeDeveloperSessions(id);
  return rows.length > 0;
}

export async function setDeveloperDisabled(id: number, disabled: boolean): Promise<boolean> {
  const sql = await ensureSchema();
  const rows = await sql`UPDATE developers SET disabled = ${disabled} WHERE id = ${id} RETURNING id`;
  if (disabled) await revokeDeveloperSessions(id);
  return rows.length > 0;
}

export async function deleteDeveloper(id: number): Promise<boolean> {
  const sql = await ensureSchema();
  await revokeDeveloperSessions(id);
  const rows = await sql`DELETE FROM developers WHERE id = ${id} RETURNING username`;
  if (!rows[0]) return false;
  await sql`DELETE FROM submissions WHERE status = 'pending' AND contact_handle = ${DEV_CONTACT_PREFIX + String(rows[0].username)}`;
  return true;
}

export async function unassignSlug(slug: string): Promise<void> {
  const sql = await ensureSchema();
  await sql`UPDATE developers SET slugs = slugs - ${slug}::text`;
}

async function createSession(id: number): Promise<string> {
  const sql = await ensureSchema();
  const raw = randomBytes(32).toString('base64url');
  await sql`DELETE FROM developer_sessions WHERE expires_at <= now()`;
  await sql`INSERT INTO developer_sessions (token_hash, developer_id, expires_at) VALUES (${sha256Hex(raw)}, ${id}, now() + interval '12 hours')`;
  return raw;
}

export async function loginDeveloper(username: string, password: string): Promise<string | null> {
  const sql = await ensureSchema();
  const rows = await sql`SELECT * FROM developers WHERE username = ${username} LIMIT 1`;
  const row = rows[0];
  const ok = await verifyPassword(password, row ? String(row.password_hash) : `00:${'0'.repeat(64)}`);
  return row && ok && !row.disabled ? createSession(Number(row.id)) : null;
}

export async function getSessionDeveloper(request: Request): Promise<Developer | null> {
  const raw = readCookie(request.headers.get('cookie'), DEV_COOKIE_NAME);
  if (!raw || !hasDatabase()) return null;
  const sql = await ensureSchema();
  const rows = await sql`
    SELECT d.* FROM developer_sessions s JOIN developers d ON d.id = s.developer_id
    WHERE s.token_hash = ${sha256Hex(raw)} AND s.expires_at > now() AND d.disabled = false
  `;
  return rows[0] ? toDeveloper(rows[0]) : null;
}

export async function changeOwnPassword(developer: Developer, current: string, next: string): Promise<string | null> {
  const sql = await ensureSchema();
  const rows = await sql`SELECT password_hash FROM developers WHERE id = ${developer.id}`;
  if (!rows[0] || !(await verifyPassword(current, String(rows[0].password_hash)))) return null;
  await setDeveloperPassword(developer.id, next);
  return createSession(developer.id);
}

export async function logoutDeveloper(request: Request): Promise<void> {
  const raw = readCookie(request.headers.get('cookie'), DEV_COOKIE_NAME);
  if (!raw || !hasDatabase()) return;
  const sql = await ensureSchema();
  await sql`DELETE FROM developer_sessions WHERE token_hash = ${sha256Hex(raw)}`;
}

export function buildDevCookie(value: string, maxAge = DEV_SESSION_TTL_SEC, requestUrl = ''): string {
  const isLocalHttp = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(requestUrl);
  return `${DEV_COOKIE_NAME}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${isLocalHttp ? '' : '; Secure'}`;
}
