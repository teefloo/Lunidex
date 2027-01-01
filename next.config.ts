import type { NextConfig } from "next";
import { dirname } from "path";
import { fileURLToPath } from "url";
import withPWAInit from "@ducanh2912/next-pwa";
import { withSentryConfig } from "@sentry/nextjs/config";
import { NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN } from "./scripts/pwa/workbox-config";

const projectRoot = dirname(fileURLToPath(import.meta.url));

const withPWA = withPWAInit({
  dest: "public",
  // The generated entry registers without handling rejected promises. Keep
  // registration under the app's control so transient 429/5xx responses do
  // not become unhandled browser errors.
  register: false,
  // @ducanh2912/next-pwa defaults reloadOnOnline to true, which reloads the
  // page immediately on `online` and discards unsynced in-memory edits before
  // useSupabaseSync can flush them.
  reloadOnOnline: false,
  disable: process.env.NODE_ENV === "development",
  fallbacks: {
    document: "/offline",
  },
  workboxOptions: {
    skipWaiting: true,
    // Next's static server serves parallel-route modal chunks only with literal
    // bracket paths, while next-pwa re-encodes them in the precache manifest.
    // These modal chunks stay available to the runtime JS cache when fetched.
    exclude: [
      /\/_next\/static\/.*(?<!\.p)\.woff2/,
      /\.map$/,
      /^manifest.*\.js$/,
      NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN,
    ],
    importScripts: ["/push-worker.js"],
    runtimeCaching: [
      {
        urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) => {
          if (!sameOrigin) return false;
          const pathname = url.pathname.replace(/^\/(?:en|fr|es|de|it|ja|ko|zh)(?=\/|$)/i, '') || '/';
          return /^\/(?:api|auth)(?:\/|$)/i.test(pathname);
        },
        handler: "NetworkOnly",
      },
      {
        urlPattern: /^https:\/\/pokeapi\.co\/api\/.*$/i,
        handler: "NetworkFirst",
        options: {
          cacheName: "pokeapi-data",
          expiration: {
            maxEntries: 200,
            maxAgeSeconds: 86400,
          },
          networkTimeoutSeconds: 10,
        },
      },
      {
        urlPattern: /^https:\/\/api\.tcgdex\.net\/.*$/i,
        handler: "NetworkFirst",
        options: {
          cacheName: "tcgdex-data",
          expiration: {
            maxEntries: 100,
            maxAgeSeconds: 86400,
          },
          networkTimeoutSeconds: 10,
        },
      },
      {
        urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
          sameOrigin && url.pathname === "/api/tcg/sets",
        handler: "NetworkFirst",
        options: {
          // The catalog is public and safe to reuse when an installed PWA is
          // offline or the server function is temporarily unavailable.
          cacheName: "tcg-collection-catalog-v1",
          expiration: {
            maxEntries: 8,
            maxAgeSeconds: 86400,
          },
          networkTimeoutSeconds: 5,
          cacheableResponse: { statuses: [200] },
        },
      },
      {
        urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
          sameOrigin && url.pathname === "/api/tcg/collection/set-cards",
        handler: "NetworkFirst",
        options: {
          // Set card projections are public and can be reused by the PWA while
          // the server function or upstream price service is temporarily slow.
          cacheName: "tcg-collection-set-cards-v1",
          expiration: {
            maxEntries: 32,
            maxAgeSeconds: 86400,
          },
          networkTimeoutSeconds: 5,
          cacheableResponse: { statuses: [200] },
        },
      },
      {
        urlPattern: /^https:\/\/raw\.githubusercontent\.com\/PokeAPI\/.*$/i,
        handler: "CacheFirst",
        options: {
          cacheName: "pokeapi-sprites",
          expiration: {
            maxEntries: 300,
            maxAgeSeconds: 604800,
          },
          cacheableResponse: { statuses: [200] },
        },
      },
      {
        urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
          sameOrigin && /\.(?:png|jpg|jpeg|gif|webp|avif|svg|ico)$/i.test(url.pathname),
        handler: "CacheFirst",
        options: {
          cacheName: "static-images-v2",
          expiration: {
            maxEntries: 200,
            maxAgeSeconds: 604800,
          },
          cacheableResponse: { statuses: [200] },
        },
      },
      {
        urlPattern: /\/_next\/static.+\.js$/i,
        handler: "CacheFirst",
        options: {
          // Bump the cache namespace when the app shell changes so a service
          // worker upgraded after a deployment cannot reuse chunks from an
          // older HTML document.
          cacheName: "next-static-js-v2",
          expiration: {
            maxEntries: 100,
            maxAgeSeconds: 31536000,
          },
        },
      },
      {
        urlPattern: /\/_next\/static.+\.css$/i,
        handler: "CacheFirst",
        options: {
          cacheName: "next-static-css-v2",
          expiration: {
            maxEntries: 50,
            maxAgeSeconds: 31536000,
          },
        },
      },
      {
        urlPattern: ({ url }: { url: URL }) => {
          const isSameOrigin = self.location.origin === url.origin;
          if (!isSameOrigin) return false;
          const pathname = url.pathname.replace(/^\/(?:en|fr|es|de|it|ja|ko|zh)(?=\/|$)/i, '') || '/';
          // Localized URLs are rewritten internally, so normalize before
          // excluding APIs and auth pages from the document cache.
          if (/^\/(?:api|auth)(?:\/|$)/i.test(pathname)) return false;
          // Unlisted collection links can be revoked at any time. Never save
          // their HTML in the installed service worker's document cache.
          if (pathname === '/tcg/showcase' || pathname.startsWith('/tcg/showcase/')) return false;
          if (pathname.startsWith("/offline")) return false;
          return pathname.startsWith("/");
        },
        handler: "NetworkFirst",
        options: {
          // Bump the namespace when the page eligibility rules change so
          // entries created by an older worker cannot be reused.
          cacheName: "pages-v5",
          expiration: {
            maxEntries: 50,
            maxAgeSeconds: 86400,
          },
          networkTimeoutSeconds: 10,
        },
      },
    ],
  },
});

