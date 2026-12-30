import { lookup } from 'node:dns/promises';
import { isPrivateIp, validateManifestUrl } from './probe.ts';
import { isRepoHost, type RepoHost } from './url.ts';

export const STALE_DAYS = 90;
export const STALE_MS = STALE_DAYS * 86_400_000;
export const REPO_HEALTH_TIMEOUT_MS = 4000;
const FORGEJO_TIMEOUT_MS = 10_000;
const MAX_FEED_BYTES = 256 * 1024;
const MAX_JS_SAMPLE_BYTES = 64 * 1024;
const MAX_JS_SAMPLES = 4;
const MAX_GITHACK_FILES = 8;
const GITHACK_HOSTS: Record<string, string> = { 'codeberg.org': 'cb.githack.com', 'codefloe.com': 'cf.githack.com' };

export interface ParsedRepoSource {
  host: RepoHost;
  owner: string;
  repo: string;
}

export interface RepoHealthState {
  lastProviderCommitAt?: string;
  isStale: boolean;
  isObfuscated: boolean;
}

export function parseRepoSource(repoUrl?: string, manifestUrl?: string): ParsedRepoSource | null {
  const fromRepo = parseGitRepoUrl(repoUrl);
  if (fromRepo) return fromRepo;
  return parseRawManifestRepo(manifestUrl);
}

function cleanRepoName(name: string): string {
  return name.replace(/\.git$/i, '').trim();
}

function parseGitRepoUrl(raw?: string): ParsedRepoSource | null {
  if (!raw?.trim()) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (!isRepoHost(host)) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0]!;
  const repo = cleanRepoName(parts[1]!);
  if (!/^[a-zA-Z0-9._-]+$/.test(owner) || !/^[a-zA-Z0-9._-]+$/.test(repo)) return null;
  return { host, owner, repo };
}

function parseRawManifestRepo(raw?: string): ParsedRepoSource | null {
  if (!raw?.trim()) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  if (host === 'raw.githubusercontent.com' && parts.length >= 3) {
    const [owner, repo] = parts;
    if (owner && repo && /^[a-zA-Z0-9._-]+$/.test(owner) && /^[a-zA-Z0-9._-]+$/.test(repo)) {
      return { host: 'github.com', owner, repo: cleanRepoName(repo) };
    }
  }
  if (isRepoHost(host) && host !== 'github.com' && parts.length >= 3) {
    const [owner, repo] = parts;
    if (owner && repo && /^[a-zA-Z0-9._-]+$/.test(owner) && /^[a-zA-Z0-9._-]+$/.test(repo)) {
      return { host, owner, repo: cleanRepoName(repo) };
    }
  }
  return null;
}

export function buildAtomFeedCandidates(src: ParsedRepoSource): Array<{ url: string; filterJs: boolean }> {
  const slug = `${src.owner}/${src.repo}`;
  if (src.host === 'github.com') {
    return [
      { url: `https://github.com/${slug}/commits.atom?path=providers`, filterJs: false },
      { url: `https://github.com/${slug}/commits/main/providers.atom`, filterJs: false },
      { url: `https://github.com/${slug}/commits/master/providers.atom`, filterJs: false },
      { url: `https://github.com/${slug}/commits.atom`, filterJs: true },
    ];
  }
  if (src.host === 'codeberg.org' || src.host === 'codefloe.com') {
    return [
      { url: `https://${src.host}/${slug}/atom/branch/main/providers`, filterJs: false },
      { url: `https://${src.host}/${slug}/atom/branch/master/providers`, filterJs: false },
      { url: `https://${src.host}/${slug}/atom/branch/main`, filterJs: true },
      { url: `https://${src.host}/${slug}/atom/branch/master`, filterJs: true },
    ];
  }
  return [
    { url: `https://gitlab.com/${slug}/-/commits/main/providers?format=atom`, filterJs: false },
    { url: `https://gitlab.com/${slug}/-/commits/master/providers?format=atom`, filterJs: false },
    { url: `https://gitlab.com/${slug}/-/commits/main?format=atom`, filterJs: true },
    { url: `https://gitlab.com/${slug}/-/commits/master?format=atom`, filterJs: true },
  ];
}

