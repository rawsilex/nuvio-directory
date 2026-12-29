import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_COOKIE_NAME,
  authorizeAdminPortal,
  buildSessionCookie,
  checkCsrfOrigin,
  deriveTokenVersion,
  getAdminEnv,
  getClientIp,
  isValidPortalSlug,
  readCookie,
  SESSION_TTL_SEC,
  verifyAdminToken,
  verifyDbSession,
  verifyPortalParam,
} from '../src/lib/admin-auth.ts';
import { AnnouncementSchema, SiteSettingsSchema } from '../src/lib/announcements.ts';
import { AnalyticsPayloadSchema, countryName, extractCountry, isBotUserAgent } from '../src/lib/analytics.ts';
import { filterLiveEntries, stripAdminFields, type AdminEntry } from '../src/lib/catalog.ts';
import {
  cleanText,
  notifyNewSubmission,
  notifySubmissionDecision,
  parseDiscordWebhookUrl,
  safeLink,
  sendTestWebhook,
} from '../src/lib/discord.ts';
import { isPrivateIp } from '../src/lib/probe.ts';
import { getIndexablePaths } from '../src/lib/seo.ts';
import { findSubmissionDuplicates, formatRequestId, isHoneypotTripped, normalizeEndpoint, normalizeMatchUrl, SubmissionInputSchema } from '../src/lib/submissions.ts';
import { isSafePublicHttpsUrl } from '../src/lib/url.ts';

const ISO = '2026-12-28T00:00:00.000Z';