// Dev-only connect-src additions (localhost dev server / Agentation).
// Excluded from production to avoid leaking infra details and to enforce
// strict-origin connections.
const devConnectSrc =
  process.env.NODE_ENV === 'development'
    ? ' http://localhost:4747 http://127.0.0.1:4747'
    : '';

// unsafe-eval is required by Webpack HMR in dev; strip it in production.
const scriptSrc =
  process.env.NODE_ENV === 'development'
    ? `'self' 'unsafe-inline' 'unsafe-eval' blob: https://*.posthog.com`
    : `'self' 'unsafe-inline' https://*.posthog.com`;

const csp = [
  "default-src 'self'",
  `script-src ${scriptSrc}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https://raw.githubusercontent.com https://pokeapi.co https://images.scrydex.com https://www.cardtrader.com https://images.pokemontcg.io https://assets.tcgdex.net https://images.tcgdex.net https://tcgplayer-cdn.tcgplayer.com https://tcg.pokemon.com https://mcdn.pokemon.com https://dz3we2x72f7ol.cloudfront.net https://*.googleusercontent.com https://avatars.githubusercontent.com data: blob: https://api.tcgdex.net",
  "font-src 'self' data:",
  "media-src 'self' https://raw.githubusercontent.com",
  `connect-src 'self'${devConnectSrc} https://*.ingest.sentry.io https://*.ingest.de.sentry.io https://*.posthog.com https://pokeapi.co https://graphql.pokeapi.co https://api.tcgdex.net https://raw.githubusercontent.com`,
  "worker-src 'self' blob: data:",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()' },
  { key: 'X-DNS-Prefetch-Control', value: 'on' },
  { key: 'Content-Security-Policy', value: csp },
];

