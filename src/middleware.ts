import { defineMiddleware } from 'astro:middleware';
import { checkCsrfOrigin, jsonResponse, notFoundResponse, verifyDbSession, verifyPortalParam } from './lib/admin-auth.ts';

const STRICT_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' https: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";
const DEV_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' https: data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";
const CSP = import.meta.env.DEV ? DEV_CSP : STRICT_CSP;
const PUBLIC_ROOTS = new Set([
  '', 'plugins', 'addons', 'languages', 'guide', 'submit', 'developer', 'api',
  'sitemap.xml', 'robots.txt', '_astro', 'nuvio-logo.png', 'nuvio-wordmark.webp',
  'discord-logo.svg', 'theme-init.js', 'favicon.ico', '404',
  ...(import.meta.env.DEV ? ['src', 'node_modules', '@vite', '@fs', '@id'] : []),
]);
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function withSecurityHeaders(res: Response, isAdmin = false): Response {
  res.headers.set('Content-Security-Policy', CSP);
  res.headers.set('X-Content-Type-Options', 'nosniff');
  res.headers.set('X-Frame-Options', 'DENY');
  res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (isAdmin) {
    res.headers.set('Cache-Control', 'no-store, private');
    res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  return res;
}

export const onRequest = defineMiddleware(async ({ request, url }, next) => {
  const parts = url.pathname.split('/').filter(Boolean);
  const first = parts[0] ?? '';

  if (verifyPortalParam(first)) {
    if (parts[1] === 'api') {
      const action = parts[2] ?? '';
      if (MUTATING.has(request.method)) {
        const ct = request.headers.get('content-type') ?? '';
        if (!ct.toLowerCase().startsWith('application/json') || !checkCsrfOrigin(request)) {
          return withSecurityHeaders(jsonResponse({ ok: false, error: 'Forbidden' }, 403), true);
        }
      }
      const isLogin = request.method === 'POST' && action === 'login' && parts.length === 3;
      if (!isLogin && !(await verifyDbSession(request))) {
        return withSecurityHeaders(jsonResponse({ ok: false, error: 'Unauthorized' }, 401), true);
      }
    }
    return withSecurityHeaders(await next(), true);
  }

  if (!PUBLIC_ROOTS.has(first)) {
    return withSecurityHeaders(notFoundResponse(), false);
  }

  return withSecurityHeaders(await next(), false);
});