describe('Portal stealth, timing-safe auth & token rotation', () => {
  it('validates portal slugs and rejects reserved paths', () => {
    expect(isValidPortalSlug('ops-k9m4x2')).toBe(true);
    expect(isValidPortalSlug('short')).toBe(false);
    expect(isValidPortalSlug('admin')).toBe(false);
    expect(isValidPortalSlug('login')).toBe(false);
    expect(isValidPortalSlug('plugins')).toBe(false);
    expect(isValidPortalSlug('languages')).toBe(false);
    expect(isValidPortalSlug('bad/slug')).toBe(false);
    expect(verifyPortalParam('ops-k9m4x2', 'ops-k9m4x2')).toBe(true);
    expect(verifyPortalParam('ops-k9m4x3', 'ops-k9m4x2')).toBe(false);
    expect(verifyAdminToken('super-secret-token', 'super-secret-token')).toBe(true);
    expect(verifyAdminToken('wrong-token', 'super-secret-token')).toBe(false);
    expect(verifyAdminToken('', 'super-secret-token')).toBe(false);
    expect(verifyAdminToken('short', 'short')).toBe(false);
  });

  it('derives distinct session versions on ADMIN_TOKEN rotation and sets strict cookies', () => {
    const v1 = deriveTokenVersion('token-alpha-12345678');
    const v2 = deriveTokenVersion('token-bravo-12345678');
    expect(v1).not.toBe(v2);
    expect(v1).toHaveLength(64);

    expect(SESSION_TTL_SEC).toBe(3600);
    const prod = buildSessionCookie('opaque-token', SESSION_TTL_SEC, 'https://nuvio-plugin-library.vercel.app/ops-k9m4x2/api/login');
    expect(prod).toContain('HttpOnly');
    expect(prod).toContain('Secure');
    expect(prod).toContain('SameSite=Lax');
    expect(prod).toContain('Max-Age=3600');

    const local = buildSessionCookie('opaque-token', SESSION_TTL_SEC, 'http://localhost:4321/ops-k9m4x2/api/login');
    expect(local).toContain('HttpOnly');
    expect(local).not.toContain('Secure');
    expect(readCookie(`foo=1; ${ADMIN_COOKIE_NAME}=abc123`, ADMIN_COOKIE_NAME)).toBe('abc123');
  });

  it('ignores spoofable x-forwarded-for and enforces CSRF Origin + Sec-Fetch-Site', async () => {
    const reqSpoof = new Request('https://nuvio.example/ops-123456/api/login', {
      headers: { 'x-forwarded-for': '203.0.113.99', 'x-vercel-forwarded-for': '198.51.100.42' },
    });
    expect(getClientIp(reqSpoof)).toBe('198.51.100.42');
    const reqFallback = new Request('https://nuvio.example/ops-123456/api/login', {
      headers: { 'x-forwarded-for': '203.0.113.99', 'x-real-ip': '192.0.2.7' },
    });
    expect(getClientIp(reqFallback)).toBe('192.0.2.7');

    const sameOrigin = new Request('https://nuvio.example/ops-123456/api/entry/', {
      method: 'POST', headers: { Origin: 'https://nuvio.example', Host: 'nuvio.example', 'Sec-Fetch-Site': 'same-origin' },
    });
    const crossSite = new Request('https://nuvio.example/ops-123456/api/entry/', {
      method: 'POST', headers: { Origin: 'https://nuvio.example', Host: 'nuvio.example', 'Sec-Fetch-Site': 'cross-site' },
    });
    const sameSite = new Request('https://nuvio.example/ops-123456/api/entry/', {
      method: 'POST', headers: { Origin: 'https://nuvio.example', Host: 'nuvio.example', 'Sec-Fetch-Site': 'same-site' },
    });
    const missingOrigin = new Request('https://nuvio.example/ops-123456/api/entry/', {
      method: 'POST', headers: { Host: 'nuvio.example' },
    });
    const evilOrigin = new Request('https://nuvio.example/ops-123456/api/entry/', {
      method: 'POST', headers: { Origin: 'https://evil.example', Host: 'nuvio.example' },
    });
    const proxyOrigin = new Request('http://internal.local/ops-123456/api/login', {
      method: 'POST', headers: { Origin: 'https://nuvio.example', 'X-Forwarded-Host': 'nuvio.example', 'Sec-Fetch-Site': 'same-origin' },
    });
    expect(checkCsrfOrigin(sameOrigin)).toBe(true);
    expect(checkCsrfOrigin(proxyOrigin)).toBe(true);
    expect(checkCsrfOrigin(crossSite)).toBe(false);
    expect(checkCsrfOrigin(sameSite)).toBe(false);
    expect(checkCsrfOrigin(missingOrigin)).toBe(false);
    expect(checkCsrfOrigin(evilOrigin)).toBe(false);

    const prevPath = process.env.ADMIN_PATH;
    const prevToken = process.env.ADMIN_TOKEN;
    process.env.ADMIN_PATH = 'ops-k9m4x2';
    process.env.ADMIN_TOKEN = 'short';
    try {
      expect(getAdminEnv()).toBeNull();
      expect(await verifyDbSession(sameOrigin, 'short')).toBe(false);
      delete process.env.ADMIN_PATH;
      delete process.env.ADMIN_TOKEN;
      expect((await authorizeAdminPortal('anything-123', sameOrigin)).ok).toBe(false);
    } finally {
      if (prevPath !== undefined) process.env.ADMIN_PATH = prevPath;
      else delete process.env.ADMIN_PATH;
      if (prevToken !== undefined) process.env.ADMIN_TOKEN = prevToken;
      else delete process.env.ADMIN_TOKEN;
    }
  });
});

describe('Announcements & site settings URL XSS rejection', () => {
  it('rejects javascript:, data:, http:, and IP literals in banners and settings', () => {
    expect(AnnouncementSchema.safeParse({ message: 'Valid notice', tone: 'info', linkUrl: 'https://nuvio.tv' }).success).toBe(true);
    expect(AnnouncementSchema.safeParse({ message: 'XSS', tone: 'warning', linkUrl: 'javascript:alert(1)' }).success).toBe(false);
    expect(AnnouncementSchema.safeParse({ message: 'Data', tone: 'info', linkUrl: 'data:text/html,hi' }).success).toBe(false);
    expect(isSafePublicHttpsUrl('https://nuvio.tv')).toBe(true);
    expect(isSafePublicHttpsUrl('https://user:pass@nuvio.tv')).toBe(false);
    expect(isSafePublicHttpsUrl('https://localhost./')).toBe(false);
    expect(isSafePublicHttpsUrl('https://127.0.0.1/')).toBe(false);
    expect(isPrivateIp('64:ff9b::127.0.0.1')).toBe(true);
    expect(isPrivateIp('2001:db8::1')).toBe(true);
    expect(isPrivateIp('::127.0.0.1')).toBe(true);
    expect(isPrivateIp('::ffff:7f00:1')).toBe(true);
    expect(isPrivateIp('::ffff:a9fe:a9fe')).toBe(true);
    expect(isPrivateIp('0:0:0:0:0:ffff:127.0.0.1')).toBe(true);
    expect(isPrivateIp('::ffff:0101:0101')).toBe(false);
    expect(SiteSettingsSchema.safeParse({
      submissions_open: true,
      discord_url: 'http://discord.gg/test',
      play_store_url: 'https://play.google.com/store',
      github_releases_url: 'https://github.com/a/b',
      github_tv_releases_url: 'https://github.com/a/c',
      website_url: 'https://nuvio.tv',
    }).success).toBe(false);
  });
});

