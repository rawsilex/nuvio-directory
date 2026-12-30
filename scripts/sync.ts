import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Catalog, CatalogEntry } from '../src/lib/catalog.ts';
import {
  isPrivateIp,
  mergeWithLkg, applyProviderAvailability,
  probeEndpoint,
  PROBE_TIMEOUT_MS,
  sanitizeDescription,
  validateManifestUrl,
  type RawSyncEntry,
} from '../src/lib/probe.ts';
import { checkRepoHealth } from '../src/lib/repo-health.ts';

export { isPrivateIp, mergeWithLkg, sanitizeDescription, validateManifestUrl, type RawSyncEntry };

async function loadRawEntries(inputArg?: string): Promise<RawSyncEntry[]> {
  if (!process.env.NOTION_TOKEN || !process.env.NOTION_DATABASE_ID) {
    const file = JSON.parse(readFileSync(resolve(inputArg ?? 'data/catalog.json'), 'utf8'));
    return Array.isArray(file) ? file : (file.entries ?? []);
  }
  const res = await fetch(`https://api.notion.com/v1/databases/${process.env.NOTION_DATABASE_ID}/query`, {
    method: 'POST',
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    body: JSON.stringify({ page_size: 100 }),
    headers: {
      Authorization: `Bearer ${process.env.NOTION_TOKEN}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json',
    },
  });
  if (!res.ok) throw new Error(`Notion query failed: HTTP ${res.status}`);
  const { results } = (await res.json()) as { results: Array<{ properties: Record<string, any> }> };
  return results.map(({ properties: p }) => {
    const name = p.Name?.title?.[0]?.plain_text?.trim() ?? '';
    const txt = (k: string) => p[k]?.rich_text?.[0]?.plain_text?.trim() || undefined;
    return {
      kind: p.Kind?.select?.name === 'addon' ? 'addon' : 'plugin',
      name,
      slug: txt('Slug') || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
      author: txt('Author') ?? 'Community',
      description: txt('Description'),
      configNote: txt('Config Note'),
      manifestUrl: p['Manifest URL']?.url || undefined,
      configureUrl: p['Configure URL']?.url || undefined,
      repoUrl: p['Repo URL']?.url || undefined,
      websiteUrl: p['Website URL']?.url || undefined,
      requiresConfig: Boolean(p['Requires Config']?.checkbox),
      openSource: Boolean(p['Open Source']?.checkbox),
      license: p.License?.select?.name || undefined,
      order: p.Order?.number ?? 100,
      languages: (p.Languages?.multi_select ?? []).map((i: { name: string }) => i.name),
    };
  });
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const idx = process.argv.indexOf('--input');
  const catalogPath = resolve('data/catalog.json');
  const current = JSON.parse(readFileSync(catalogPath, 'utf8')) as Catalog;
  const prevMap = new Map(current.entries.map((e) => [`${e.kind}:${e.slug}`, e]));
  const rawEntries = await loadRawEntries(idx >= 0 ? process.argv[idx + 1] : undefined);
  const nowIso = new Date().toISOString();
  const counts = { verified: 0, stale: 0, offline: 0 };
  const entries: CatalogEntry[] = [];
  for (const raw of rawEntries) {
    const target = raw.requiresConfig ? (raw.configureUrl ?? raw.manifestUrl) : raw.manifestUrl;
    const probe = target
      ? await probeEndpoint(raw.kind, target, Boolean(raw.requiresConfig))
      : { ok: false, parsed: null, configReachable: false, error: 'Missing endpoint URL' };
    if (!probe.ok) console.warn(`[sync] ${raw.slug}: LKG (${probe.error})`);
    const prev = prevMap.get(`${raw.kind}:${raw.slug}`);
    const merged = await applyProviderAvailability(mergeWithLkg(prev, raw, probe.parsed, nowIso, probe.configReachable), probe.parsed);
    const providerJsUrls = probe.parsed && 'providerJsUrls' in probe.parsed ? probe.parsed.providerJsUrls : undefined;
    const health = await checkRepoHealth({
      kind: raw.kind,
      repoUrl: merged.repoUrl,
      manifestUrl: merged.manifestUrl,
      providerJsUrls,
      prev: prev ? { lastProviderCommitAt: prev.lastProviderCommitAt, isStale: prev.isStale, isObfuscated: prev.isObfuscated } : undefined,
      nowMs: Date.parse(nowIso),
    });
    const withHealth: CatalogEntry = {
      ...merged,
      ...(health.lastProviderCommitAt ? { lastProviderCommitAt: health.lastProviderCommitAt } : {}),
      ...(health.isStale ? { isStale: true } : {}),
      ...(health.isObfuscated ? { isObfuscated: true } : {}),
    };
    counts[withHealth.status]++;
    entries.push(withHealth);
  }
  if (!dryRun) writeFileSync(catalogPath, `${JSON.stringify({ updatedAt: nowIso, entries }, null, 2)}\n`, 'utf8');
  console.log(`[sync]${dryRun ? ' [dry-run]' : ''} Done: ${counts.verified} verified, ${counts.stale} stale, ${counts.offline} offline (${entries.length} total).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error('[sync] Fatal:', err instanceof Error ? err.message : err); process.exit(1); });
}
