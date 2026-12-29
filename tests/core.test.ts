import { describe, expect, it } from 'vitest';
import {
  getEntries,
  getLanguageBuckets,
  getTaxonomy,
  resolveLanguages,
  statusRank,
  validateCatalog,
  type AddonEntry,
  type PluginEntry,
} from '../src/lib/catalog.ts';
import {
  languageSlug,
  normalizeLanguage,
  normalizeLanguageList,
  PREDEFINED_LANGUAGES,
  toStoredLanguages,
} from '../src/lib/languages.ts';
import { extractScraperDisplayName, parseAddonManifest, parsePluginManifest } from '../src/lib/manifest.ts';
import {
  buildAtomFeedCandidates,
  detectObfuscation,
  extractJsFileUrls,
  isOlderThanStaleThreshold,
  parseAtomLatestDate,
  parseRepoSource,
} from '../src/lib/repo-health.ts';
import { validateReorderIds } from '../src/lib/reorder.ts';
import { buildCanonical, getIndexablePaths, isIndexableLanguage } from '../src/lib/seo.ts';
import { isPrivateIp, mergeWithLkg, sanitizeDescription, validateManifestUrl } from '../scripts/sync.ts';

const ISO = '2026-12-28T00:00:00.000Z';

describe('Schema validation & language alias collapse', () => {
  it('collapses aliases to unique canonical slugs and rejects http manifests', () => {
    const taxonomy = getTaxonomy();
    expect(resolveLanguages(['Brazilian portuguese', 'Portuguese (BR)', 'pt-br', 'PT_BR', 'English', 'en-us'], taxonomy))
      .toEqual([{ slug: 'pt-br', label: 'Portuguese (BR)' }, { slug: 'en', label: 'English' }]);

    const base = {
      kind: 'plugin' as const, slug: 'pack', name: 'Pack', author: 'Dev',
      languages: ['Brazilian portuguese', 'pt-br', 'English'], order: 1,
      status: 'verified' as const, lastVerifiedAt: ISO, scrapers: [{ name: 'Alpha' }],
    };
    const valid = validateCatalog({ updatedAt: ISO, entries: [{ ...base, manifestUrl: 'https://example.com/manifest.json' }] }, taxonomy);
    expect(valid.entries[0]?.languages).toEqual(['pt-br', 'en']);

    expect(() => validateCatalog({ updatedAt: ISO, entries: [{ ...base, manifestUrl: 'http://example.com/manifest.json' }] }, taxonomy)).toThrow();
    expect(() => validateCatalog({ updatedAt: ISO, entries: [base] }, taxonomy)).toThrow();

    const cfgAddon = validateCatalog({
      updatedAt: ISO,
      entries: [{
        kind: 'addon', slug: 'example-cfg', name: 'Example Config', author: 'Example Author',
        requiresConfig: true, configureUrl: 'https://config.example.com', configNote: 'Generates personal manifest on site',
        openSource: true, repoUrl: 'https://github.com/example/my-addon', license: 'MIT',
        languages: ['en'], order: 2, status: 'verified', addonId: 'com.example.cfg', version: '1.0.0',
        types: ['movie'], resources: ['stream'], lastVerifiedAt: ISO,
      }],
    }, taxonomy);
    expect(cfgAddon.entries[0]?.requiresConfig).toBe(true);
    expect(cfgAddon.entries[0]?.manifestUrl).toBeUndefined();
    expect(() => validateCatalog({
      updatedAt: ISO,
      entries: [{
        kind: 'addon', slug: 'example-cfg', name: 'Example Config', author: 'Example Author', requiresConfig: true,
        languages: ['en'], order: 2, status: 'verified', addonId: 'com.example.cfg', version: '1.0.0',
        types: ['movie'], resources: ['stream'], lastVerifiedAt: ISO,
      }],
    }, taxonomy)).toThrow();
  });
});

