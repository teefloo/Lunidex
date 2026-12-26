import { expect, test } from '@playwright/test';
import de from '../src/lib/i18n/de';
import en from '../src/lib/i18n/en';
import es from '../src/lib/i18n/es';
import fr from '../src/lib/i18n/fr';
import it from '../src/lib/i18n/it';
import ja from '../src/lib/i18n/ja';
import ko from '../src/lib/i18n/ko';
import zh from '../src/lib/i18n/zh';

type CardLanguageMessages = {
  tcg: {
    activation: {
      card_language_help: string;
      use_suggested_card_language: string;
    };
  };
};

const cardLanguageMessages = {
  en: en.translation as CardLanguageMessages,
  fr: fr.translation as CardLanguageMessages,
  es: es.translation as CardLanguageMessages,
  de: de.translation as CardLanguageMessages,
  it: it.translation as CardLanguageMessages,
  ja: ja.translation as CardLanguageMessages,
  ko: ko.translation as CardLanguageMessages,
  zh: zh.translation as CardLanguageMessages,
};

const interfaceLocaleSettings = {
  en: { browserLocale: 'en-US', suggestedCardLanguage: 'en' },
  fr: { browserLocale: 'fr-FR', suggestedCardLanguage: 'fr' },
  es: { browserLocale: 'es-ES', suggestedCardLanguage: 'es' },
  de: { browserLocale: 'de-DE', suggestedCardLanguage: 'de' },
  it: { browserLocale: 'it-IT', suggestedCardLanguage: 'it' },
  ja: { browserLocale: 'ja-JP', suggestedCardLanguage: 'ja' },
  ko: { browserLocale: 'ko-KR', suggestedCardLanguage: 'ko' },
  zh: { browserLocale: 'zh-CN', suggestedCardLanguage: 'zh-cn' },
} as const;

type InterfaceLocale = keyof typeof interfaceLocaleSettings;

test('the French checklist suggests French card data without changing it until chosen', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'fr-FR',
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();

  await page.goto('/fr/tcg/start?source=initial&campaign=initial#checklist', { waitUntil: 'domcontentloaded' });
  const language = page.getByRole('combobox', { name: 'Langue des cartes' });
  const suggestion = page.getByTestId('tcg-card-language-suggestion');

  await expect(language).toBeVisible();
  await expect(language).toHaveValue('en');
  await expect(language).toHaveAttribute('aria-describedby', 'tcg-card-language-help');
  await expect(page.getByText('Ce réglage change la langue des cartes et des noms de séries, pas celle de l’interface Lunidex.')).toBeVisible();
  await expect(suggestion).toContainText('français');
  expect(new URL(page.url()).searchParams.has('tcgLang')).toBe(false);

  let releasePendingNavigation = (): void => {};
  let serverNavigationRequested = false;
  const pendingNavigation = new Promise<void>((resolve) => {
    releasePendingNavigation = resolve;
  });
  await page.route('**/fr/tcg/start**', async (route) => {
    const requestUrl = new URL(route.request().url());
    if (route.request().resourceType() === 'fetch' && requestUrl.searchParams.get('tcgLang') === 'fr') {
      serverNavigationRequested = true;
      await pendingNavigation;
    }
    await route.continue();
  });

  try {
    const frenchSetsRequest = page.waitForRequest((request) => {
      const requestUrl = new URL(request.url());
      return requestUrl.pathname === '/api/tcg/sets' && requestUrl.searchParams.get('tcgLang') === 'fr';
    }, { timeout: 10_000 });
    await suggestion.evaluate((element) => {
      const currentUrl = new URL(window.location.href);
      currentUrl.searchParams.set('source', 'checkout');
      currentUrl.searchParams.set('campaign', 'latest');
      currentUrl.searchParams.set('utm_content', 'at-click');
      currentUrl.hash = 'current-step';
      window.history.replaceState(
        null,
        '',
        `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`,
      );
      (element as HTMLButtonElement).click();
    });
    await expect(language).toHaveValue('fr');
    await expect.poll(() => new URL(page.url()).searchParams.get('tcgLang'), { timeout: 1_000 }).toBe('fr');
    const updatedUrl = new URL(page.url());
    expect(updatedUrl.searchParams.get('source')).toBe('checkout');
    expect(updatedUrl.searchParams.get('campaign')).toBe('latest');
    expect(updatedUrl.searchParams.get('utm_content')).toBe('at-click');
    expect(updatedUrl.hash).toBe('#current-step');
    await frenchSetsRequest;
    expect(serverNavigationRequested, 'the client-only language preference must not wait on a route response').toBe(false);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(language).toHaveValue('fr');
    await expect.poll(() => new URL(page.url()).searchParams.get('tcgLang')).toBe('fr');

    await page.goto('/fr/tcg/start', { waitUntil: 'domcontentloaded' });
    await expect(language).toHaveValue('fr');
    expect(new URL(page.url()).searchParams.has('tcgLang')).toBe(false);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(language).toHaveValue('fr');
    expect(new URL(page.url()).searchParams.has('tcgLang')).toBe(false);
  } finally {
    releasePendingNavigation();
    await context.close();
  }
});

test('an invalid tcgLang query keeps the existing English fallback and offers a voluntary French choice', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'fr-FR' });
  const page = await context.newPage();

  await page.goto('/fr/tcg/start?tcgLang=not-a-card-language', { waitUntil: 'domcontentloaded' });
  const language = page.getByRole('combobox', { name: 'Langue des cartes' });
  await expect(language).toBeVisible();
  await expect(language).toHaveValue('en');
  await expect(page.getByTestId('tcg-card-language-suggestion')).toBeVisible();
  await context.close();
});