const nextConfig: NextConfig = {
  // Keep fixture authentication and build output separate from an open dev session.
  distDir: process.env.E2E_INVESTMENTS === '1' ? '.next/investments-e2e' : '.next',
  // The workflow supplies the immutable image SHA so open tabs and installed
  // PWAs can recover from version skew after deployment.
  deploymentId: process.env.NEXT_DEPLOYMENT_ID || undefined,
  // The application runs in Docker. Trace from the monorepo root so standalone
  // output includes @primedex/core.
  output: 'standalone',
  outputFileTracingRoot: projectRoot,
  devIndicators: process.env.E2E_INVESTMENTS === '1' ? false : undefined,
  compress: true,
  // Shared domain logic lives in the @primedex/core workspace package.
  transpilePackages: ['@primedex/core'],
  turbopack: {
    root: projectRoot,
  },
  allowedDevOrigins: ['192.168.2.203:3000', 'localhost:3000', 'localhost:4747', '127.0.0.1:4747'],
  experimental: {
    optimizePackageImports: ['framer-motion', '@tanstack/react-query', 'lucide-react', 'recharts', 'sonner', 'cmdk', 'i18next', 'react-i18next'],
    // The Sentry/PWA Webpack wrappers disable Next's default build worker;
    // keep compilation in a separate process to limit the main build process heap.
    webpackBuildWorker: true,
    // Next 16 requires the `critters` module at runtime; package.json aliases it to the maintained Beasties fork.
    optimizeCss: true,
  },
  // The generated Pokémon OG route reads this fallback at runtime. Static
  // public assets are not inferred as filesystem dependencies by that read.
  outputFileTracingIncludes: {
    '/pokemon/[name]/opengraph-image': ['./public/og/lunidex-og.jpg', './public/icon-192.png'],
    '/api/og/**': [
      './public/icon-192.png',
      './public/og/lunidex-og.jpg',
      './public/tcg-showcase/sv03.5-199.webp',
      './public/tcg-showcase/swsh7-215.webp',
      './public/tcg-showcase/sv03.5-200.webp',
    ],
  },
  images: {
    unoptimized: false,
    formats: ['image/webp'],
    deviceSizes: [750, 828, 1080, 1200],
    imageSizes: [16, 32, 48, 64, 96, 128, 256],
    minimumCacheTTL: 2592000,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'raw.githubusercontent.com',
        pathname: '/PokeAPI/**',
      },
      {
        protocol: 'https',
        hostname: 'pokeapi.co',
        pathname: '/media/upload/**',
      },
      {
        protocol: 'https',
        hostname: 'images.scrydex.com',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'www.cardtrader.com',
        pathname: '/uploads/blueprints/image/**',
      },
      {
        protocol: 'https',
        hostname: 'images.pokemontcg.io',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'assets.tcgdex.net',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'images.tcgdex.net',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'tcgplayer-cdn.tcgplayer.com',
        pathname: '/product/**',
      },
      {
        protocol: 'https',
        hostname: 'tcg.pokemon.com',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'mcdn.pokemon.com',
        pathname: '/image/upload/**',
      },
      {
        protocol: 'https',
        hostname: 'dz3we2x72f7ol.cloudfront.net',
        pathname: '/expansions/30th-celebration/**',
      },
    ],
  },
  async rewrites() {
    return {
      // Interception rewrites generated by Next.js follow beforeFiles rules.
      // They match physical paths, so remove the public locale prefix first.
      beforeFiles: [
        {
          // Proxy cannot distinguish an RSC card navigation from a document
          // request after the adapter strips its Flight marker. Use Next's
          // restored `next-url` signal to unprefix the card path so the
          // generated `(.)tcg/cards/[id]` interception rewrite can match.
          source: '/:locale(en|fr|es|de|it|ja|ko|zh)/tcg/cards/:id',
          destination: '/tcg/cards/:id',
          has: [{ type: 'header', key: 'next-url' }],
        },
        {
          source: '/:locale(en|fr|es|de|it|ja|ko|zh)/:path*',
          destination: '/:path*',
          missing: [{ type: 'header', key: 'x-primedex-static-localized-route' }],
        },
      ],
      afterFiles: [
        {
          source: '/opengraph-image',
          destination: '/og/lunidex-og.jpg',
        },
      ],
      fallback: [],
    };
  },
  async redirects() {
    return [
      {
        source: '/:path*',
        has: [
          {
            type: 'host',
            value:
              'www\\.lunidex\\.app',
          },
        ],
        destination: 'https://lunidex.app/:path*',
        permanent: true,
      },
      {
        source: '/pt/:path*',
        destination: '/en/:path*',
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      {
        // Apply security headers to all routes
        source: '/(.*)',
        headers: securityHeaders,
      },
      {
        // A service worker must revalidate on every update check. Otherwise a
        // browser can keep an older worker that still points at removed chunk
        // hashes after a deployment.
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, max-age=0, must-revalidate' },
        ],
      },
      {
        // The worker extension is imported by sw.js and should follow the same
        // update policy when its notification behavior changes.
        source: '/push-worker.js',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, max-age=0, must-revalidate' },
        ],
      },
      {
        // Reset links carry a one-time credential. Never cache these pages or
        // send their URL as a referrer to another resource.
        source: '/auth/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, max-age=0, must-revalidate' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        // Unlisted collection links are read-only, but still reveal owner data.
        // Keep documents and token API responses private and out of indexes.
        source: '/:locale(en|fr|es|de|it|ja|ko|zh)/tcg/showcase/:token',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        source: '/tcg/showcase/:token',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        source: '/api/tcg/showcase/:token',
        headers: [{ key: 'Cache-Control', value: 'private, no-store' }],
      },
      {
        source: '/:locale(en|fr|es|de|it|ja|ko|zh)/api/tcg/showcase/:token',
        headers: [{ key: 'Cache-Control', value: 'private, no-store' }],
      },
      {
        // Auth API responses include session state and must never be served
        // from an intermediary cache after a sign-in or sign-out mutation.
        source: '/api/auth/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, max-age=0, must-revalidate' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        source: '/:locale(en|fr|es|de|it|ja|ko|zh)/api/auth/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, max-age=0, must-revalidate' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        // Localized API URLs are redirected to their unprefixed canonical
        // endpoint by proxy and must not be treated as public pages.
        source: '/:locale(en|fr|es|de|it|ja|ko|zh)/api/:path*',
        headers: [{ key: 'Cache-Control', value: 'private, no-store' }],
      },
      {
        // Localized routes are the public URLs; the proxy rewrites them to the
        // unprefixed App Router path internally.
        source: '/:locale(en|fr|es|de|it|ja|ko|zh)/auth/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, max-age=0, must-revalidate' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        // Cache SVG and image assets (excluding Pokédex thumbs which have explicit rules below)
        source: '/((?!images/pokemon-thumbs/).*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico))',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, stale-while-revalidate=604800',
          },
        ],
      },
      {
        // Cache TCG showcase images longer than generic images
        source: '/tcg-showcase/(.*)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=2592000, stale-while-revalidate=604800',
          },
        ],
      },
      {
        // Cache unversioned Pokédex WebP thumbnails conservatively (only sampled 1..48 exist)
        source: '/images/pokemon-thumbs/:id([1-9]|[1-3][0-9]|4[0-8])-224.webp',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, stale-while-revalidate=604800',
          },
        ],
      },
      {
        // Cache versioned Pokédex WebP thumbnails immutably (only sampled 1..48 exist)
        source: '/images/pokemon-thumbs/:id([1-9]|[1-3][0-9]|4[0-8])-224.webp',
        has: [{ type: 'query', key: 'v' }],
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        // The legacy OG alias has no image extension, so it needs the same
        // cache policy as the static JPEG rewrite destination.
        source: '/opengraph-image',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, stale-while-revalidate=604800',
          },
        ],
      },
      {
        // Cache robots and AI discovery files
        source: '/(robots\\.txt|llms\\.txt|llms-full\\.txt|ai\\.txt)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, s-maxage=86400, max-age=86400, stale-while-revalidate=604800',
          },
        ],
      },
      {
        // Cache font files
        source: '/(.*\\.(?:woff|woff2|ttf|otf))',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
    ];
  },
};

export default withSentryConfig(withPWA(nextConfig), {
  org: process.env.SENTRY_ORG ?? 'teeflo',
  project: process.env.SENTRY_PROJECT ?? 'lunidex',
  authToken: process.env.SENTRY_AUTH_TOKEN,
  telemetry: false,
  silent: !process.env.CI,
  // Upload server maps without widening the client bundle's source-map set;
  // this keeps frequent builds lighter while preserving server-side errors.
  widenClientFileUpload: false,
  sourcemaps: {
    deleteSourcemapsAfterUpload: true,
  },
  webpack: {
    autoInstrumentServerFunctions: true,
    // Keep Sentry for errors and page/server-function traces without tracing
    // every proxy request.
    autoInstrumentMiddleware: false,
    autoInstrumentAppDirectory: true,
  },
  errorHandler: (error) => {
    if (process.env.SENTRY_AUTH_TOKEN) throw error;
    console.warn(`[Sentry] Build integration skipped: ${error.message}`);
  },
});
