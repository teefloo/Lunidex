// Workbox sees webpack asset names (`static/chunks/...`), while the generated
// manifest exposes their public URLs (`/_next/static/chunks/...`). Match both.
// Next's request-rendered route group is part of the asset path for these
// parallel-route chunks, but it does not change the modal chunk's purpose.
export const NEXT_MODAL_ROUTE_CHUNK_EXCLUDE_PATTERN =
  /(?:^|\/)(?:_next\/)?static\/chunks\/app\/(?:(?:\(request-rendered\)|%28request-rendered%29)\/)?@modal\//i;
