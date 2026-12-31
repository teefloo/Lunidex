import { expect, test, type Page } from '@playwright/test';
import {
  PRODUCT_CONSENT_POLICY_VERSION,
  PRODUCT_CONSENT_VERSION,
  PRODUCT_MEASUREMENT_CONSENT_STORAGE_KEY,
} from '../src/lib/posthog-consent';

const SEALED_HOME = '/fr/tcg/sealed';
const MOBILE_320 = {
  viewport: { width: 320, height: 568 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  locale: 'fr-FR',
} as const;

async function assertNoHorizontalOverflow(page: Page, contextLabel: string) {
  const viewport = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    overflowingElements: Array.from(document.body.querySelectorAll<HTMLElement>('*'))
      .map((element) => {
        const bounds = element.getBoundingClientRect();
        return {
          tag: element.tagName.toLowerCase(),
          className: element.getAttribute('class') ?? '',
          width: Math.round(bounds.width),
          right: Math.round(bounds.right),
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        };
      })
      .filter((element) => element.width > 0 && element.right > document.documentElement.clientWidth + 1)
      .sort((left, right) => right.right - left.right)
      .slice(0, 12),
  }));
  expect(
    viewport.scrollWidth,
    `${contextLabel} should not cause horizontal page overflow; viewport=${viewport.width}px, overflowingElements=${JSON.stringify(viewport.overflowingElements)}`,
  ).toBeLessThanOrEqual(viewport.width);
}

async function gotoWithRejectedConsent(page: Page, path: string) {
  await page.addInitScript(
    ({ storageKey, version, policyVersion }) => {
      window.localStorage.setItem(storageKey, JSON.stringify({
        version,
        policyVersion,
        chosenAt: new Date().toISOString(),
        audiencePerformance: 'denied',
        productMeasurement: 'denied',
      }));
    },
    {
      storageKey: PRODUCT_MEASUREMENT_CONSENT_STORAGE_KEY,
      version: PRODUCT_CONSENT_VERSION,
      policyVersion: PRODUCT_CONSENT_POLICY_VERSION,
    },
  );
  await page.goto(path, { waitUntil: 'networkidle' });
}

const SEALED_PORTFOLIO_VIEWS: ReadonlyArray<{
  name: string;
  path: string;
  heading: string;
  menu?: 'Rapports' | 'Outils';
}> = [
  { name: 'Mes produits scellés', path: `${SEALED_HOME}/collection`, heading: 'Mes produits scellés' },
  { name: 'Journal', path: `${SEALED_HOME}/journal`, heading: 'Journal' },
  { name: 'Ventes', path: `${SEALED_HOME}/sales`, heading: 'Ventes', menu: 'Rapports' },
  { name: 'Cashflow', path: `${SEALED_HOME}/cashflow`, heading: 'Cashflow', menu: 'Rapports' },
  { name: 'Analyses', path: `${SEALED_HOME}/analytics`, heading: 'Analyses', menu: 'Rapports' },
  { name: 'Référentiel scellés', path: `${SEALED_HOME}/catalogue`, heading: 'Référentiel scellés', menu: 'Outils' },
  { name: 'Sources', path: `${SEALED_HOME}/sources`, heading: 'Sources', menu: 'Outils' },
];

