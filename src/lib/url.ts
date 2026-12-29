export const REPO_HOSTS = ['github.com', 'gitlab.com', 'codeberg.org', 'codefloe.com'] as const;
export type RepoHost = (typeof REPO_HOSTS)[number];

export function isRepoHost(host: string): host is RepoHost {
  return (REPO_HOSTS as readonly string[]).includes(host);
}

function isPrivateOrReservedHost(host: string): boolean {
  if (!host || host === 'localhost' || /\.(localhost|local|internal)$/.test(host)) return true;
  if (/^\d+$|^0x/i.test(host) || host.includes(':')) return true;
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(host);
}

export function validatePublicHttpsUrl(raw: string, opts: { repoOnly?: boolean } = {}): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol !== 'https:') throw new Error('Only https:// URLs are allowed.');
  if (parsed.username || parsed.password) throw new Error('Credentials in URL are not allowed.');
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$|\.$/g, '');
  if (isPrivateOrReservedHost(host)) throw new Error(`Blocked host: ${host || 'empty'}`);
  if (opts.repoOnly && !isRepoHost(host)) {
    throw new Error('Repository must be hosted on GitHub, GitLab, Codeberg, or CodeFloe.');
  }
  return parsed;
}

export function checkPublicHttpsUrl(raw: string, label: string, repoOnly = false): string | null {
  try {
    validatePublicHttpsUrl(raw, { repoOnly });
    return null;
  } catch (err) {
    return `${label}: ${err instanceof Error ? err.message : 'invalid URL.'}`;
  }
}

export function isSafePublicHttpsUrl(raw: string): boolean {
  try {
    validatePublicHttpsUrl(raw);
    return true;
  } catch {
    return false;
  }
}
