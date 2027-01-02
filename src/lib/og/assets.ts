import { readFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import sharp from 'sharp';
import { runOgSharpTask } from './sharp-queue';
import { getTrustedOgImageUrl, isTrustedOgFontUrl } from './trusted-hosts';

export { getTrustedOgImageUrl, isTrustedOgFontUrl };

const MAX_OG_IMAGE_BYTES = 4 * 1024 * 1024;
const OG_IMAGE_FETCH_TIMEOUT_MS = 4000;

type DetectedOgMimeType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/avif';

const pendingOgImageLoads = new Map<string, Promise<string>>();

function detectOgImageMimeType(
  contentType: string | null,
  data: Uint8Array,
): DetectedOgMimeType | null {
  const isPng = data.length >= 8
    && data[0] === 0x89
    && data[1] === 0x50
    && data[2] === 0x4e
    && data[3] === 0x47
    && data[4] === 0x0d
    && data[5] === 0x0a
    && data[6] === 0x1a
    && data[7] === 0x0a;
  if (isPng) return 'image/png';

  const isJpeg = data.length >= 3
    && data[0] === 0xff
    && data[1] === 0xd8
    && data[2] === 0xff;
  if (isJpeg) return 'image/jpeg';

  // WebP: RIFF....WEBP
  const isWebp = data.length >= 12
    && data[0] === 0x52
    && data[1] === 0x49
    && data[2] === 0x46
    && data[3] === 0x46
    && data[8] === 0x57
    && data[9] === 0x45
    && data[10] === 0x42
    && data[11] === 0x50;
  if (isWebp) return 'image/webp';

  // AVIF: ISO BMFF ftyp box with brand avif/avis
  if (
    data.length >= 12
    && data[4] === 0x66
    && data[5] === 0x74
    && data[6] === 0x79
    && data[7] === 0x70
  ) {
    const brand = String.fromCharCode(data[8], data[9], data[10], data[11]);
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
  }

  const normalizedContentType = contentType?.split(';', 1)[0]?.trim().toLowerCase();
  if (
    normalizedContentType === 'image/png'
    || normalizedContentType === 'image/jpeg'
    || normalizedContentType === 'image/webp'
    || normalizedContentType === 'image/avif'
  ) {
    return normalizedContentType;
  }
  return null;
}

function encodeBase64(data: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < data.length; offset += chunkSize) {
    binary += String.fromCharCode(...data.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function toSatoriDataUrl(
  contentType: string | null,
  data: Uint8Array,
): Promise<string> {
  const mimeType = detectOgImageMimeType(contentType, data);
  if (!mimeType) return '';

  if (mimeType === 'image/webp' || mimeType === 'image/avif') {
    try {
      const pngBuffer = await runOgSharpTask(() => sharp(data).png().toBuffer());
      if (pngBuffer.length === 0 || pngBuffer.length > MAX_OG_IMAGE_BYTES) return '';
      return `data:image/png;base64,${pngBuffer.toString('base64')}`;
    } catch {
      return '';
    }
  }

  return `data:${mimeType};base64,${encodeBase64(data)}`;
}

async function fetchOgImageDataUrl(url: string): Promise<string> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), OG_IMAGE_FETCH_TIMEOUT_MS);

  try {
    const headers: Record<string, string> = {
      Accept: 'image/png,image/jpeg,image/webp,image/avif;q=0.9,*/*;q=0.1',
    };
    if (new URL(url).hostname.toLowerCase() === 'product-images.s3.cardmarket.com') {
      headers.Referer = 'https://www.cardmarket.com/';
    }
    const response = await fetch(url, {
      headers,
      signal: controller.signal,
    });
    if (!response.ok) return '';

    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_OG_IMAGE_BYTES) return '';

    const data = new Uint8Array(await response.arrayBuffer());
    if (data.length === 0 || data.length > MAX_OG_IMAGE_BYTES) return '';

    return await toSatoriDataUrl(response.headers.get('content-type'), data);
  } catch {
    return '';
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Safely reads a local asset under `public/` and encodes it as a PNG/JPEG data
 * URL suitable for Satori, avoiding self-fetching over HTTP during OG renders.
 */
export async function loadLocalPublicImageDataUrl(publicPath: string): Promise<string> {
  if (!publicPath.startsWith('/') || publicPath.startsWith('//') || publicPath.includes('\0')) {
    return '';
  }

  const normalizedPath = publicPath.split(/[?#]/, 1)[0] ?? '';
  if (!normalizedPath || normalizedPath.split('/').includes('..')) {
    return '';
  }

  const publicRoot = resolve(join(process.cwd(), 'public'));
  const resolvedPath = resolve(publicRoot, normalizedPath.slice(1));
  if (!resolvedPath.startsWith(`${publicRoot}${sep}`)) {
    return '';
  }

  try {
    const fileBuffer = await readFile(resolvedPath);
    if (fileBuffer.length === 0 || fileBuffer.length > MAX_OG_IMAGE_BYTES) return '';
    return await toSatoriDataUrl(null, fileBuffer);
  } catch {
    return '';
  }
}

/**
 * Convert a trusted remote or local public image into a self-describing
 * PNG/JPEG data URL. `next/og` can reject an otherwise valid remote asset when
 * its upstream MIME type is missing or WebP/AVIF; embedding validated bytes
 * makes that failure a local fallback instead of a 500 response.
 */
export async function loadTrustedOgImageDataUrl(value: string | null | undefined): Promise<string> {
  const trustedUrl = getTrustedOgImageUrl(value);
  if (!trustedUrl) return '';
  if (trustedUrl.startsWith('/')) {
    return loadLocalPublicImageDataUrl(trustedUrl);
  }

  const pending = pendingOgImageLoads.get(trustedUrl);
  if (pending) return pending;

  const request = fetchOgImageDataUrl(trustedUrl);
  pendingOgImageLoads.set(trustedUrl, request);
  try {
    return await request;
  } finally {
    if (pendingOgImageLoads.get(trustedUrl) === request) {
      pendingOgImageLoads.delete(trustedUrl);
    }
  }
}

/** Try resilient image candidates until one can be decoded by `next/og`. */
export async function loadFirstTrustedOgImageDataUrl(
  values: readonly (string | null | undefined)[],
): Promise<string> {
  for (const value of values) {
    const loaded = await loadTrustedOgImageDataUrl(value);
    if (loaded) return loaded;
  }
  return '';
}