for (const view of SEALED_PORTFOLIO_VIEWS) {
  test(`sealed portfolio view "${view.name}" preserves 320px layout and browser history`, async ({ browser }) => {
    const context = await browser.newContext(MOBILE_320);
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await gotoWithRejectedConsent(page, SEALED_HOME);
    await expect(page.locator('main h1')).toHaveText('Vue d’ensemble');

    const navigation = page.getByRole('navigation', { name: 'Portefeuille scellés' });
    if (view.menu) {
      const disclosure = navigation.locator('details').filter({ hasText: view.menu });
      if (!(await disclosure.evaluate((element) => (element as HTMLDetailsElement).open))) {
        await disclosure.locator('summary').tap();
      }
    }

    const link = navigation.getByRole('link', { name: view.name, exact: true });
    const bounds = await link.boundingBox();
    expect(bounds?.height, `${view.name} should be a touch-sized target`).toBeGreaterThanOrEqual(44);
    await link.tap();
    await page.waitForURL(`**${view.path}`);
    await expect(page.locator('main h1')).toHaveText(view.heading);
    await expect(navigation.locator('details[open]'), `${view.path} should close the subnavigation menu after navigation`).toHaveCount(0);
    await assertNoHorizontalOverflow(page, view.path);

    await page.goBack();
    await page.waitForURL(`**${SEALED_HOME}`);
    await expect(page.locator('main h1')).toHaveText('Vue d’ensemble');

    await page.goForward();
    await page.waitForURL(`**${view.path}`);
    await expect(page.locator('main h1')).toHaveText(view.heading);

    await page.goBack();
    await page.waitForURL(`**${SEALED_HOME}`);
    await expect(page.locator('main h1')).toHaveText('Vue d’ensemble');

    expect(await context.pages()).toHaveLength(1);
    expect(pageErrors).toEqual([]);
    await context.close();
  });
}

test('sealed market view "Marché des scellés" preserves 320px layout and browser history', async ({ browser }) => {
  const context = await browser.newContext(MOBILE_320);
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await gotoWithRejectedConsent(page, '/fr/tcg');
  const localNav = page.locator('nav.tcg-local-navigation');
  const marketLink = localNav.getByRole('link', { name: 'Marché des scellés', exact: true });
  const bounds = await marketLink.boundingBox();
  expect(bounds?.height, 'Marché des scellés should be a touch-sized target').toBeGreaterThanOrEqual(44);
  await marketLink.tap();
  await page.waitForURL((url) => url.pathname === `${SEALED_HOME}/market`);
  await expect.poll(() => new URL(page.url()).searchParams.get('tcgLang')).toBe('en');
  await expect(page.locator('main h1')).toHaveText('Marché des produits scellés');
  await assertNoHorizontalOverflow(page, `${SEALED_HOME}/market`);

  await page.goBack();
  await page.waitForURL('**/fr/tcg');
  await page.goForward();
  await page.waitForURL((url) => url.pathname === `${SEALED_HOME}/market`);
  await expect.poll(() => new URL(page.url()).searchParams.get('tcgLang')).toBe('en');
  await expect(page.locator('main h1')).toHaveText('Marché des produits scellés');

  expect(await context.pages()).toHaveLength(1);
  expect(pageErrors).toEqual([]);
  await context.close();
});

