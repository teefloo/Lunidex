import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEFAULT_RARITY_TONE, RARITY_TONES } from '../src/components/tcg/rarity-tones';

const AXE_SOURCE = fs.readFileSync(path.join(process.cwd(), 'node_modules/axe-core/axe.min.js'), 'utf8');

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
    const layers: string[] = [];
    for (let current: HTMLElement | null = element as HTMLElement; current; current = current.parentElement) {
      const color = getComputedStyle(current).backgroundColor;
      if (!isTransparent(color)) {
        layers.unshift(color);
      }
    }

    const style = getComputedStyle(element);
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas 2D context is unavailable');

    context.fillStyle = document.documentElement.classList.contains('dark')
      ? 'rgb(21, 24, 32)'
      : 'rgb(255, 255, 255)';
    context.fillRect(0, 0, 1, 1);
    for (const layer of layers) {
      context.fillStyle = layer;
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

async function getContrastFailureContext(locator: Locator): Promise<string> {
  const context = await locator.evaluate((element) => {
    const canvasColor = (value: string) => {
      const canvas = document.createElement('canvas');
      const probe = canvas.getContext('2d');
      if (!probe) return { accepted: false, value, reason: 'Canvas 2D context unavailable' };

      probe.fillStyle = 'rgb(1, 2, 3)';
      const firstSentinel = probe.fillStyle;
      probe.fillStyle = value;
      const firstResult = probe.fillStyle;
      probe.fillStyle = 'rgb(4, 5, 6)';
      const secondSentinel = probe.fillStyle;
      probe.fillStyle = value;
      const secondResult = probe.fillStyle;
      const accepted = firstResult === secondResult;
      return {
        accepted,
        value,
        parsed: accepted ? firstResult : null,
        unchangedSentinels: accepted ? null : [firstSentinel, secondSentinel],
      };
    };
    const attributes = (current: Element) => Object.fromEntries(
      [...current.attributes]
        .filter((attribute) => attribute.name.startsWith('aria-')
          || attribute.name === 'data-active'
          || attribute.name === 'data-rarity-tone')
        .map((attribute) => [attribute.name, attribute.value]),
    );
    const describe = (current: HTMLElement) => {
      const style = getComputedStyle(current);
      return {
        tag: current.tagName.toLowerCase(),
        id: current.id || null,
        classes: current.className,
        attributes: attributes(current),
        color: style.color,
        colorCanvas: canvasColor(style.color),
        backgroundColor: style.backgroundColor,
        backgroundCanvas: canvasColor(style.backgroundColor),
        backgroundImage: style.backgroundImage,
        opacity: style.opacity,
      };
    };

    const layers: HTMLElement[] = [];
    for (let current: HTMLElement | null = element as HTMLElement; current; current = current.parentElement) {
      layers.unshift(current);
    }

    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const drawingContext = canvas.getContext('2d', { willReadFrequently: true });
    if (!drawingContext) return JSON.stringify({ error: 'Canvas 2D context unavailable' });

    const themeBackground = document.documentElement.classList.contains('dark')
      ? 'rgb(21, 24, 32)'
      : 'rgb(255, 255, 255)';
    drawingContext.fillStyle = themeBackground;
    drawingContext.fillRect(0, 0, 1, 1);
    const layerFills: Array<{ layer: string; requested: string; acceptedFillStyle: string }> = [];
    for (const layer of layers) {
      const backgroundColor = getComputedStyle(layer).backgroundColor;
      if (backgroundColor === 'transparent' || backgroundColor === 'rgba(0, 0, 0, 0)') continue;
      drawingContext.fillStyle = backgroundColor;
      layerFills.push({
        layer: `${layer.tagName.toLowerCase()}${layer.id ? `#${layer.id}` : ''}`,
        requested: backgroundColor,
        acceptedFillStyle: drawingContext.fillStyle,
      });
      drawingContext.fillRect(0, 0, 1, 1);
    }
    const backgroundPixel = [...drawingContext.getImageData(0, 0, 1, 1).data];
    const style = getComputedStyle(element);
    const fillStyleBeforeText = drawingContext.fillStyle;
    drawingContext.fillStyle = style.color;
    const fillStyleAfterText = drawingContext.fillStyle;
    drawingContext.fillRect(0, 0, 1, 1);
    const foregroundPixel = [...drawingContext.getImageData(0, 0, 1, 1).data];

    return JSON.stringify({
      theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
      target: describe(element as HTMLElement),
      ancestors: layers.map(describe),
      canvasComposition: {
        themeBackground,
        layerFills,
        fillStyleBeforeText,
        requestedForeground: style.color,
        fillStyleAfterText,
        backgroundPixel,
        foregroundPixel,
      },
    }, null, 2);
  });
  return `\nContrast calculation diagnostics:\n${context}`;
}

async function expectWcagAaContrast(locator: Locator, label: string, ratio: number) {
  const diagnostic = ratio < 4.5 ? await getContrastFailureContext(locator) : '';
  expect(ratio, `${label}: ${ratio.toFixed(2)}:1${diagnostic}`).toBeGreaterThanOrEqual(4.5);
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

  const rejectCookies = page.getByRole('button', { name: 'Tout refuser' });
  if (await rejectCookies.isVisible().catch(() => false)) {
    await rejectCookies.click();
  }

  const homeCatalogSelectors = [
    '.home-catalog-preview:not(.home-collection-preview) .home-section-kicker',
    '.home-catalog-preview:not(.home-collection-preview) .home-catalog-preview-heading h2',
    '.home-catalog-preview:not(.home-collection-preview) .home-catalog-preview-link',
    '.home-catalog-preview:not(.home-collection-preview) .home-catalog-preview-card-name',
    '.home-catalog-preview:not(.home-collection-preview) .home-catalog-preview-card-number',
    '.home-catalog-preview:not(.home-collection-preview) .home-catalog-preview-card-rarity',
    '.home-catalog-preview:not(.home-collection-preview) .home-catalog-preview-card-set',
  ];

  await expect(page.locator(homeCatalogSelectors[0]).first()).toBeVisible();
  await page.addScriptTag({ content: AXE_SOURCE });

  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((activeTheme) => {
      document.documentElement.classList.toggle('dark', activeTheme === 'dark');
    }, theme);

    for (const selector of homeCatalogSelectors) {
      const target = page.locator(selector).first();
      await expect(target).toBeVisible();
      const ratio = await getContrastRatio(target);
      await expectWcagAaContrast(target, `${theme} home selector « ${selector} »`, ratio);
    }

    const typeChips = page.locator('.lunidex-home .home-type-chip');
    const chipCount = await typeChips.count();
    expect(chipCount).toBeGreaterThan(0);
    for (let index = 0; index < chipCount; index += 1) {
      const chip = typeChips.nth(index);
      const ratio = await getContrastRatio(chip);
      await expectWcagAaContrast(chip, `${theme} home type chip #${index}`, ratio);
    }

    const axeResults = await page.evaluate(async () => {
      const axe = (window as typeof window & {
        axe: {
          run: (context: Document, options: unknown) => Promise<{
            violations: Array<{ id: string; nodes: Array<{ target: string[]; failureSummary?: string }> }>;
          }>;
        };
      }).axe;
      return axe.run(document, { runOnly: { type: 'rule', values: ['color-contrast'] } });
    });
    expect(axeResults.violations, `${theme} home axe color-contrast violations`).toEqual([]);
  }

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
      await expectWcagAaContrast(item, `${theme} sealed navigation « ${label} »`, ratio);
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

test('all TCGRarityBadge tones and fallback meet WCAG AA contrast in both themes', async ({ page }) => {
  await blockExternalRequests(page);
  await page.goto('/fr/tcg', { waitUntil: 'domcontentloaded' });

  const tones: Array<[string, { bg: string; text: string; border: string }]> = [
    ...Object.entries(RARITY_TONES),
    ['fallback', DEFAULT_RARITY_TONE],
  ];

  await page.evaluate((entries) => {
    const existing = document.getElementById('e2e-rarity-contrast-harness');
    existing?.remove();

    const host = document.createElement('div');
    host.id = 'e2e-rarity-contrast-harness';
    host.className = 'bg-card p-4 flex flex-wrap gap-2';

    for (const [key, tone] of entries) {
      const badge = document.createElement('span');
      badge.dataset.rarityTone = key;
      badge.className = `inline-flex items-center rounded-sm border px-2 py-0.5 text-[11px] font-black uppercase tracking-[0.1em] ${tone.bg} ${tone.text} ${tone.border}`;
      badge.textContent = key;
      host.appendChild(badge);
    }

    (document.querySelector('main') ?? document.body).appendChild(host);
  }, tones);

  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((activeTheme) => {
      document.documentElement.classList.toggle('dark', activeTheme === 'dark');
    }, theme);

    for (const [key] of tones) {
      const badge = page.locator(`#e2e-rarity-contrast-harness [data-rarity-tone="${key}"]`);
      await expect(badge).toBeVisible();
      const ratio = await getContrastRatio(badge);
      await expectWcagAaContrast(badge, `${theme} TCGRarityBadge « ${key} »`, ratio);
    }
  }
});
