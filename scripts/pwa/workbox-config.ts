// Workbox sees webpack asset names (`static/chunks/...`), while the generated
// manifest exposes their public URLs (`/_next/static/chunks/...`). Match both.
// Next's request-rendered route group is part of the asset path for these
// parallel-route chunks, but it does not change the modal chunk's purpose.
export const NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN =
  /(?:^|\/)(?:_next\/)?static\/chunks\/app\/(?:(?:\(request-rendered\)|%28request-rendered%29)\/)?@modal\//i;

export const API_AND_AUTH_NETWORK_ONLY_PATTERN = /^\/(?:api|auth)(?:\/|$)/i;

const LOCALE_PREFIX_PATTERN = /^\/(?:en|fr|es|de|it|ja|ko|zh)(?=\/|$)/i;

export function normalizeLocalizedPwaPathname(pathname: string): string {
  return pathname.replace(LOCALE_PREFIX_PATTERN, '') || '/';
}

/** Matches same-origin API and auth routes that must always bypass Workbox caches. */
export function isSameOriginApiOrAuthPath(pathname: string): boolean {
  const normalized = normalizeLocalizedPwaPathname(pathname);
  return API_AND_AUTH_NETWORK_ONLY_PATTERN.test(normalized);
}

/** Matches same-origin document routes eligible for the `pages-v4` runtime cache. */
export function isEligiblePageDocumentPath(pathname: string): boolean {
  const normalized = normalizeLocalizedPwaPathname(pathname);
  if (API_AND_AUTH_NETWORK_ONLY_PATTERN.test(normalized)) return false;
  if (normalized === '/tcg/showcase' || normalized.startsWith('/tcg/showcase/')) return false;
  if (normalized.startsWith('/offline')) return false;
  return normalized.startsWith('/');
}