describe('Manifest parsing (Nuvio JS plugin vs HTTP add-on)', () => {
  it('normalizes plugin scrapers and filters disabled, duplicate, and placeholder icons', () => {
    const parsed = parsePluginManifest({
      name: 'Example Repo', version: '1.0.0',
      scrapers: [
        { name: 'SourceA', logo: 'https://source-a.example.com/favicon.ico', enabled: true },
        { name: 'sourcea', logo: 'https://source-a.example.com/other.ico' },
        { name: 'SourceB', logo: 'https://via.placeholder.com/150' },
        { name: 'Insecure', logo: 'http://insecure.example/icon.png' },
        { name: 'Disabled', enabled: false },
      ],
    });
    expect(parsed.scrapers).toEqual([
      { name: 'SourceA', icon: 'https://source-a.example.com/favicon.ico' },
      { name: 'SourceB' },
      { name: 'Insecure' },
    ]);
  });

  it('extracts clean human-readable source names from Eclipsia-style and prefixed scrapers', () => {
    expect(extractScraperDisplayName('Brellor.', 'Internet Archive • Classic/Vintage')).toBe('Internet Archive');
    expect(extractScraperDisplayName('Esvyl.', 'VidBolt • Up-to 2160p • Mainstream • Anime')).toBe('VidBolt');
    expect(extractScraperDisplayName('Zevran.', 'TungTube  • Up-to 2160p • Mainstream')).toBe('TungTube');
    expect(extractScraperDisplayName('Circle FTP.', 'BDIX • 1080p • Mainstream • Regional')).toBe('Circle FTP');
    expect(extractScraperDisplayName('Name: VidNest', '1080p • Anime')).toBe('VidNest');
    expect(extractScraperDisplayName('Scraper 1', 'KissKH • K-Drama')).toBe('KissKH');
    expect(extractScraperDisplayName('4KHDHub', 'Fast streams • 1080p')).toBe('4KHDHub');

    const parsed = parsePluginManifest({
      name: 'Eclipsia',
      scrapers: [
        { name: 'Brellor.', description: 'Internet Archive • Classic/Vintage', filename: 'https://cdn.eclipsia.dpdns.org/providers/brellor.js', enabled: true },
        { name: 'Circle FTP.', description: 'BDIX • 1080p • Mainstream • Regional', filename: 'https://cdn.eclipsia.dpdns.org/providers/bdix-cf.js', enabled: true },
      ],
    });
    expect(parsed.scrapers).toEqual([
      { name: 'Internet Archive', meta: 'Classic/Vintage' },
      { name: 'Circle FTP', meta: 'BDIX · 1080p' },
    ]);
    expect(parsed.providerJsUrls).toEqual([
      'https://cdn.eclipsia.dpdns.org/providers/brellor.js',
      'https://cdn.eclipsia.dpdns.org/providers/bdix-cf.js',
    ]);
  });

  it('extracts concise metadata tags across diverse plugin manifests and fixes template icon sizes', () => {
    const parsed = parsePluginManifest({
      scrapers: [
        { name: 'FSHD', description: 'FSHD - API | 1080p' },
        { name: 'Imu', description: 'Film • Dizi' },
        { name: 'MegaPlay', description: 'Sub' },
        { name: 'Berry Animes', description: 'Anime (séries) • Qualidade encontrada: até 1080p • Áudio: multiáudio.' },
        { name: 'Dexter', description: 'Standalone on-device scraper — streams from Dexter, no server involved.' },
        { name: '4KHDHub', description: '4KHDHub direct links' },
        { name: 'FilmMakinesi', icon: 'https://www.google.com/s2/favicons?domain=filmmakinesi.film&sz=%size%' },
        { name: 'SinemaCx', logo: 'https://www.google.com/s2/favicons?domain=www.sinema.cx&sz={size}' },
      ],
    });
    expect(parsed.scrapers).toEqual([
      { name: 'FSHD', meta: 'API · 1080p' },
      { name: 'Imu', meta: 'Film · Dizi' },
      { name: 'MegaPlay', meta: 'Sub' },
      { name: 'Berry Animes', meta: 'Anime (séries)' },
      { name: 'Dexter' },
      { name: '4KHDHub', meta: 'Direct links' },
      { name: 'FilmMakinesi', icon: 'https://www.google.com/s2/favicons?domain=filmmakinesi.film&sz=64' },
      { name: 'SinemaCx', icon: 'https://www.google.com/s2/favicons?domain=www.sinema.cx&sz=64' },
    ]);
  });

  it('normalizes Stremio-protocol addon manifests with string and object resources', () => {
    expect(parseAddonManifest({
      id: 'com.example.addon', name: 'Example Add-on', version: '1.2.3',
      description: 'Direct HTTPS\nstreams.', types: ['series', 'movie', 'anime', 'Series'],
      resources: ['catalog', { name: 'meta', types: ['anime'] }, { name: 'stream', types: ['anime'] }, 'stream'],
    })).toEqual({
      addonId: 'com.example.addon', name: 'Example Add-on', version: '1.2.3',
      description: 'Direct HTTPS streams.', types: ['series', 'movie', 'anime'],
      resources: ['catalog', 'meta', 'stream'],
    });
  });
});

