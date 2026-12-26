export const PUBLIC_OG_CACHE_HEADERS = {
  // Reuse generated OG previews for an hour in browsers and a day at the CDN
  // while refreshing stale entries in the background.
  'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
  // Generic CDN directive for downstream image caches.
  'CDN-Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800',
};
