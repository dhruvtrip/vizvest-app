/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Basic security headers on every response (Vercel already sends HSTS).
  // The Content-Security-Policy is report-only: browsers log violations in the
  // console but block nothing. Everything the site loads is same-origin
  // (PostHog through /ingest, Vercel Analytics and Speed Insights under
  // /_vercel); 'unsafe-inline' covers Next.js's inline scripts, JSON-LD and
  // the inlined stylesheet. Switch the header name to Content-Security-Policy
  // once production shows no violations.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
          {
            key: 'Content-Security-Policy-Report-Only',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob:",
              "font-src 'self' data:",
              "connect-src 'self'",
              "worker-src 'self' blob:",
              "frame-ancestors 'self'",
              "base-uri 'self'",
              "form-action 'self'",
              "object-src 'none'",
            ].join('; '),
          },
        ],
      },
    ]
  },
  // Article pages, the sitemap, RSS and llms.txt read content/articles at
  // request time when they revalidate (scheduled articles go live that way),
  // so the MDX files have to ship with the server functions.
  outputFileTracingIncludes: {
    '/**': ['./content/articles/**/*'],
  },
  experimental: {
    // Inline the (small) stylesheet into the HTML so it no longer blocks first
    // render as a separate request. Lighthouse flagged ~150 ms on mobile.
    inlineCss: true,
  },
  async redirects() {
    return [
      // skipTrailingSlashRedirect (needed for PostHog's /ingest proxy) turns
      // off Next's own trailing-slash redirect, so /articles/ served a 200
      // duplicate of /articles. Redirect everything except /ingest ourselves.
      {
        source: '/:path((?!ingest(?:/|$)).+)/',
        destination: '/:path',
        permanent: true,
      },
      { source: '/index', destination: '/', permanent: true },
    ]
  },
  async rewrites() {
    return [
      {
        source: '/ingest/static/:path*',
        destination: 'https://eu-assets.i.posthog.com/static/:path*',
      },
      {
        source: '/ingest/:path*',
        destination: 'https://eu.i.posthog.com/:path*',
      },
    ]
  },
  // This is required to support PostHog trailing slash API requests
  skipTrailingSlashRedirect: true,
}

export default nextConfig
