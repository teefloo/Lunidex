import { expect, test } from '@playwright/test';

test('the French checklist suggests French card data without changing it until chosen', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'fr-FR',
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();

  await page.goto('/fr/tcg/start', { waitUntil: 'domcontentloaded' });
  const language = page.getByRole('combobox', { name: 'Langue des cartes' });
  const suggestion = page.getByTestId('tcg-card-language-suggestion');

  await expect(language).toBeVisible();
  await expect(language).toHaveValue('en');
  await expect(language).toHaveAttribute('aria-describedby', 'tcg-card-language-help');
  await expect(page.getByText('Ce réglage change la langue des cartes et des noms de séries, pas celle de l’interface Lunidex.')).toBeVisible();
  await expect(suggestion).toContainText('français');
  expect(new URL(page.url()).searchParams.has('tcgLang')).toBe(false);

  await suggestion.click();
  await expect(language).toHaveValue('fr');
  await expect.poll(() => new URL(page.url()).searchParams.get('tcgLang')).toBe('fr');
  await context.close();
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
  await context.close();
});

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
    await expect(language).toBeVisible();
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
        scrollWidth: document.documentElement.scrollWidth,
      };
    });
    expect(order.searchBeforeLanguage).toBe(true);
    expect(order.languageBeforeResults).toBe(true);
    expect(order.resultsBeforeGuides).toBe(true);
    expect(order.scrollWidth).toBeLessThanOrEqual(order.pageWidth);
    expect((await language.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await search.focus();
    await page.keyboard.press('Tab');
    await expect(language).toBeFocused();

    await language.selectOption('fr');
    await expect(language).toHaveValue('fr');
    await expect.poll(() => new URL(page.url()).searchParams.get('tcgLang')).toBe('fr');
    expect(new URL(page.url()).pathname).toBe('/fr/tcg');
    await context.close();
  });
}