describe('Visibility lifecycle, submissions SSRF & analytics guards', () => {
  it('excludes paused/held entries from public catalog & sitemap and strips adminNote', () => {
    const base = {
      kind: 'plugin' as const, author: 'Dev', manifestUrl: 'https://example.com/manifest.json',
      languages: ['en'], order: 1, status: 'verified' as const, lastVerifiedAt: ISO,
      scrapers: [{ name: 'One' }], contentTypes: ['Movies'], accessModel: ['Direct HTTPS'],
    };
    const items: AdminEntry[] = [
      { ...base, slug: 'live-one', name: 'Live One', visibility: 'live', adminNote: 'secret-note' },
      { ...base, slug: 'paused-one', name: 'Paused One', visibility: 'paused', adminNote: 'maint' },
      { ...base, slug: 'held-one', name: 'Held One', visibility: 'held', adminNote: 'dispute' },
    ];
    const pub = filterLiveEntries(items);
    expect(pub.map((e) => e.slug)).toEqual(['live-one']);
    expect(JSON.stringify(stripAdminFields(items[0]!))).not.toContain('secret-note');
    const locs = getIndexablePaths(pub, [], 'https://nuvio-plugin-library.vercel.app', ISO).map((u) => u.loc);
    expect(locs).toContain('https://nuvio-plugin-library.vercel.app/plugins/live-one/');
    expect(locs).not.toContain('https://nuvio-plugin-library.vercel.app/plugins/paused-one/');
    expect(locs).not.toContain('https://nuvio-plugin-library.vercel.app/plugins/held-one/');
  });

  it('validates submissions and analytics payloads safely', () => {
    const valid = {
      mode: 'new' as const, kind: 'plugin' as const, name: 'TestPack', author: 'Tester',
      contactHandle: '@tester', description: 'Clean test description.', languages: ['en'],
      requiresConfig: false, manifestUrl: 'https://example.com/manifest.json', rules: true as const,
    };
    expect(SubmissionInputSchema.safeParse(valid).success).toBe(true);
    expect(SubmissionInputSchema.safeParse({ ...valid, manifestUrl: 'http://example.com/m.json' }).success).toBe(false);
    expect(SubmissionInputSchema.safeParse({ ...valid, manifestUrl: 'https://127.0.0.1/m.json' }).success).toBe(false);
    expect(isHoneypotTripped('spam')).toBe(true);
    expect(formatRequestId(7)).toBe('NUV-0007');
    expect(normalizeEndpoint('HTTPS://Example.COM/manifest.json/')).toBe('https://example.com/manifest.json');
    expect(normalizeMatchUrl('https://www.Example.COM/Path/')).toBe('https://example.com/path');
    expect(normalizeMatchUrl('https://github.com/', { ignoreRoot: true })).toBe('');
    expect(SubmissionInputSchema.safeParse({ ...valid, languages: ['malayalam', 'hindi', 'Hindi'] }).success).toBe(true);
    expect(SubmissionInputSchema.safeParse({ ...valid, languages: ['<script>'] }).success).toBe(false);
    expect(SubmissionInputSchema.safeParse({ ...valid, languages: ['foo@bar'] }).success).toBe(false);

    const existingEntries = [{
      slug: 'sample-one', name: 'Sample One', status: 'verified', visibility: 'live',
      manifestUrl: 'https://www.example.com/Manifest.json/', repoUrl: 'https://github.com/example/sample-one',
    }];
    expect(findSubmissionDuplicates(
      { mode: 'new', targetSlug: null, payload: { manifestUrl: 'https://example.com/manifest.json' } },
      existingEntries,
    )).toEqual([{ slug: 'sample-one', name: 'Sample One', status: 'verified', visibility: 'live' }]);
    expect(findSubmissionDuplicates(
      { mode: 'new', targetSlug: null, payload: { repoUrl: 'https://github.com/example/sample-one/' } },
      existingEntries,
    )).toHaveLength(1);
    expect(findSubmissionDuplicates(
      { mode: 'update', targetSlug: 'sample-one', payload: { manifestUrl: 'https://example.com/manifest.json' } },
      existingEntries,
    )).toEqual([]);
    expect(AnalyticsPayloadSchema.safeParse({ event: 'copy', slug: '../etc' }).success).toBe(false);
    expect(extractCountry(new Headers({ 'x-vercel-ip-country': 'us' }))).toBe('US');
    expect(countryName('US')).toBe('United States');
    expect(isBotUserAgent('Chrome-Lighthouse')).toBe(true);
  });
});