export function parseAtomLatestDate(xml: string, filterJs = false): string | null {
  const entryMatches = xml.match(/<entry\b[^>]*>[\s\S]*?<\/entry>/gi);
  if (!entryMatches?.length) return null;
  const pickLatest = (blocks: string[]): string | null => {
    let bestMs = -1;
    for (const block of blocks) {
      const m = block.match(/<(?:updated|published)\b[^>]*>\s*([^<\s]+)\s*<\/(?:updated|published)>/i);
      if (!m?.[1]) continue;
      const ms = Date.parse(m[1]);
      if (Number.isFinite(ms) && ms > bestMs) bestMs = ms;
    }
    return bestMs >= 0 ? new Date(bestMs).toISOString() : null;
  };
  if (filterJs) {
    const jsEntries = entryMatches.filter((b) => /\bproviders?\/|\.js\b/i.test(b));
    if (jsEntries.length > 0) return pickLatest(jsEntries);
  }
  return pickLatest(entryMatches);
}

export function buildGithackFeedUrls(src: ParsedRepoSource, manifestUrl?: string, providerJsUrls?: string[]): string[] {
  const host = GITHACK_HOSTS[src.host];
  if (!host) return [];
  let branches = ['main', 'master'];
  let dir = '';
  let base: URL | null = null;
  try {
    base = new URL('.', manifestUrl);
    const raw = base.hostname === src.host ? base.pathname.match(/\/raw\/branch\/([^/]+)\/(.*)$/) : null;
    if (raw) {
      branches = [raw[1]!];
      dir = raw[2]!;
    }
  } catch {
    base = null;
  }
  const files: string[] = [];
  for (const entry of providerJsUrls ?? []) {
    if (!base || files.length >= MAX_GITHACK_FILES) break;
    try {
      const u = new URL(entry.trim(), base);
      if (u.origin === base.origin && u.pathname.startsWith(base.pathname) && /\.js$/i.test(u.pathname)) {
        files.push(dir + u.pathname.slice(base.pathname.length));
      }
    } catch {
      continue;
    }
  }
  files.push(`${dir}manifest.json`);
  return branches.flatMap((b) => files.map((f) => `https://${host}/${src.owner}/${src.repo}/atom/branch/${b}/${f}`));
}

async function fetchGithackLatestDate(urls: string[], nowMs: number): Promise<string | null> {
  let latest: string | null = null;
  let sawProvider = false;
  for (const url of urls) {
    if (latest && url.includes('/atom/branch/master/') && urls[0]!.includes('/atom/branch/main/')) break;
    const xml = await fetchBoundedText(url, MAX_FEED_BYTES, 'application/atom+xml,application/xml,text/xml', false, FORGEJO_TIMEOUT_MS);
    const date = xml ? parseAtomLatestDate(xml) : null;
    if (!date) continue;
    if (url.endsWith('.js')) sawProvider = true;
    if (!latest || date > latest) latest = date;
    if (!isOlderThanStaleThreshold(latest, nowMs)) return latest;
  }
  return sawProvider ? latest : null;
}

async function fetchForgejoLatestDate(src: ParsedRepoSource): Promise<string | null> {
  const base = `https://${src.host}/api/v1/repos/${src.owner}/${src.repo}/commits?limit=1&stat=false&verification=false&files=false`;
  for (const url of [`${base}&path=providers`, base]) {
    const body = await fetchBoundedText(url, MAX_FEED_BYTES, 'application/json', true, FORGEJO_TIMEOUT_MS);
    if (!body) continue;
    try {
      const ms = Date.parse(JSON.parse(body)?.[0]?.commit?.committer?.date);
      if (Number.isFinite(ms)) return new Date(ms).toISOString();
    } catch {
      continue;
    }
  }
  return null;
}

export function isOlderThanStaleThreshold(isoDate: string | null | undefined, nowMs = Date.now()): boolean {
  if (!isoDate) return false;
  const ms = Date.parse(isoDate);
  if (!Number.isFinite(ms)) return false;
  return nowMs - ms > STALE_MS;
}

