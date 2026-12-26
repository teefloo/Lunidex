import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildPageOgImageUrl, buildSubpathLanguages } from '@/lib/seo';

const mocks = vi.hoisted(() => ({ language: 'fr' }));

vi.mock('@/lib/server-i18n', () => ({
  getServerLanguage: async () => mocks.language,
  getServerT: async () => (key: string) => key,
}));
vi.mock('@/components/tcg/TCGCollectionShowcasePage', () => ({
  TCGCollectionShowcasePage: () => null,
}));

import { generateMetadata } from './page';

describe('TCG collection showcase metadata', () => {
  beforeEach(() => {
    mocks.language = 'fr';
  });

  it('uses the requested locale and the same public showcase path for alternates', async () => {
    const token = 'A'.repeat(43);
    const path = `/tcg/showcase/${token}`;
    const expectedImageUrl = buildPageOgImageUrl({
      variant: 'collection',
      title: 'tcg.custom_collections.showcase_title',
      subtitle: 'tcg.custom_collections.share_description',
      lang: 'fr',
    });
    const metadata = await generateMetadata({ params: Promise.resolve({ token }) });

    expect(metadata.alternates).toEqual({
      canonical: `/fr${path}`,
      languages: buildSubpathLanguages(path),
    });
    expect(metadata.openGraph).toMatchObject({
      url: `https://lunidex.app/fr${path}`,
      images: [
        {
          url: expectedImageUrl,
          width: 1200,
          height: 630,
          alt: 'tcg.custom_collections.showcase_title',
        },
      ],
    });
    expect(metadata.twitter).toMatchObject({
      card: 'summary_large_image',
      images: [
        {
          url: expectedImageUrl,
          alt: 'tcg.custom_collections.showcase_title',
        },
      ],
    });
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
  });
});