test('sealed subview returns to "Vue d’ensemble" at 320px and preserves history', async ({ browser }) => {
  const context = await browser.newContext(MOBILE_320);
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await gotoWithRejectedConsent(page, `${SEALED_HOME}/journal`);
  await expect(page.locator('main h1')).toHaveText('Journal');

  const dashboardLink = page.getByRole('navigation', { name: 'Portefeuille scellés' })
    .getByRole('link', { name: 'Vue d’ensemble', exact: true });
  expect((await dashboardLink.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await dashboardLink.tap();
  await page.waitForURL(`**${SEALED_HOME}`);
  await expect(page.locator('main h1')).toHaveText('Vue d’ensemble');
  await assertNoHorizontalOverflow(page, SEALED_HOME);

  await page.goBack();
  await page.waitForURL(`**${SEALED_HOME}/journal`);
  await expect(page.locator('main h1')).toHaveText('Journal');

  expect(pageErrors).toEqual([]);
  await context.close();
});

test('collection and catalogue links preserve the locale and TCG language', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 375, height: 667 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'fr-FR',
  });
  const page = await context.newPage();

  await gotoWithRejectedConsent(page, '/fr/tcg/collection?tcgLang=ja');
  const collectionNav = page.locator('nav.tcg-local-navigation');
  const portfolioLink = collectionNav.getByRole('link', { name: 'Portefeuille scellés', exact: true });
  expect((await portfolioLink.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await portfolioLink.tap();
  await page.waitForURL('**/fr/tcg/sealed?tcgLang=ja');
  await expect(page.locator('main h1')).toHaveText('Vue d’ensemble');
  await page.goBack();
  await page.waitForURL('**/fr/tcg/collection?tcgLang=ja');
  await page.goForward();
  await page.waitForURL('**/fr/tcg/sealed?tcgLang=ja');

  await page.goto('/fr/tcg?tcgLang=ja', { waitUntil: 'networkidle' });
  const catalogueNav = page.locator('nav.tcg-local-navigation');
  const marketLink = catalogueNav.getByRole('link', { name: 'Marché des scellés', exact: true });
  expect((await marketLink.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await marketLink.tap();
  await page.waitForURL('**/fr/tcg/sealed/market?tcgLang=ja');
  await expect(page.locator('main h1')).toHaveText('Marché des produits scellés');
  await page.goBack();
  await page.waitForURL('**/fr/tcg?tcgLang=ja');

  await assertNoHorizontalOverflow(page, '/fr/tcg?tcgLang=ja');
  await context.close();
});

for (const viewport of [
  { name: '375 × 667', width: 375, height: 667 },
  { name: '390 × 844', width: 390, height: 844 },
  { name: '412 × 915', width: 412, height: 915 },
  { name: '844 × 390 landscape', width: 844, height: 390 },
]) {
  test(`sealed entry, menu navigation, and browser back work at ${viewport.name}`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: 'fr-FR',
    });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await gotoWithRejectedConsent(page, '/fr/tcg');
    await page.getByRole('button', { name: 'Ouvrir le menu', exact: true }).tap();
    const menu = page.getByRole('dialog', { name: 'Navigation principale' });
    await expect(menu).toBeVisible();
    await menu.getByRole('link', { name: 'Portefeuille scellés', exact: true }).tap();
    await page.waitForURL(`**${SEALED_HOME}`);
    await expect(menu).toBeHidden();
    await expect(page.locator('main h1')).toHaveText('Vue d’ensemble');

    await page.getByRole('navigation', { name: 'Portefeuille scellés' })
      .getByRole('link', { name: 'Journal', exact: true }).tap();
    await page.waitForURL(`**${SEALED_HOME}/journal`);
    await expect(page.locator('main h1')).toHaveText('Journal');
    await page.goBack();
    await page.waitForURL(`**${SEALED_HOME}`);
    await expect(page.locator('main h1')).toHaveText('Vue d’ensemble');
    await page.goForward();
    await page.waitForURL(`**${SEALED_HOME}/journal`);

    await assertNoHorizontalOverflow(page, `${viewport.name} ${SEALED_HOME}/journal`);
    expect(pageErrors).toEqual([]);
    await context.close();
  });
}

for (const width of [768, 1024, 1440]) {
  test(`shared navigation fits and closes at ${width}px`, async ({ browser }) => {
    const mobile = width < 1024;
    const height = width === 768 ? 1024 : 900;
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
      isMobile: mobile,
      hasTouch: mobile,
      locale: 'fr-FR',
    });
    const page = await context.newPage();
    await gotoWithRejectedConsent(page, '/fr/pokedex');

    if (mobile) {
      const trigger = page.getByRole('button', { name: 'Ouvrir le menu', exact: true });
      await trigger.tap();
      const menu = page.getByRole('dialog', { name: 'Navigation principale' });
      await expect(menu).toBeVisible();
      const bounds = await menu.boundingBox();
      expect(bounds?.x).toBeGreaterThanOrEqual(0);
      expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      await expect(trigger).toBeFocused();
      expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
    } else {
      const disclosure = page.locator('.site-header-more');
      const trigger = disclosure.locator('.site-header-more-trigger');
      await trigger.click();
      const menu = disclosure.locator('.site-header-more-menu');
      await expect(menu).toBeVisible();
      const bounds = await menu.boundingBox();
      expect(bounds?.x).toBeGreaterThanOrEqual(0);
      expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(width);
      await page.keyboard.press('Escape');
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expect(trigger).toBeFocused();
    }

    await context.close();
  });
}
