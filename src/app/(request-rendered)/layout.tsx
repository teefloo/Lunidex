import type { Viewport } from 'next';
import { connection } from 'next/server';
import { cookies, headers } from 'next/headers';
import '../globals.css';
import { getServerLanguage } from '@/lib/server-i18n';
import { isThemePreference, THEME_COOKIE_NAME } from '@/lib/theme';
import { PRODUCT_MEASUREMENT_CONSENT_COOKIE, type ProductMeasurementConsent } from '@/lib/posthog-consent';
import CookieBanner from '@/components/layout/CookieBanner';
import RootLayoutDocument, { buildRootMetadata } from '../root-layout-document';

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F7F5EF' },
    { media: '(prefers-color-scheme: dark)', color: '#151820' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export async function generateMetadata() {
  await connection();
  return buildRootMetadata(await getServerLanguage());
}

export default async function RequestRenderedRootLayout({
  children,
  modal,
}: Readonly<{
  children: React.ReactNode;
  modal: React.ReactNode;
}>) {
  await connection();
  const [requestHeaders, lang, cookieStore] = await Promise.all([
    headers(),
    getServerLanguage(),
    cookies(),
  ]);
  const themeCookie = cookieStore.get(THEME_COOKIE_NAME)?.value;
  const initialTheme = isThemePreference(themeCookie) ? themeCookie : undefined;
  const consentCookie = cookieStore.get(PRODUCT_MEASUREMENT_CONSENT_COOKIE)?.value;
  const initialProductMeasurementConsent: ProductMeasurementConsent = consentCookie === 'granted'
    ? 'granted'
    : consentCookie === 'denied'
      ? 'denied'
      : 'unset';

  return (
    <RootLayoutDocument
      lang={lang}
      requestPathname={requestHeaders.get('x-primedex-pathname') ?? ''}
      modal={modal}
      initialTheme={initialTheme}
      cookieBanner={<CookieBanner initialProductMeasurementConsent={initialProductMeasurementConsent} />}
    >
      {children}
    </RootLayoutDocument>
  );
}
