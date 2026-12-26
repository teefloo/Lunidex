import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

let brandMarkDataUrlPromise: Promise<string> | null = null;

async function readBrandMarkDataUrl(): Promise<string> {
  try {
    const iconBuffer = await readFile(join(process.cwd(), 'public', 'icon-192.png'));
    return `data:image/png;base64,${iconBuffer.toString('base64')}`;
  } catch {
    return '';
  }
}

/**
 * Loads `public/icon-192.png` once from disk and caches it as a PNG data URI
 * for inline embedding inside Satori OG cards. Returns `''` if unavailable.
 */
export function getOgBrandMarkDataUrl(): Promise<string> {
  if (!brandMarkDataUrlPromise) {
    brandMarkDataUrlPromise = readBrandMarkDataUrl();
  }
  return brandMarkDataUrlPromise;
}
