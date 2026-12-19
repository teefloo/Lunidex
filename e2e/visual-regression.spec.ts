import { expect, test } from '@playwright/test';

const VISUAL_REGRESSION_ENABLED = process.env.E2E_VISUAL_REGRESSION === '1';

const ROUTES = [
  { name: 'home', path: '/fr' },
  { name: 'pokedex', path: '/fr/pokedex' },
  { name: 'pokemon-detail', path: '/fr/pokemon/pikachu' },
  { name: 'tcg-catalog', path: '/fr/tcg' },
  { name: 'tcg-collection', path: '/fr/tcg/collection' },
  { name: 'tcg-wishlist', path: '/fr/tcg/wishlist' },
  { name: 'tcg-deck-builder', path: '/fr/tcg/deck-builder' },
  { name: 'sealed-market', path: '/fr/tcg/sealed/market' },
  { name: 'team-builder', path: '/fr/team' },
  { name: 'type-chart', path: '/fr/types' },
  { name: 'privacy', path: '/fr/privacy' },
  { name: 'faq', path: '/fr/faq' },
] as const;

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800, isMobile: false, hasTouch: false },
  { name: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true },
] as const;

const THEMES = ['light', 'dark'] as const;

const SEEDED_CONSENT_STORAGE_KEY = 'primedex-consent-v2';
const SEEDED_CONSENT_COOKIE_NAME = 'primedex-product-measurement-consent';
const THEME_STORAGE_KEY = 'primedex-theme';
const THEME_COOKIE_NAME = 'primedex-theme';

const SEEDED_CONSENT = JSON.stringify({
  version: 3,
  policyVersion: '2026-09-19',
  chosenAt: '2026-09-19T00:00:00.000Z',
  audiencePerformance: 'denied',
  productMeasurement: 'denied',
});

test.describe('Visual regression suite', () => {
  test.skip(
    !VISUAL_REGRESSION_ENABLED,
    'Set E2E_VISUAL_REGRESSION=1 to run visual regression snapshots.',
  );

  for (const route of ROUTES) {
    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        const snapshotName = `${route.name}-${viewport.name}-${theme}.png`;

        test(`${route.name} (${viewport.name}, ${theme})`, async ({ browser, baseURL }) => {
          const originUrl = new URL(baseURL ?? 'http://127.0.0.1:3000');

          const context = await browser.newContext({
            viewport: { width: viewport.width, height: viewport.height },
            isMobile: viewport.isMobile,
            hasTouch: viewport.hasTouch,
            colorScheme: theme,
            reducedMotion: 'reduce',
          });

          try {
            await context.addCookies([
              {
                name: THEME_COOKIE_NAME,
                value: theme,
                domain: originUrl.hostname,
                path: '/',
                sameSite: 'Lax',
              },
              {
                name: SEEDED_CONSENT_COOKIE_NAME,
                value: 'denied',
                domain: originUrl.hostname,
                path: '/',
                sameSite: 'Lax',
              },
            ]);

            await context.addInitScript(
              ({ consentKey, consentValue, themeKey, themeValue }) => {
                try {
                  window.localStorage.setItem(consentKey, consentValue);
                  window.localStorage.setItem(themeKey, themeValue);
                } catch {
                  // Ignore storage write errors in restricted browsing contexts.
                }
              },
              {
                consentKey: SEEDED_CONSENT_STORAGE_KEY,
                consentValue: SEEDED_CONSENT,
                themeKey: THEME_STORAGE_KEY,
                themeValue: theme,
              },
            );

            const page = await context.newPage();

            await page.goto(route.path, { waitUntil: 'domcontentloaded' });
            await page.waitForLoadState('networkidle').catch(() => {
              // Some pages keep background connections open; proceed once fonts settle.
            });
            await page.evaluate(async (activeTheme) => {
              document.documentElement.classList.toggle('dark', activeTheme === 'dark');
              document.documentElement.style.colorScheme = activeTheme;
              await document.fonts.ready;
              await new Promise<void>((resolve) => {
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
              });
            }, theme);

            await expect(page).toHaveScreenshot(snapshotName, {
              animations: 'disabled',
              fullPage: false,
              maxDiffPixelRatio: 0.02,
            });
          } finally {
            await context.close();
          }
        });
      }
    }
  }
});