export function detectObfuscation(source: string): boolean {
  if (!source || source.length < 80) return false;
  if (/eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*[dr]\s*\)/.test(source)) return true;
  const hexIds = new Set(source.match(/\b_0x[a-f0-9]{4,}\b/gi) ?? []);
  if (hexIds.size >= 8) return true;
  if (hexIds.size >= 4 && /while\s*\(\s*!?\s*!\s*\[\s*\]\s*\)|push\s*\([^)]*shift\s*\(\s*\)\s*\)/.test(source)) return true;
  const hexEscapes = source.match(/\\x[0-9a-f]{2}/gi)?.length ?? 0;
  if (hexEscapes >= 25) return true;
  const unicodeEscapes = source.match(/\\u00[0-9a-f]{2}/gi)?.length ?? 0;
  if (unicodeEscapes >= 25) return true;
  if (/\b(?:eval|Function)\s*\([\s\S]{0,80}\batob\s*\(/.test(source)) return true;
  if (/\batob\s*\(\s*['"][A-Za-z0-9+/=]{24,}['"]\s*\)[\s\S]{0,60}\b(?:eval|Function)\s*\(/.test(source)) return true;
  if (/String\.fromCharCode\s*\(\s*(?:\d+\s*,\s*){12,}\d+\s*\)/.test(source)) return true;
  return false;
}

export function extractJsFileUrls(rawUrls: string[] | undefined, manifestUrl?: string): string[] {
  if (!rawUrls?.length) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawUrls) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    let resolved: string;
    try {
      resolved = /^https?:\/\//i.test(trimmed)
        ? trimmed
        : manifestUrl
          ? new URL(trimmed, manifestUrl).toString()
          : '';
    } catch {
      continue;
    }
    if (!resolved) continue;
    let u: URL;
    try {
      u = validateManifestUrl(resolved);
    } catch {
      continue;
    }
    if (!/\.js$/i.test(u.pathname)) continue;
    const key = u.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= MAX_JS_SAMPLES) break;
  }
  return out;
}

async function fetchBoundedText(rawUrl: string, maxBytes: number, accept: string, gitOnly: boolean, timeoutMs = REPO_HEALTH_TIMEOUT_MS): Promise<string | null> {
  let url: URL;
  try {
    url = validateManifestUrl(rawUrl);
    if (gitOnly && !isRepoHost(url.hostname.toLowerCase())) return null;
    const records = await lookup(url.hostname, { all: true });
    if (!records.length || records.some((r) => isPrivateIp(r.address))) return null;
  } catch {
    return null;
  }
  let res: Response;
  try {
    res = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: accept, 'User-Agent': 'nuvio-directory-sync/1.0' },
    });
  } catch {
    return null;
  }
  if (!res.ok || !res.body) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  try {
    for (let total = 0; ;) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = maxBytes - total;
      if (value.byteLength >= remaining) {
        chunks.push(value.subarray(0, remaining));
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
    return Buffer.concat(chunks).toString('utf8');
  } catch {
    return null;
  }
}

export async function checkRepoHealth(opts: {
  kind: 'plugin' | 'addon';
  repoUrl?: string;
  manifestUrl?: string;
  providerJsUrls?: string[];
  prev?: { lastProviderCommitAt?: string; isStale?: boolean; isObfuscated?: boolean };
  nowMs?: number;
}): Promise<RepoHealthState> {
  const nowMs = opts.nowMs ?? Date.now();
  let lastProviderCommitAt = opts.prev?.lastProviderCommitAt;
  let isStale = Boolean(opts.prev?.isStale);
  let isObfuscated = Boolean(opts.prev?.isObfuscated);

  const src = parseRepoSource(opts.repoUrl, opts.manifestUrl);
  if (src) {
    const forgejo = src.host === 'codeberg.org' || src.host === 'codefloe.com';
    let latest = forgejo ? await fetchForgejoLatestDate(src) : null;
    if (!latest) {
      for (const candidate of buildAtomFeedCandidates(src)) {
        const xml = await fetchBoundedText(candidate.url, MAX_FEED_BYTES, 'application/atom+xml,application/xml,text/xml', true, forgejo ? FORGEJO_TIMEOUT_MS : REPO_HEALTH_TIMEOUT_MS);
        if (!xml) continue;
        latest = parseAtomLatestDate(xml, candidate.filterJs);
        if (latest) break;
      }
    }
    if (!latest && forgejo) {
      latest = await fetchGithackLatestDate(buildGithackFeedUrls(src, opts.manifestUrl, opts.providerJsUrls), nowMs);
    }
    if (latest) {
      lastProviderCommitAt = latest;
      isStale = isOlderThanStaleThreshold(latest, nowMs);
    } else {
      console.warn(`[repo-health] no commit date for ${src.host}/${src.owner}/${src.repo}`);
    }
  }

  const sampleUrls = opts.kind === 'plugin' || Boolean(src)
    ? extractJsFileUrls(opts.providerJsUrls, opts.manifestUrl)
    : [];
  if (sampleUrls.length > 0) {
    let fetchedAny = false;
    let flagged = false;
    for (const jsUrl of sampleUrls) {
      const code = await fetchBoundedText(jsUrl, MAX_JS_SAMPLE_BYTES, 'application/javascript,text/javascript,text/plain,*/*', false);
      if (code === null) continue;
      fetchedAny = true;
      if (detectObfuscation(code)) {
        flagged = true;
        break;
      }
    }
    if (fetchedAny) isObfuscated = flagged;
  }

  return {
    ...(lastProviderCommitAt ? { lastProviderCommitAt } : {}),
    isStale,
    isObfuscated,
  };
}
