import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { getTaxonomy, resolveLanguages, type CatalogEntry } from './catalog.ts';
import { parseAddonManifest, parsePluginManifest, type ParsedAddonManifest, type ParsedPluginManifest } from './manifest.ts';
import { validatePublicHttpsUrl } from './url.ts';

export const PROBE_TIMEOUT_MS = 5000;
const PROBE_MAX_BYTES = 512 * 1024;
const ERROR_COPY_RE = /\b(fetch failed|during the last sync|returned http \d{3}|econnrefused|enotfound|etimedout)\b/i;
const OPTIONAL_KEYS = ['configureUrl', 'configNote', 'openSource', 'repoUrl', 'license', 'iconUrl'] as const;

export interface RawSyncEntry {
  kind: 'plugin' | 'addon';
  slug: string;
  name: string;
  author: string;
  languages: string[];
  manifestUrl?: string;
  requiresConfig?: boolean;
  configureUrl?: string;
  configNote?: string;
  openSource?: boolean;
  license?: string;
  order?: number;
  description?: string;
  repoUrl?: string;
  websiteUrl?: string;
  iconUrl?: string;
}

export interface ProbeResult {
  ok: boolean;
  parsed: ParsedPluginManifest | ParsedAddonManifest | null;
  configReachable: boolean;
  latencyMs?: number;
  error?: string;
}

export const sanitizeDescription = (v: string | undefined): string | undefined => {
  const c = v?.trim();
  return !c || ERROR_COPY_RE.test(c) ? undefined : c;
};