describe('Discord webhook validation, forum auto-threading & embed safety', () => {
  const VALID_HOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789';
  const prevHook = process.env.DISCORD_WEBHOOK_URL;
  const prevAdminPath = process.env.ADMIN_PATH;

  afterEach(() => {
    vi.restoreAllMocks();
    if (prevHook !== undefined) process.env.DISCORD_WEBHOOK_URL = prevHook;
    else delete process.env.DISCORD_WEBHOOK_URL;
    if (prevAdminPath !== undefined) process.env.ADMIN_PATH = prevAdminPath;
    else delete process.env.ADMIN_PATH;
  });

  it('validates allowed Discord hosts, paths, credentials, and thread_id params', () => {
    expect(parseDiscordWebhookUrl(VALID_HOOK)).toEqual({ baseUrl: VALID_HOOK, defaultThreadId: null });
    expect(parseDiscordWebhookUrl(VALID_HOOK.replace('discord.com', 'ptb.discord.com'))).not.toBeNull();
    expect(parseDiscordWebhookUrl(VALID_HOOK.replace('discord.com', 'canary.discord.com'))).not.toBeNull();
    expect(parseDiscordWebhookUrl(VALID_HOOK.replace('discord.com', 'discordapp.com'))).not.toBeNull();
    expect(parseDiscordWebhookUrl(`${VALID_HOOK}/?thread_id=123456789012345678`)).toEqual({
      baseUrl: VALID_HOOK,
      defaultThreadId: '123456789012345678',
    });
    expect(parseDiscordWebhookUrl(VALID_HOOK.replace('https:', 'http:'))).toBeNull();
    expect(parseDiscordWebhookUrl(VALID_HOOK.replace('discord.com', 'discord.com.evil.com'))).toBeNull();
    expect(parseDiscordWebhookUrl('https://discord.com/api/other/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789')).toBeNull();
    expect(parseDiscordWebhookUrl('https://discord.com/api/webhooks/12345/abcdefghijklmnopqrstuvwxyz0123456789')).toBeNull();
    expect(parseDiscordWebhookUrl(VALID_HOOK.replace('https://', 'https://user:pass@'))).toBeNull();
    expect(parseDiscordWebhookUrl(`${VALID_HOOK}?wait=true`)).toBeNull();
    expect(parseDiscordWebhookUrl(`${VALID_HOOK}?thread_id=abc`)).toBeNull();
    expect(safeLink('Open', 'https://example.com/a')).toBe('[Open](https://example.com/a)');
    expect(safeLink('Open', 'http://example.com/a')).toBe('None');
    expect(safeLink('Open', 'https://example.com/a)evil')).toBe('None');
    expect(cleanText('hi\x00there @everyone [x](y)', 100)).toContain('@\u200beveryone');
    expect(cleanText('[x](y)', 100)).toBe('\\[x\\](y)');
  });

  it('auto-detects forum channels, persists threadId, and replies to the same thread', async () => {
    process.env.DISCORD_WEBHOOK_URL = VALID_HOOK;
    process.env.ADMIN_PATH = 'secret-portal-99';
    const calls: Array<{ url: string; body: Record<string, any> }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? '{}'));
      calls.push({ url, body });
      if (calls.length === 1) return new Response(JSON.stringify({ code: 220001, message: 'Webhooks posted to forum channels must have a thread_name or thread_id' }), { status: 400 });
      if (calls.length === 2) return new Response(JSON.stringify({ channel_id: '123456789012345678' }), { status: 200 });
      return new Response(null, { status: 204 });
    });

    const created = await notifyNewSubmission({
      mode: 'update',
      targetSlug: 'sample-pack',
      kind: 'addon',
      name: 'Sample Pack',
      author: 'Dev User',
      contactHandle: '@devuser',
      description: 'Example update description @everyone',
      languages: ['en', 'Malayalam', 'Portuguese (PT)'],
      requiresConfig: true,
      configureUrl: 'https://config.example.com/setup',
      openSource: true,
      repoUrl: 'https://github.com/example/sample-pack',
      license: 'MIT',
    });
    expect(created.threadId).toBe('123456789012345678');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe(`${VALID_HOOK}?wait=true`);
    expect(calls[1]!.body.thread_name).toContain('[Update] Sample Pack');
    expect(calls[1]!.body.allowed_mentions).toEqual({ parse: [] });
    const newJson = JSON.stringify(calls[1]!.body);
    expect(newJson).toContain('config.example.com/setup');
    expect(newJson).toContain('sample-pack');
    expect(newJson).toContain('Malayalam');
    expect(newJson).toContain('Portuguese (PT)');
    expect(newJson).not.toContain('undefined');
    expect(newJson).not.toContain('secret-portal-99');

    const replied = await notifySubmissionDecision({
      outcome: 'approved_live',
      kind: 'addon',
      name: 'Sample Pack',
      slug: 'sample-pack',
      openSource: true,
      repoUrl: 'https://github.com/example/sample-pack',
      license: 'MIT',
      reviewNote: 'Looks good',
      threadId: created.threadId,
    });
    expect(replied).toBe(true);
    expect(calls[2]!.url).toBe(`${VALID_HOOK}?thread_id=123456789012345678`);
    expect(JSON.stringify(calls[2]!.body)).toContain('https://nuvio-plugin-library.vercel.app/addons/sample-pack/');
    expect(JSON.stringify(calls[2]!.body)).not.toContain('secret-portal-99');
  });

  it('omits live URL on hold and isolates fetch failures cleanly', async () => {
    process.env.DISCORD_WEBHOOK_URL = VALID_HOOK;
    const bodies: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      bodies.push(String(init?.body ?? ''));
      return new Response(null, { status: 204 });
    });
    await notifySubmissionDecision({
      outcome: 'approved_held',
      kind: 'plugin',
      name: 'Held Pack',
      slug: 'held-pack',
      reviewNote: 'Pending follow-up',
    });
    expect(bodies[0]).not.toContain('https://nuvio-plugin-library.vercel.app/plugins/held-pack/');
    expect(bodies[0]).toContain('Saved hidden until released');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 500 }));
    await expect(notifyNewSubmission({
      mode: 'new',
      kind: 'plugin',
      name: 'Err Pack',
      author: 'Dev',
      contactHandle: '@dev',
      description: 'Test error isolation',
      languages: ['en'],
      manifestUrl: 'https://example.com/manifest.json',
    })).resolves.toEqual({ threadId: null });

    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('network down'));
    const failedTest = await sendTestWebhook();
    expect(failedTest.ok).toBe(false);
    expect(failedTest.error).toBe('Failed to reach Discord webhook.');
  });
});

describe('developer accounts', () => {
  it('hashes passwords with a salt and rejects wrong ones', async () => {
    const { hashPassword, verifyPassword } = await import('../src/lib/developers.ts');
    const a = await hashPassword('correct-horse-battery');
    expect(a).not.toBe(await hashPassword('correct-horse-battery'));
    expect(await verifyPassword('correct-horse-battery', a)).toBe(true);
    expect(await verifyPassword('wrong-password', a)).toBe(false);
  });

  it('refuses edits to entries the developer does not own', async () => {
    const { saveDeveloperEdit } = await import('../src/lib/developer-edits.ts');
    const dev = { id: 1, username: 'a', slugs: ['mine'], disabled: false };
    await expect(saveDeveloperEdit(dev, { slug: 'other', description: 'x', languages: ['en'] })).rejects.toThrow('cannot edit');
  });
});