test('a saved Japanese card language is not overwritten on the French checklist', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'fr-FR',
    isMobile: true,
    hasTouch: true,
  });
  await context.addInitScript(() => {
    localStorage.setItem('primedex-online-session', JSON.stringify({
      state: { tcgBrowseLanguage: 'ja' },
      version: 3,
    }));
  });
  const page = await context.newPage();

  await page.goto('/fr/tcg/start', { waitUntil: 'domcontentloaded' });
  const language = page.getByRole('combobox', { name: 'Langue des cartes' });
  await expect(language).toBeVisible();
  await expect(language).toHaveValue('ja');
  await expect(page.getByTestId('tcg-card-language-suggestion')).toContainText('français');
  expect(new URL(page.url()).searchParams.has('tcgLang')).toBe(false);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(language).toHaveValue('ja');
  await expect(page.getByTestId('tcg-card-language-suggestion')).toContainText('français');
  expect(new URL(page.url()).searchParams.has('tcgLang')).toBe(false);
  await context.close();
});

for (const locale of Object.keys(interfaceLocaleSettings) as InterfaceLocale[]) {
  test(`renders card-language help and suggestion from the ${locale} bundle`, async ({ browser }) => {
    const localeSettings = interfaceLocaleSettings[locale];
    const savedCardLanguage = locale === 'en' ? 'ja' : 'en';
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: localeSettings.browserLocale,
      isMobile: true,
      hasTouch: true,
    });
    await context.addInitScript((language) => {
      localStorage.setItem('primedex-online-session', JSON.stringify({
        state: { tcgBrowseLanguage: language },
        version: 3,
      }));
    }, savedCardLanguage);
    const page = await context.newPage();

    await page.goto(`/${locale}/tcg/start`, { waitUntil: 'domcontentloaded' });
    const language = page.locator('main[aria-labelledby="tcg-start-title"] select').first();
    const help = page.locator('#tcg-card-language-help');
    const suggestion = page.getByTestId('tcg-card-language-suggestion');
    const messages = cardLanguageMessages[locale].tcg.activation;
    const suggestedLanguage = localeSettings.suggestedCardLanguage;

    await expect(language).toHaveValue(savedCardLanguage);
    await expect(help).toHaveText(messages.card_language_help);
    await expect(suggestion).toBeVisible();
    const suggestedLanguageLabel = await language
      .locator(`option[value="${suggestedLanguage}"]`)
      .textContent();
    expect(suggestedLanguageLabel).not.toBeNull();
    await expect(suggestion).toHaveText(
      messages.use_suggested_card_language.replace('{{language}}', suggestedLanguageLabel?.trim() ?? ''),
    );
    await context.close();
  });
}

for (const width of [320, 390]) {
  test(`mobile catalog places search and results before guides at ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      locale: 'fr-FR',
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();

    await page.goto('/fr/tcg', { waitUntil: 'domcontentloaded' });
    const search = page.locator('.tcg-discovery-header input').first();
    const language = page.locator('[data-testid="tcg-search-language"] select');
    const results = page.locator('#tcg-results-title');
    const guides = page.getByTestId('tcg-editorial-guides');

    await expect(search).toBeVisible();
    await expect(language).toBeVisible({ timeout: 15_000 });
    await expect(results).toBeAttached();
    await expect(guides).toBeAttached();
    const order = await page.evaluate(() => {
      const searchInput = document.querySelector('.tcg-discovery-header input');
      const languageControl = document.querySelector('[data-testid="tcg-search-language"] select');
      const resultHeading = document.querySelector('#tcg-results-title');
      const guideLinks = document.querySelector('[data-testid="tcg-editorial-guides"]');
      return {
        searchBeforeLanguage: Boolean(searchInput && languageControl && (searchInput.compareDocumentPosition(languageControl) & Node.DOCUMENT_POSITION_FOLLOWING)),
        languageBeforeResults: Boolean(languageControl && resultHeading && (languageControl.compareDocumentPosition(resultHeading) & Node.DOCUMENT_POSITION_FOLLOWING)),
        resultsBeforeGuides: Boolean(resultHeading && guideLinks && (resultHeading.compareDocumentPosition(guideLinks) & Node.DOCUMENT_POSITION_FOLLOWING)),
        pageWidth: document.documentElement.clientWidth,
        rootScrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
      };
    });
    expect(order.searchBeforeLanguage).toBe(true);
    expect(order.languageBeforeResults).toBe(true);
    expect(order.resultsBeforeGuides).toBe(true);
    expect(order.rootScrollWidth).toBeLessThanOrEqual(order.pageWidth);
    expect(order.bodyScrollWidth).toBeLessThanOrEqual(order.pageWidth);
    expect((await language.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await search.focus();
    let reachedLanguage = false;
    for (let step = 0; step < 6; step += 1) {
      await page.keyboard.press('Tab');
      if (await language.evaluate((el) => el === document.activeElement)) {
        reachedLanguage = true;
        break;
      }
    }
    expect(reachedLanguage).toBe(true);
    await expect(language).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(language).not.toBeFocused();

    await language.selectOption('fr');
    await expect(language).toHaveValue('fr');
    await expect.poll(() => new URL(page.url()).searchParams.get('tcgLang')).toBe('fr');
    expect(new URL(page.url()).pathname).toBe('/fr/tcg');
    await context.close();
  });
}