export function isPrivateIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) {
    const [a = 0, b = 0] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19));
  }
  if (family !== 6) return true;
  const n = ip.toLowerCase();
  const mapped = n.match(/^(?:::ffff:|0:0:0:0:0:ffff:)(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIp(mapped[1]);
  const mappedHex = n.match(/^(?:::ffff:|0:0:0:0:0:ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isPrivateIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  const compat = n.match(/^::(\d+\.\d+\.\d+\.\d+)$/);
  if (compat) return isPrivateIp(compat[1]);
  return n === '::' || n === '::1' || /^(fc|fd|fe[89ab]|64:ff9b:|2001:db8:|::ffff:|0:0:0:0:0:ffff:)/.test(n);
}

export const validateManifestUrl = (rawUrl: string): URL => validatePublicHttpsUrl(rawUrl);

async function fetchSafe(rawUrl: string, accept: string, hops = 0): Promise<Response> {
  const url = validateManifestUrl(rawUrl);
  const records = await lookup(url.hostname, { all: true });
  if (!records.length || records.some((r) => isPrivateIp(r.address))) {
    throw new Error(`Blocked DNS for ${url.hostname}`);
  }
  const res = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    headers: { Accept: accept, 'User-Agent': 'nuvio-directory-sync/1.0' },
  });
  if (res.status >= 300 && res.status < 400) {
    const loc = res.headers.get('location');
    await res.body?.cancel();
    if (!loc || hops >= 3) throw new Error(`Invalid redirect from ${url.hostname}`);
    return fetchSafe(new URL(loc, url).toString(), accept, hops + 1);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url.hostname}`);
  return res;
}

async function fetchJsonSafe(rawUrl: string): Promise<unknown> {
  const res = await fetchSafe(rawUrl, 'application/json');
  const reader = res.body?.getReader();
  if (!reader || Number(res.headers.get('content-length') || 0) > PROBE_MAX_BYTES) {
    throw new Error('Invalid or oversized body');
  }
  const chunks: Uint8Array[] = [];
  for (let total = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if ((total += value.byteLength) > PROBE_MAX_BYTES) {
      await reader.cancel();
      throw new Error('Payload exceeds 512 KB limit');
    }
    chunks.push(value);
  }
}

export async function probeEndpoint(
  kind: 'plugin' | 'addon',
  url: string,
  requiresConfig = false,
): Promise<ProbeResult> {
  const started = performance.now();
  const elapsed = () => Math.max(1, Math.round(performance.now() - started));
  try {
    if (requiresConfig) {
      const res = await fetchSafe(url, 'text/html,*/*');
      await res.body?.cancel();
      return { ok: res.ok, parsed: null, configReachable: res.ok, latencyMs: elapsed() };
    }
    const json = await fetchJsonSafe(url);
    const parsed = kind === 'plugin' ? parsePluginManifest(json) : parseAddonManifest(json);
    return { ok: true, parsed, configReachable: false, latencyMs: elapsed() };
  } catch (err) {
    return { ok: false, parsed: null, configReachable: false, latencyMs: elapsed(), error: err instanceof Error ? err.message : String(err) };
  }
}

export function mergeWithLkg(
  prev: CatalogEntry | undefined,
  raw: RawSyncEntry,
  parsed: ParsedPluginManifest | ParsedAddonManifest | null,
  nowIso: string,
  configReachable = false,
): CatalogEntry {
  const extras = Object.fromEntries(OPTIONAL_KEYS.flatMap((k) => {
    const v = raw[k] ?? prev?.[k];
    return v !== undefined ? [[k, v]] : [];
  }));
  const description = sanitizeDescription(raw.description) ?? sanitizeDescription(prev?.description) ?? sanitizeDescription(parsed?.description);
  const base = {
    slug: raw.slug,
    name: raw.name,
    author: raw.author,
    order: raw.order ?? prev?.order ?? 100,
    ...(raw.manifestUrl ? { manifestUrl: raw.manifestUrl } : {}),
    ...(raw.requiresConfig ? { requiresConfig: true } : {}),
    ...(description ? { description } : {}),
    ...extras,
    languages: resolveLanguages(raw.languages, getTaxonomy()).map((l) => l.slug),
  };
  const verified = Boolean(parsed) || (Boolean(raw.requiresConfig) && configReachable);
  const status = raw.requiresConfig
    ? (configReachable ? 'verified' : prev ? 'stale' : 'offline')
    : parsed ? 'verified' : (prev && (prev.kind !== 'plugin' || prev.scrapers.length > 0)) ? 'stale' : 'offline';
  const lastVerifiedAt = verified ? nowIso : (prev?.lastVerifiedAt ?? nowIso);
  if (raw.kind === 'plugin') {
    return {
      ...base,
      kind: 'plugin',
      status,
      lastVerifiedAt,
      scrapers: parsed && 'scrapers' in parsed ? parsed.scrapers : (prev?.kind === 'plugin' ? prev.scrapers : []),
    };
  }
  const old = prev?.kind === 'addon' ? prev : undefined;
  const ok = parsed && 'addonId' in parsed ? parsed : undefined;
  const websiteUrl = raw.websiteUrl ?? old?.websiteUrl;
  return {
    ...base,
    kind: 'addon',
    status,
    lastVerifiedAt,
    addonId: ok?.addonId ?? old?.addonId ?? `config.${raw.slug}`,
    version: ok?.version ?? old?.version ?? '0.0.0',
    types: ok?.types ?? old?.types ?? [],
    resources: ok?.resources ?? old?.resources ?? [],
    ...(websiteUrl ? { websiteUrl } : {}),
  };
}

async function allFilesGone(files: string[], manifestUrl: string): Promise<boolean> {
  const gone = await Promise.all(files.map(async (file) => {
    try {
      const res = await fetchSafe(new URL(file, manifestUrl).toString(), '*/*');
      await res.body?.cancel();
      return false;
    } catch (err) {
      return err instanceof Error && /^HTTP (404|410) /.test(err.message);
    }
  }));
  return gone.length > 0 && gone.every(Boolean);
}

export async function applyProviderAvailability(
  entry: CatalogEntry,
  parsed: ProbeResult['parsed'],
): Promise<CatalogEntry> {
  if (entry.kind !== 'plugin' || !parsed || !('scrapers' in parsed)) return entry;
  const empty = parsed.scrapers.length === 0
    || (Boolean(entry.manifestUrl) && await allFilesGone(parsed.providerJsUrls ?? [], entry.manifestUrl!));
  return empty ? { ...entry, status: 'offline', scrapers: [] } : entry;
}
