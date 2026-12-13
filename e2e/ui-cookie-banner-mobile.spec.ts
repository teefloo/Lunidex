import { expect, test, type Page } from '@playwright/test';
import de from '../src/lib/i18n/de';
import en from '../src/lib/i18n/en';
import es from '../src/lib/i18n/es';
import fr from '../src/lib/i18n/fr';
import itBundle from '../src/lib/i18n/it';
import ja from '../src/lib/i18n/ja';
import ko from '../src/lib/i18n/ko';
import zh from '../src/lib/i18n/zh';

const bundles = {
  en: en.translation,
  fr: fr.translation,
  es: es.translation,
  de: de.translation,
  it: itBundle.translation,
  ja: ja.translation,
  ko: ko.translation,
  zh: zh.translation,
} as const;

type Locale = keyof typeof bundles;

async function blockExternalRequests(page: Page) {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1') {
      return route.continue();
    }
    return route.abort();
  });
}

function rectsOverlap(
  a: { left: number; right: number; top: number; bottom: number },
  b: { left: number; right: number; top: number; bottom: number },
): boolean {
  return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
}

test.describe('UI-001 mobile cookie consent banner', () => {
  for (const width of [320, 375, 390, 414] as const) {
    for (const theme of ['light', 'dark'] as const) {
      test(`first visit at ${width}px (${theme}) keeps primary actions unobstructed and banner text unclipped`, async ({ browser }) => {
        const context = await browser.newContext({
          viewport: { width, height: 844 },
          hasTouch: true,
          isMobile: true,
        });
        const page = await context.newPage();
        await blockExternalRequests(page);

        try {
          await page.goto('/fr/tcg/start', { waitUntil: 'domcontentloaded' });
          await page.evaluate((activeTheme) => {
            document.documentElement.classList.toggle('dark', activeTheme === 'dark');
          }, theme);

          const bannerPanel = page.locator('.cookie-consent-banner .glass-panel');
          const bottomNav = page.locator('.primary-bottom-nav');
          const searchCardsLink = page.getByRole('link', {
            name: bundles.fr.tcg.activation.search_cards_instead,
          });
          const policyLink = bannerPanel.locator('a[href="/fr/cookies"]');
          const description = page.locator('#cookie-consent-description');
          const disclaimer = page.locator('#cookie-consent-disclaimer');

          await expect(bannerPanel).toBeVisible();
          await expect(bottomNav).toBeVisible();
          await expect(searchCardsLink).toBeVisible();
          await expect(policyLink).toBeVisible();
          await expect(description).toBeVisible();
          await expect(disclaimer).toBeVisible();

          const bannerBox = await bannerPanel.boundingBox();
          const navBox = await bottomNav.boundingBox();
          const searchBox = await searchCardsLink.boundingBox();
          const policyBox = await policyLink.boundingBox();

          expect(bannerBox).not.toBeNull();
          expect(navBox).not.toBeNull();
          expect(searchBox).not.toBeNull();
          expect(policyBox).not.toBeNull();

          const bRect = {
            left: bannerBox!.x,
            right: bannerBox!.x + bannerBox!.width,
            top: bannerBox!.y,
            bottom: bannerBox!.y + bannerBox!.height,
          };
          const nRect = {
            left: navBox!.x,
            right: navBox!.x + navBox!.width,
            top: navBox!.y,
            bottom: navBox!.y + navBox!.height,
          };
          const sRect = {
            left: searchBox!.x,
            right: searchBox!.x + searchBox!.width,
            top: searchBox!.y,
            bottom: searchBox!.y + searchBox!.height,
          };

          expect(rectsOverlap(bRect, sRect), `${width}px ${theme}: banner must not overlap search cards CTA`).toBe(false);
          expect(rectsOverlap(bRect, nRect), `${width}px ${theme}: banner must not overlap bottom nav`).toBe(false);
          expect(policyBox!.height, 'policy link touch height').toBeGreaterThanOrEqual(44);
          expect(policyBox!.width, 'policy link touch width').toBeGreaterThanOrEqual(44);

          const layoutCheck = await page.evaluate(() => {
            const desc = document.querySelector('#cookie-consent-description');
            const disc = document.querySelector('#cookie-consent-disclaimer');
            const discStyle = disc ? getComputedStyle(disc) : null;
            return {
              descClipped: desc ? desc.scrollHeight > desc.clientHeight + 1 : true,
              discSrOnly: discStyle ? discStyle.position === 'absolute' && discStyle.width === '1px' : true,
              overflowX: document.documentElement.scrollWidth > window.innerWidth,
            };
          });

          expect(layoutCheck.descClipped).toBe(false);
          expect(layoutCheck.discSrOnly).toBe(false);
          expect(layoutCheck.overflowX).toBe(false);

          await searchCardsLink.click({ trial: true });
        } finally {
          await context.close();
        }
      });
    }
  }

  for (const locale of Object.keys(bundles) as Locale[]) {
    test(`renders all 3 choices and visible policy link cleanly in ${locale} at 375px`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: 375, height: 844 },
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();
      await blockExternalRequests(page);

      try {
        await page.goto(`/${locale}/tcg/start`, { waitUntil: 'domcontentloaded' });
        const banner = page.locator('.cookie-consent-banner');
        await expect(banner).toBeVisible();

        const messages = bundles[locale].legal.banner;
        await expect(banner.getByRole('button', { name: messages.reject })).toBeVisible();
        await expect(banner.getByRole('button', { name: messages.accept })).toBeVisible();
        await expect(banner.getByRole('link', { name: messages.policy_link })).toBeVisible();

        const buttons = banner.locator('button');
        await expect(buttons).toHaveCount(3);
        await buttons.nth(1).click();
        await expect(banner.locator('input[type="checkbox"]')).toHaveCount(2);

        const hasOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        );
        expect(hasOverflow).toBe(false);
      } finally {
        await context.close();
      }
    });
  }
});
