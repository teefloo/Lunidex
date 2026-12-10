import { expect, test, type Locator, type Page } from '@playwright/test';

async function blockExternalRequests(page: Page) {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1') {
      return route.continue();
    }
    return route.abort();
  });
}

async function getContrastRatio(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const isTransparent = (color: string) => color === 'transparent' || color === 'rgba(0, 0, 0, 0)';
    let backdrop = 'rgb(255, 255, 255)';
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const color = getComputedStyle(ancestor).backgroundColor;
      if (!isTransparent(color)) {
        backdrop = color;
        break;
      }
    }

    const style = getComputedStyle(element);
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas 2D context is unavailable');

    context.fillStyle = backdrop;
    context.fillRect(0, 0, 1, 1);
    if (!isTransparent(style.backgroundColor)) {
      context.fillStyle = style.backgroundColor;
      context.fillRect(0, 0, 1, 1);
    }
    const background = context.getImageData(0, 0, 1, 1).data;
    context.fillStyle = style.color;
    context.fillRect(0, 0, 1, 1);
    const foreground = context.getImageData(0, 0, 1, 1).data;

    const luminance = (pixel: Uint8ClampedArray) => {
      const linear = (value: number | undefined) => {
        const channel = (value ?? 0) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * linear(pixel[0]) + 0.7152 * linear(pixel[1]) + 0.0722 * linear(pixel[2]);
    };
    const foregroundLuminance = luminance(foreground);
    const backgroundLuminance = luminance(background);
    return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05)
      / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
  });
}

async function expectVisibleFocusInsideDialog(page: Page, dialog: Locator, input: Locator) {
  // Base UI briefly uses its clipped focus guard on Shift+Tab; wait for the focus cycle to settle on the only visible stop.
  await expect(input).toBeFocused();
  await expect(input).toBeVisible();
  expect(await page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return false;
    const style = getComputedStyle(active);
    return active.getAttribute('aria-hidden') !== 'true'
      && active.getClientRects().length > 0
      && style.display !== 'none'
      && style.visibility !== 'hidden';
  })).toBe(true);
  expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
}

async function observeDialogFocus(page: Page) {
  await page.evaluate(() => {
    const root = document.documentElement;
    root.dataset.dialogFocusObserving = 'true';
    root.dataset.dialogFocusViolations = '[]';

    document.addEventListener('focusin', (event) => {
      if (root.dataset.dialogFocusObserving !== 'true') return;

      const target = event.target;
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const isElement = target instanceof HTMLElement;
      const style = isElement ? getComputedStyle(target) : null;
      const hasVisibleRect = isElement
        && [...target.getClientRects()].some(rect => rect.width > 0 && rect.height > 0);
      const isClipped = style !== null
        && ((style.clip !== 'auto' && style.clip !== 'none')
          || (style.clipPath !== '' && style.clipPath !== 'none'));
      const isHidden = !isElement
        || target.closest('[aria-hidden="true"]') !== null
        || !hasVisibleRect
        || style?.display === 'none'
        || style?.visibility === 'hidden'
        || isClipped;
      const isOutsideDialog = !isElement || !dialog?.contains(target);

      if (isHidden || isOutsideDialog) {
        const violations = JSON.parse(root.dataset.dialogFocusViolations ?? '[]') as string[];
        violations.push(JSON.stringify({
          target: isElement ? `${target.tagName}.${String(target.className)}` : String(target),
          ariaHidden: isElement ? target.closest('[aria-hidden="true"]') !== null : true,
          hasVisibleRect,
          isClipped,
          isOutsideDialog,
        }));
        root.dataset.dialogFocusViolations = JSON.stringify(violations);
      }
    }, true);
  });
}

async function assertDialogTabCycle(page: Page, dialog: Locator, input: Locator) {
  const visibleTabStops = dialog.locator('input:visible, button:visible, a:visible, select:visible, textarea:visible, [tabindex]:not([tabindex="-1"]):visible');
  await expect(visibleTabStops).toHaveCount(1);
  await input.focus();
  for (const key of ['Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    await expectVisibleFocusInsideDialog(page, dialog, input);
    const violations = await page.evaluate(() => JSON.parse(
      document.documentElement.dataset.dialogFocusViolations ?? '[]',
    ) as string[]);
    expect(violations, `focus violations after ${key}`).toEqual([]);
  }
}

test('small home and sealed navigation text meets WCAG AA in both themes', async ({ page }) => {
  await blockExternalRequests(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/fr');

  const homeKicker = page.locator('.home-catalog-preview .home-section-kicker').first();
  await expect(homeKicker).toBeVisible();
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  const lightHomeRatio = await getContrastRatio(homeKicker);
  expect(lightHomeRatio, `light home kicker ratio: ${lightHomeRatio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  const darkHomeRatio = await getContrastRatio(homeKicker);
  expect(darkHomeRatio, `dark home kicker ratio: ${darkHomeRatio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);

  await page.goto('/fr/tcg/sealed');
  const navigationItems = page.locator('.sealed-subnav-link:visible, .sealed-subnav-menu-trigger:visible');
  const navigationCount = await navigationItems.count();
  expect(navigationCount).toBeGreaterThan(0);

  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((activeTheme) => {
      document.documentElement.classList.toggle('dark', activeTheme === 'dark');
    }, theme);
    for (let index = 0; index < navigationCount; index += 1) {
      const item = navigationItems.nth(index);
      const label = (await item.innerText()).trim();
      const ratio = await getContrastRatio(item);
      expect(ratio, `${theme} sealed navigation « ${label} »: ${ratio.toFixed(2)}:1`)
        .toBeGreaterThanOrEqual(4.5);
    }
  }
});

test('global search is a labelled modal and keeps keyboard focus with and without results', async ({ page }) => {
  await blockExternalRequests(page);
  await page.goto('/fr');

  const rejectCookies = page.getByRole('button', { name: 'Tout refuser' });
  if (await rejectCookies.isVisible()) await rejectCookies.click();

  const trigger = page.getByRole('button', { name: 'Rechercher dans Lunidex' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Rechercher dans Lunidex' });
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  const input = dialog.getByRole('combobox');
  await expect(input).toBeFocused();
  await observeDialogFocus(page);
  await expect(dialog.getByRole('option').first()).toBeVisible();
  await assertDialogTabCycle(page, dialog, input);

  await input.fill('zzzz-no-matching-global-search-result');
  await expect(dialog.getByText('Aucun résultat.')).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByRole('option')).toHaveCount(0);
  await assertDialogTabCycle(page, dialog, input);

  await page.evaluate(() => {
    document.documentElement.dataset.dialogFocusObserving = 'false';
  });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});
