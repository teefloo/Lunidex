import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  getTrustedOgImageUrl,
  loadLocalPublicImageDataUrl,
  loadTrustedOgImageDataUrl,
} from './assets';

const PNG_SIGNATURE = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

describe('OG image assets', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('embeds a valid image even when the upstream MIME type is unknown', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(PNG_SIGNATURE, {
      status: 200,
      headers: { 'content-type': 'application/octet-stream' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await loadTrustedOgImageDataUrl('https://assets.tcgdex.net/en/sm/sm9/36/high.png');

    expect(result).toMatch(/^data:image\/png;base64,/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not fetch untrusted image hosts', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(loadTrustedOgImageDataUrl('https://example.com/image.png')).resolves.toBe('');

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('allows sealed-market image hosts and rejects untrusted hosts', () => {
    expect(getTrustedOgImageUrl('https://www.cardtrader.com/uploads/sealed.jpg'))
      .toBe('https://www.cardtrader.com/uploads/sealed.jpg');
    expect(getTrustedOgImageUrl('https://product-images.s3.cardmarket.com/51/ETB/12345.jpg'))
      .toBe('https://product-images.s3.cardmarket.com/51/ETB/12345.jpg');
    expect(getTrustedOgImageUrl('https://example.com/sealed.jpg')).toBe('');
  });

  it('transcodes WebP images to PNG data URLs via sharp', async () => {
    const webpBuffer = await sharp({
      create: {
        width: 2,
        height: 2,
        channels: 4,
        background: { r: 220, g: 38, b: 38, alpha: 1 },
      },
    })
      .webp()
      .toBuffer();

    const fetchMock = vi.fn().mockResolvedValue(new Response(new Uint8Array(webpBuffer), {
      status: 200,
      headers: { 'content-type': 'image/webp' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await loadTrustedOgImageDataUrl('https://www.cardtrader.com/uploads/test-transcode.webp');

    expect(result).toMatch(/^data:image\/png;base64,/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends the Cardmarket Referer header for Cardmarket S3 product images', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(PNG_SIGNATURE, {
      status: 200,
      headers: { 'content-type': 'image/png' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const url = 'https://product-images.s3.cardmarket.com/52/895574/895574.png';
    const result = await loadTrustedOgImageDataUrl(url);

    expect(result).toMatch(/^data:image\/png;base64,/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      url,
      expect.objectContaining({
        headers: expect.objectContaining({
          Referer: 'https://www.cardmarket.com/',
        }),
      }),
    );
  });

  it('rejects path traversal and loads a real public asset safely', async () => {
    await expect(loadLocalPublicImageDataUrl('/../package.json')).resolves.toBe('');
    await expect(loadLocalPublicImageDataUrl('//evil.com/x.png')).resolves.toBe('');
    await expect(loadLocalPublicImageDataUrl('/icon-192.png\0.txt')).resolves.toBe('');

    const iconDataUrl = await loadLocalPublicImageDataUrl('/icon-192.png');
    expect(iconDataUrl).toMatch(/^data:image\/png;base64,/);
  });
});
