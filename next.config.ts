import type { NextConfig } from 'next';

const isProd = process.env.NODE_ENV === 'production';

// Content-Security-Policy (ENFORCED, not report-only). Staged rollout:
// script-src currently allows 'unsafe-inline' because this app does not yet use
// nonce-based script injection; tightening to a per-request nonce (via
// middleware) is a documented follow-up in docs/security/SECURITY.md. 'unsafe-eval'
// is DEV-ONLY (Next.js hot reload); production never allows it.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? '' : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",      // https: reserved for future approved media delivery
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  // HSTS only on production HTTPS responses; harmless over http dev but omitted
  // there to avoid pinning localhost to https.
  ...(isProd ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' }] : []),
];

// Canonical host. The app has ONE trusted origin (APP_URL): OAuth callbacks and
// the CSRF origin check (lib/server/authz.ts isAllowedOrigin) are exact-matched
// against it, so state-changing requests served on the *.vercel.app alias would
// fail those checks. Redirect the default alias to the canonical domain (308).
// Matches the exact alias host only — the canonical domain and preview URLs pass
// through, so there is no redirect loop.
const CANONICAL_HOST = 's2s2s.mitterbergerlab.at';
const VERCEL_ALIAS_HOST = 's2s2s.vercel.app';

const nextConfig: NextConfig = {
  serverExternalPackages: ['pg'],
  poweredByHeader: false,
  // Isolated build output for the e2e harness ONLY (set by tests/e2e/fixtures.ts).
  // Lets a production preview (`next build && next start`) coexist with a running
  // `next dev` that owns `.next`, sidestepping the Next dev-server singleton
  // without killing the developer's server. Unset in normal dev/build → '.next'.
  distDir: process.env.NEXT_E2E_DIST_DIR || '.next',
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  async redirects() {
    return [{
      source: '/:path*',
      has: [{ type: 'host', value: VERCEL_ALIAS_HOST }],
      destination: `https://${CANONICAL_HOST}/:path*`,
      permanent: true,
    }];
  },
};
export default nextConfig;