describe('Last-Known-Good (LKG) fallback & SSRF guards', () => {
  it('retains verified scrapers as stale on failure and marks never-verified entries offline', () => {
    const prev: PluginEntry = {
      kind: 'plugin', slug: 'example-pack', name: 'Example Pack', author: 'Example Author',
      manifestUrl: 'https://plugin.example.com/manifest.json', languages: ['multi'],
      order: 1, status: 'verified', lastVerifiedAt: '2026-12-01T00:00:00.000Z',
      scrapers: [{ name: 'StreamOne' }, { name: 'StreamTwo' }],
    };
    const raw = { kind: 'plugin' as const, slug: 'example-pack', name: 'Example Pack', author: 'Example Author', manifestUrl: prev.manifestUrl, languages: ['multi'] };
    const stale = mergeWithLkg(prev, raw, null, ISO);
    expect(stale.status).toBe('stale');
    expect(stale.lastVerifiedAt).toBe('2026-12-01T00:00:00.000Z');
    if (stale.kind === 'plugin') expect(stale.scrapers).toEqual([{ name: 'StreamOne' }, { name: 'StreamTwo' }]);

    expect(mergeWithLkg(undefined, { ...raw, slug: 'ghost' }, null, ISO).status).toBe('offline');
    const cfgRaw = { kind: 'addon' as const, slug: 'example-cfg', name: 'Example Config', author: 'Example Author', requiresConfig: true, configureUrl: 'https://config.example.com', languages: ['en'] };
    expect(mergeWithLkg(undefined, cfgRaw, null, ISO, true).status).toBe('verified');
    expect(mergeWithLkg(undefined, cfgRaw, null, ISO, false).status).toBe('offline');
    expect(sanitizeDescription('manifest returned fetch failed during the last sync.')).toBeUndefined();
    const cleaned = mergeWithLkg({ ...prev, description: 'manifest returned fetch failed during the last sync.' }, raw, null, ISO);
    expect(cleaned.description).toBeUndefined();

    const entries = getEntries();
    const ranks = entries.map((e) => statusRank(e.status));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it('rejects non-HTTPS, localhost, IP literals, and private ranges', () => {
    for (const bad of ['http://a.com/m.json', 'https://localhost/m.json', 'https://localhost./m.json', 'https://127.0.0.1/m.json', 'https://[::1]/m.json', 'https://2130706433/m.json']) {
      expect(() => validateManifestUrl(bad)).toThrow();
    }
    expect(isPrivateIp('10.0.0.5')).toBe(true);
    expect(isPrivateIp('172.16.0.1')).toBe(true);
    expect(isPrivateIp('192.168.1.1')).toBe(true);
    expect(isPrivateIp('169.254.169.254')).toBe(true);
    expect(isPrivateIp('::ffff:172.16.0.1')).toBe(true);
    expect(isPrivateIp('::ffff:100.64.0.1')).toBe(true);
    expect(isPrivateIp('::ffff:0.0.0.1')).toBe(true);
    expect(isPrivateIp('1.1.1.1')).toBe(false);
    expect(isPrivateIp('::ffff:1.1.1.1')).toBe(false);
  });
});

describe('SEO thin-page noindex gate', () => {
  it('excludes language hubs with fewer than 3 entries from sitemap URLs', () => {
    const addon: AddonEntry = {
      kind: 'addon', slug: 'example-addon', name: 'Example Add-on', author: 'Example Author',
      manifestUrl: 'https://addon.example.com/manifest.json', languages: ['en'],
      order: 1, status: 'verified', addonId: 'com.example.addon', version: '1.2.3',
      types: ['anime'], resources: ['stream'], lastVerifiedAt: ISO,
    };
    const p1: PluginEntry = {
      kind: 'plugin', slug: 'p1', name: 'P1', author: 'A',
      manifestUrl: 'https://p1.example.org/manifest.json', languages: ['en', 'tr'],
      order: 2, status: 'verified', lastVerifiedAt: ISO, scrapers: [],
    };
    const p2: PluginEntry = { ...p1, slug: 'p2', name: 'P2', languages: ['en'] };

    expect(isIndexableLanguage(2)).toBe(false);
    expect(isIndexableLanguage(3)).toBe(true);

    const urls = getIndexablePaths(
      [addon, p1, p2],
      [{ slug: 'en', label: 'English', entries: [addon, p1, p2] }, { slug: 'tr', label: 'Turkish', entries: [p1] }],
      'https://nuvio-plugin-library.vercel.app', ISO,
    ).map((u) => u.loc);

    expect(urls).toContain('https://nuvio-plugin-library.vercel.app/submit/');
    expect(urls).toContain('https://nuvio-plugin-library.vercel.app/languages/en/');
    expect(urls).not.toContain('https://nuvio-plugin-library.vercel.app/languages/tr/');
    expect(buildCanonical('/?type=plugin', 'https://nuvio-plugin-library.vercel.app')).toBe('https://nuvio-plugin-library.vercel.app/?type=plugin');
    expect(buildCanonical('/plugins/example-pack', 'https://nuvio-plugin-library.vercel.app')).toBe('https://nuvio-plugin-library.vercel.app/plugins/example-pack/');
  });
});

describe('Custom languages & reorder validation', () => {
  it('normalizes preset and custom languages, rejects unsafe values, and enforces 1-12 bounds', () => {
    expect(PREDEFINED_LANGUAGES).toContain('English');
    expect(PREDEFINED_LANGUAGES).toContain('Portuguese (BR)');
    expect(normalizeLanguage('  hindi  ')).toBe('Hindi');
    expect(normalizeLanguage('english')).toBe('English');
    expect(normalizeLanguage('en')).toBe('English');
    expect(normalizeLanguage('malayalam')).toBe('Malayalam');
    expect(normalizeLanguage('Portuguese (PT)')).toBe('Portuguese (PT)');
    expect(normalizeLanguage('മലയാളം')).toBe('മലയാളം');
    expect(languageSlug('Portuguese (PT)')).toBe('portuguese-pt');
    expect(languageSlug('മലയാളം')).toBe('മലയാളം');

    for (const bad of ['', 'a', '12345', 'a'.repeat(33), '<script>', 'foo@bar', 'https://example.com', 'hi\u200bthere', 'a/b', 'a;b', 'a[b]']) {
      expect(normalizeLanguage(bad)).toBeNull();
    }

    const list = normalizeLanguageList(['hindi', 'Hindi', 'en', 'malayalam', 'Malayalam', 'Portuguese (PT)']);
    expect(list).toEqual({ ok: true, value: ['Hindi', 'English', 'Malayalam', 'Portuguese (PT)'] });
    if (list.ok) expect(toStoredLanguages(list.value)).toEqual(['hi', 'en', 'Malayalam', 'Portuguese (PT)']);

    expect(normalizeLanguageList([]).ok).toBe(false);
    expect(normalizeLanguageList(Array.from({ length: 13 }, (_, i) => `Lang${String.fromCharCode(65 + i)}`)).ok).toBe(false);

    const sample: PluginEntry = {
      kind: 'plugin', slug: 'p-custom', name: 'Custom Pack', author: 'Dev',
      manifestUrl: 'https://example.com/manifest.json', languages: ['Telugu', 'en', 'Malayalam'],
      order: 1, status: 'verified', lastVerifiedAt: ISO, scrapers: [],
    };
    expect(getLanguageBuckets([sample]).map((b) => b.label)).toEqual(['English', 'Malayalam', 'Telugu']);
  });

  it('accepts full unique ID permutations and rejects invalid reorder payloads', () => {
    const existing = ['alpha', 'beta', 'gamma'];
    expect(validateReorderIds({ ids: ['gamma', 'alpha', 'beta'] }, existing)).toEqual({
      ok: true,
      ids: ['gamma', 'alpha', 'beta'],
    });
    expect(validateReorderIds({ ids: ['alpha', 'alpha', 'beta'] }, existing).ok).toBe(false);
    expect(validateReorderIds({ ids: ['alpha', 'beta'] }, existing).ok).toBe(false);
    expect(validateReorderIds({ ids: ['alpha', 'beta', 'unknown'] }, existing).ok).toBe(false);
    expect(validateReorderIds(['alpha', 'beta', 'gamma'], existing).ok).toBe(false);
    expect(validateReorderIds({ ids: 'alpha' }, existing).ok).toBe(false);
    expect(validateReorderIds({ ids: ['', 'beta', 'gamma'] }, existing).ok).toBe(false);
  });
});

describe('Repo health checks (>90d stale Atom feeds & obfuscation detection)', () => {
  it('parses official repo sources, Atom commit timestamps, and >90d staleness accurately', () => {
    expect(parseRepoSource('https://github.com/owner/repo.git', 'https://cdn.example.com/manifest.json'))
      .toEqual({ host: 'github.com', owner: 'owner', repo: 'repo' });
    expect(parseRepoSource(undefined, 'https://raw.githubusercontent.com/alice/nuvio-pack/main/manifest.json'))
      .toEqual({ host: 'github.com', owner: 'alice', repo: 'nuvio-pack' });
    expect(parseRepoSource('https://codeberg.org/dev/pack'))
      .toEqual({ host: 'codeberg.org', owner: 'dev', repo: 'pack' });
    expect(parseRepoSource('https://gitlab.com/team/addons'))
      .toEqual({ host: 'gitlab.com', owner: 'team', repo: 'addons' });

    const feeds = buildAtomFeedCandidates({ host: 'github.com', owner: 'alice', repo: 'nuvio-pack' });
    expect(feeds[0]?.url).toBe('https://github.com/alice/nuvio-pack/commits.atom?path=providers');

    expect(buildAtomFeedCandidates({ host: 'codeberg.org', owner: 'dev', repo: 'pack' })[0]?.url)
      .toBe('https://codeberg.org/dev/pack/atom/branch/main/providers');
    const floe = parseRepoSource('https://codefloe.com/dev/pack', 'https://cdn.example.com/manifest.json')!;
    expect(buildAtomFeedCandidates(floe)[0]?.url).toBe('https://codefloe.com/dev/pack/atom/branch/main/providers');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed><updated>2026-12-28T00:00:00Z</updated>
        <entry><title>docs: readme</title><updated>2026-12-20T00:00:00Z</updated></entry>
        <entry><title>fix providers/demo.js</title><updated>2026-08-01T00:00:00Z</updated></entry>
      </feed>`;
    expect(parseAtomLatestDate(xml, true)).toBe('2026-08-01T00:00:00.000Z');
    expect(parseAtomLatestDate(xml, false)).toBe('2026-12-20T00:00:00.000Z');

    const nowMs = Date.parse('2026-12-29T00:00:00.000Z');
    expect(isOlderThanStaleThreshold('2026-08-01T00:00:00.000Z', nowMs)).toBe(true);
    expect(isOlderThanStaleThreshold('2026-11-15T00:00:00.000Z', nowMs)).toBe(false);
    expect(isOlderThanStaleThreshold(null, nowMs)).toBe(false);
  });

  it('flags high-confidence obfuscation without false-flagging normal minified JS', () => {
    const minifiedNormal = 'const a=1,b=2;function c(d){return d+a}' +
      'export async function fetchStreams(id,type){const u="https://api.example.com/"+type+"/"+id;const r=await fetch(u);const j=await r.json();return (j.items||[]).map(x=>({title:x.t,url:x.u,q:x.q||1080}))}';
    expect(detectObfuscation('const a=1,b=2;function c(d){return d+a}')).toBe(false);
    expect(detectObfuscation(minifiedNormal)).toBe(false);
    expect(detectObfuscation(`${minifiedNormal} const h = atob("YWJjZGVm"); console.log(h);`)).toBe(false);

    const deanEdwards = 'eval(function(p,a,c,k,e,d){e=function(c){return c};if(!"".replace(/^/,String)){while(c--){d[c]=k[c]||c}k=[function(e){return d[e]}];e=function(){return"\\\\w+"};c=1};while(c--){if(k[c]){p=p.replace(new RegExp("\\\\b"+e(c)+"\\\\b","g"),k[c])}}return p}("0 1=2",3,3,"var|a|1".split("|"),0,{}))';
    expect(detectObfuscation(deanEdwards)).toBe(true);

    const hexCluster = 'const _0x1a2b=["foo","bar"];function _0x3c4d(_0x5e6f){return _0x1a2b[_0x5e6f]}' +
      'const _0x7a8b=_0x3c4d(0),_0x9c0d=_0x3c4d(1),_0x1122=1,_0x3344=2,_0x5566=3,_0x7788=4;console.log(_0x7a8b,_0x9c0d);';
    expect(detectObfuscation(hexCluster)).toBe(true);

    const escapedTable = `const tbl=[${Array.from({ length: 30 }, (_, i) => `"\\x${(65 + (i % 26)).toString(16)}"`).join(',')}];console.log(tbl.join(""));`;
    expect(detectObfuscation(escapedTable)).toBe(true);

    const atobLoader = 'const run=()=>{const payload="Y29uc29sZS5sb2coMSk7Y29uc29sZS5sb2coMik7";return eval(atob(payload))};run();';
    expect(detectObfuscation(atobLoader)).toBe(true);

    expect(extractJsFileUrls([
      'providers/alpha.js',
      'http://insecure.example/a.js',
      'https://127.0.0.1/b.js',
      'https://cdn.example.com/providers/beta.js',
      'https://cdn.example.com/providers/readme.txt',
    ], 'https://cdn.example.com/manifest.json')).toEqual([
      'https://cdn.example.com/providers/alpha.js',
      'https://cdn.example.com/providers/beta.js',
    ]);
  });
});
