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
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const context = await Promise.race([
    locator.evaluate((element) => {
      const target = element as HTMLElement;
      const style = getComputedStyle(target);
      const attributes = Object.fromEntries(
        [...target.attributes]
          .filter((attribute) => attribute.name.startsWith('aria-')
            || attribute.name.startsWith('data-'))
          .map((attribute) => [attribute.name, attribute.value]),
      );
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return JSON.stringify({ error: 'Canvas 2D context unavailable' });

      const probeColor = (value: string) => {
        context.fillStyle = 'rgb(1, 2, 3)';
        context.fillStyle = value;
        const firstResult = context.fillStyle;
        context.fillStyle = 'rgb(4, 5, 6)';
        context.fillStyle = value;
        const secondResult = context.fillStyle;
        return { value, accepted: firstResult === secondResult, parsed: firstResult };
      };

      const layers: Array<{
        tag: string;
        id: string | null;
        classes: string;
        color: string;
        backgroundColor: string;
        opacity: string;
        transitionProperty: string;
        transitionDuration: string;
        transitionDelay: string;
        foregroundToken: string;
        mutedForegroundToken: string;
        primaryToken: string;
      }> = [];
      for (let current: HTMLElement | null = target; current; current = current.parentElement) {
        const currentStyle = getComputedStyle(current);
        layers.unshift({
          tag: current.tagName.toLowerCase(),
          id: current.id || null,
          classes: typeof current.className === 'string' ? current.className : '',
          color: currentStyle.color,
          backgroundColor: currentStyle.backgroundColor,
          opacity: currentStyle.opacity,
          transitionProperty: currentStyle.transitionProperty,
          transitionDuration: currentStyle.transitionDuration,
          transitionDelay: currentStyle.transitionDelay,
          foregroundToken: currentStyle.getPropertyValue('--foreground').trim(),
          mutedForegroundToken: currentStyle.getPropertyValue('--muted-foreground').trim(),
          primaryToken: currentStyle.getPropertyValue('--primary').trim(),
        });
      }

      const matchedColorRules: Array<{
        selector: string;
        pseudo: string | null;
        color: string;
        important: boolean;
        sheet: string | null;
      }> = [];
      let visitedRules = 0;
      let rulesTruncated = false;
      const visitRules = (rules: CSSRuleList, sheet: string | null) => {
        for (const rule of rules) {
          visitedRules += 1;
          if (visitedRules > 8_000) {
            rulesTruncated = true;
            return;
          }
          if (rule.type === CSSRule.STYLE_RULE) {
            const styleRule = rule as CSSStyleRule;
            const color = styleRule.style.getPropertyValue('color').trim();
            if (!color) continue;
            for (const selector of styleRule.selectorText.split(',')) {
              const normalizedSelector = selector.trim();
              const pseudoMatch = normalizedSelector.match(/::?(before|after|marker|first-letter|first-line)$/);
              const subjectSelector = pseudoMatch
                ? normalizedSelector.slice(0, -pseudoMatch[0].length)
                : normalizedSelector;
              try {
                if (!target.matches(subjectSelector)) continue;
              } catch {
                continue;
              }
              if (matchedColorRules.length < 40) {
                matchedColorRules.push({
                  selector: normalizedSelector,
                  pseudo: pseudoMatch?.[1] ?? null,
                  color,
                  important: styleRule.style.getPropertyPriority('color') === 'important',
                  sheet,
                });
              }
            }
          } else if ('cssRules' in rule) {
            try {
              visitRules((rule as CSSGroupingRule).cssRules, sheet);
            } catch {
              // Some browser-provided grouping rules do not expose nested rules.
            }
          }
          if (rulesTruncated) return;
        }
      };
      for (const sheet of document.styleSheets) {
        try {
          visitRules(sheet.cssRules, sheet.href);
        } catch {
          // Cross-origin stylesheets are not required to inspect local app rules.
        }
        if (rulesTruncated) break;
      }

      const pseudoStyles = ['::before', '::after'].map((pseudo) => {
        const pseudoStyle = getComputedStyle(target, pseudo);
        return {
          pseudo,
          content: pseudoStyle.content,
          color: pseudoStyle.color,
          backgroundColor: pseudoStyle.backgroundColor,
          opacity: pseudoStyle.opacity,
        };
      });

      const themeBackground = document.documentElement.classList.contains('dark')
        ? 'rgb(21, 24, 32)'
        : 'rgb(255, 255, 255)';
      context.fillStyle = themeBackground;
      context.fillRect(0, 0, 1, 1);
      const backgroundLayers: Array<{ layer: string; parse: ReturnType<typeof probeColor> }> = [];
      for (const layer of layers) {
        if (layer.backgroundColor === 'transparent' || layer.backgroundColor === 'rgba(0, 0, 0, 0)') continue;
        backgroundLayers.push({
          layer: `${layer.tag}${layer.id ? `#${layer.id}` : ''}`,
          parse: probeColor(layer.backgroundColor),
        });
        context.fillStyle = layer.backgroundColor;
        context.fillRect(0, 0, 1, 1);
      }
      const backgroundPixel = [...context.getImageData(0, 0, 1, 1).data];
      const fillStyleBeforeText = context.fillStyle;
      context.fillStyle = style.color;
      const fillStyleAfterText = context.fillStyle;
      context.fillRect(0, 0, 1, 1);
      const foregroundPixel = [...context.getImageData(0, 0, 1, 1).data];

      return JSON.stringify({
        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
        target: {
          tag: target.tagName.toLowerCase(),
          id: target.id || null,
          classes: typeof target.className === 'string' ? target.className : '',
          inlineStyle: target.getAttribute('style'),
          attributes,
          color: style.color,
          backgroundColor: style.backgroundColor,
          transitionProperty: style.transitionProperty,
          transitionDuration: style.transitionDuration,
          transitionDelay: style.transitionDelay,
        },
        activeAnimations: target.getAnimations().map((animation) => ({
          type: animation.constructor.name,
          playState: animation.playState,
          currentTime: animation.currentTime,
          progress: animation.effect?.getComputedTiming().progress ?? null,
        })),
        layers,
        pseudoStyles,
        matchedColorRules,
        matchedColorRulesCount: matchedColorRules.length,
        visitedRules,
        rulesTruncated,
        colorParsing: {
          foreground: probeColor(style.color),
          background: probeColor(style.backgroundColor),
          backgroundLayers,
        },
        canvasComposition: {
          themeBackground,
          fillStyleBeforeText,
          fillStyleAfterText,
          backgroundPixel,
          foregroundPixel,
        },
      }, null, 2);
    }).catch((error: unknown) => `diagnostic evaluation failed: ${String(error)}`),
    new Promise<string>((resolve) => {
      timeout = setTimeout(() => resolve('diagnostic evaluation timed out after 2 seconds'), 2_000);
    }),
  ]);
  if (timeout) clearTimeout(timeout);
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
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    for (let index = 0; index < navigationCount; index += 1) {
      const item = navigationItems.nth(index);
      const label = (await item.innerText()).trim();
      await expect(item).toHaveCSS('transition-property', 'none');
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
  await page.goto('/fr/tcg', { waitUntil: 'networkidle' });
  await expect(page.locator('.tcg-app main')).toBeVisible();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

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

    // Keep the synthetic DOM outside the app's frequently updated main subtree.
    document.body.appendChild(host);
  }, tones);
  await expect(page.locator('#e2e-rarity-contrast-harness')).toHaveCount(1);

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
