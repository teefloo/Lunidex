import type { Metadata } from 'next';
import { getServerT, getServerLanguage } from '@/lib/server-i18n';
import { SITE_URL } from '@/lib/site';
import { buildBreadcrumbJsonLd, buildPageOgImageUrl, buildSocialMetadata, buildSubpathLanguages } from '@/lib/seo';
import { serializeJsonLd } from '@/lib/json-ld';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  const lang = await getServerLanguage();
  const title = t('meta.types_title');
  const description = t('meta.types_description');
  return {
    title,
    description,
    alternates: {
      canonical: `/${lang}/types`,
      languages: buildSubpathLanguages('/types'),
    },
    ...buildSocialMetadata({
      lang,
      path: `/${lang}/types`,
      title,
      description,
      image: buildPageOgImageUrl({ variant: 'tool', title, subtitle: description, lang }),
    }),
  };
}

export default async function TypesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const baseUrl = SITE_URL;
  const lang = await getServerLanguage();
  const t = await getServerT();
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: 'Lunidex', path: '/' },
    { name: 'Type Chart', path: '/types' },
  ], lang);
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: serializeJsonLd({
            '@context': 'https://schema.org',
            '@type': 'WebApplication',
            name: t('meta.types_title'),
            applicationCategory: 'GameApplication',
            operatingSystem: 'All',
            description: t('meta.types_description'),
            url: `${baseUrl}/${lang}/types`,
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
            isAccessibleForFree: true,
          }),
        }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }}
      />
      {children}
    </>
  );
}
