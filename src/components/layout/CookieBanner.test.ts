// @vitest-environment jsdom

import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supportedLanguages, type SupportedLanguage } from '@/lib/languages';
import en from '@/lib/i18n/en';
import fr from '@/lib/i18n/fr';
import es from '@/lib/i18n/es';
import de from '@/lib/i18n/de';
import itBundle from '@/lib/i18n/it';
import ja from '@/lib/i18n/ja';
import ko from '@/lib/i18n/ko';
import zh from '@/lib/i18n/zh';

const bundles = { en, fr, es, de, it: itBundle, ja, ko, zh };

function localizedString(language: SupportedLanguage, key: string): string {
  let value: unknown = bundles[language].translation;
  for (const segment of key.split('.')) {
    if (typeof value !== 'object' || value === null) return key;
    value = (value as Record<string, unknown>)[segment];
  }
  return typeof value === 'string' ? value : key;
}

const mocks = vi.hoisted(() => ({
  language: 'fr' as SupportedLanguage,
  storedConsent: {
    version: 1,
    policyVersion: 1,
    chosenAt: '',
    audiencePerformance: 'unset' as 'unset' | 'granted' | 'denied',
    productMeasurement: 'unset' as 'unset' | 'granted' | 'denied',
  },
}));

vi.mock('next/link', async () => {
  const { createElement: h } = await import('react');
  return {
    default: ({ href, className, children }: { href: string; className?: string; children?: ReactNode }) =>
      h('a', { href, className }, children),
  };
});

vi.mock('@/components/ui/button', async () => {
  const { createElement: h } = await import('react');
  return {
    Button: ({ children, variant, size, ...props }: {
      children?: ReactNode;
      variant?: string;
      size?: string;
    } & React.ButtonHTMLAttributes<HTMLButtonElement>) => {
      void variant;
      void size;
      return h('button', props, children);
    },
  };
});

vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => {
      const resolved = localizedString(mocks.language, key);
      return resolved !== key ? resolved : (options?.defaultValue ?? key);
    },
    i18n: {
      resolvedLanguage: mocks.language,
      language: mocks.language,
    },
  }),
}));

vi.mock('@/lib/product-measurement', () => ({
  getProductConsent: () => mocks.storedConsent,
  setProductConsent: (consent: typeof mocks.storedConsent) => {
    mocks.storedConsent = consent;
    if (consent.productMeasurement === 'unset') {
      document.cookie = 'primedex-product-measurement-consent=; Path=/; Max-Age=0';
    } else {
      document.cookie = `primedex-product-measurement-consent=${consent.productMeasurement}; Path=/`;
    }
    window.dispatchEvent(new Event('primedex-consent-changed'));
  },
}));

import CookieBanner from './CookieBanner';

describe('CookieBanner', () => {
  const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: () => null,
        removeItem: () => undefined,
      },
    });
    mocks.language = 'fr';
    mocks.storedConsent = {
      version: 1,
      policyVersion: 1,
      chosenAt: '',
      audiencePerformance: 'unset',
      productMeasurement: 'unset',
    };
    document.cookie = 'primedex-product-measurement-consent=; Path=/; Max-Age=0';
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    if (originalLocalStorageDescriptor) {
      Object.defineProperty(window, 'localStorage', originalLocalStorageDescriptor);
    } else {
      Reflect.deleteProperty(window, 'localStorage');
    }
    vi.restoreAllMocks();
  });

  it.each(supportedLanguages)('renders unclipped text, visible policy link, and all 3 choices in %s', (language) => {
    mocks.language = language;
    act(() => {
      root.render(createElement(CookieBanner));
    });

    const region = container.querySelector('[role="region"]');
    expect(region).not.toBeNull();

    const description = container.querySelector('#cookie-consent-description');
    expect(description?.textContent?.trim()).toBe(localizedString(language, 'legal.banner.description'));
    expect(description?.className).not.toContain('max-h-[2.3rem]');
    expect(description?.className).not.toContain('overflow-hidden');

    const disclaimer = container.querySelector('#cookie-consent-disclaimer');
    expect(disclaimer?.textContent?.trim()).toBe(localizedString(language, 'legal.banner.disclaimer'));
    expect(disclaimer?.className).not.toContain('sr-only');

    const policyLink = container.querySelector<HTMLAnchorElement>(`a[href="/${language}/cookies"]`);
    expect(policyLink).not.toBeNull();
    expect(policyLink?.textContent?.trim()).toBe(localizedString(language, 'legal.banner.policy_link'));
    expect(policyLink?.className).toContain('touch-target');
    expect(policyLink?.closest('.sr-only')).toBeNull();

    const buttons = [...container.querySelectorAll('button')];
    expect(buttons).toHaveLength(3);
    expect(buttons[0]?.textContent?.trim()).toBe(localizedString(language, 'legal.banner.reject'));
    expect(buttons[2]?.textContent?.trim()).toBe(localizedString(language, 'legal.banner.accept'));
  });

  it.each([
    ['unset', true],
    ['granted', false],
    ['denied', false],
  ] as const)('uses the cookie-derived %s state in server-rendered output', (consent, isVisible) => {
    const markup = renderToString(createElement(CookieBanner, {
      initialProductMeasurementConsent: consent,
    }));

    expect(markup.includes('role="region"')).toBe(isVisible);
    expect(markup.includes('cookie-consent-banner--ssr')).toBe(isVisible);
  });

  it('does not server-render the static fallback without a cookie-derived state', () => {
    const markup = renderToString(createElement(CookieBanner));

    expect(markup.includes('role="region"')).toBe(false);
    expect(markup.includes('cookie-consent-banner--ssr')).toBe(false);
  });

  it('keeps SSR consent actions disabled until client hydration', () => {
    const props = { initialProductMeasurementConsent: 'unset' as const };
    const markup = renderToString(createElement(CookieBanner, props));
    const ssrContainer = document.createElement('div');
    ssrContainer.innerHTML = markup;

    const serverButtons = [...ssrContainer.querySelectorAll('button')];
    expect(serverButtons).toHaveLength(3);
    expect(serverButtons.every((button) => button.disabled)).toBe(true);

    act(() => {
      root.render(createElement(CookieBanner, props));
    });

    const clientButtons = [...container.querySelectorAll('button')];
    expect(clientButtons).toHaveLength(3);
    expect(clientButtons.every((button) => button.disabled)).toBe(false);
  });

  it('uses the cookie-derived state when localStorage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });

    act(() => {
      root.render(createElement(CookieBanner, {
        initialProductMeasurementConsent: 'denied',
      }));
    });

    expect(container.querySelector('[role="region"]')).toBeNull();
  });

  it('keeps an empty SSR reservation when storage has a choice and restores it on request', () => {
    mocks.storedConsent = {
      version: 1,
      policyVersion: 1,
      chosenAt: '2026-12-22T00:00:00.000Z',
      audiencePerformance: 'granted',
      productMeasurement: 'denied',
    };

    act(() => {
      root.render(createElement(CookieBanner, {
        initialProductMeasurementConsent: 'unset',
      }));
    });

    const reservation = container.querySelector('.cookie-consent-banner--reserved');
    expect(reservation).not.toBeNull();
    expect(reservation?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('[role="region"]')).toBeNull();
    expect(container.querySelectorAll('button')).toHaveLength(0);

    act(() => {
      window.dispatchEvent(new CustomEvent('primedex-open-consent-preferences'));
    });

    expect(container.querySelector('[role="region"]')).not.toBeNull();
    const checkboxes = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(checkboxes.map((checkbox) => checkbox.checked)).toEqual([true, false]);
  });

  it('hides immediately when the request cookie already contains a stored decision', () => {
    mocks.storedConsent = {
      version: 1,
      policyVersion: 1,
      chosenAt: '2026-12-22T00:00:00.000Z',
      audiencePerformance: 'granted',
      productMeasurement: 'denied',
    };

    act(() => {
      root.render(createElement(CookieBanner, {
        initialProductMeasurementConsent: 'denied',
      }));
    });

    expect(container.querySelector('[role="region"]')).toBeNull();
  });

  it('hydrates the client-only static fallback for a fresh visitor', () => {
    const markup = renderToString(createElement(CookieBanner));
    expect(markup.includes('role="region"')).toBe(false);

    act(() => root.render(createElement(CookieBanner)));

    expect(container.querySelector('[role="region"]')).not.toBeNull();
  });

  it('keeps a stored decision hidden on the client-only static fallback', () => {
    mocks.storedConsent = {
      version: 1,
      policyVersion: 1,
      chosenAt: '2026-12-22T00:00:00.000Z',
      audiencePerformance: 'denied',
      productMeasurement: 'denied',
    };

    act(() => root.render(createElement(CookieBanner)));

    expect(container.querySelector('[role="region"]')).toBeNull();
  });

  it('hides the banner when consent changes after mount', () => {
    act(() => {
      root.render(createElement(CookieBanner, {
        initialProductMeasurementConsent: 'unset',
      }));
    });

    expect(container.querySelector('[role="region"]')).not.toBeNull();

    mocks.storedConsent = {
      version: 1,
      policyVersion: 1,
      chosenAt: '2026-12-22T00:00:00.000Z',
      audiencePerformance: 'denied',
      productMeasurement: 'denied',
    };
    document.cookie = 'primedex-product-measurement-consent=denied; Path=/';

    act(() => {
      window.dispatchEvent(new Event('primedex-consent-changed'));
    });

    expect(container.querySelector('[role="region"]')).toBeNull();
  });

  it('allows customizing and saving consent choices', () => {
    act(() => {
      root.render(createElement(CookieBanner));
    });

    const buttons = [...container.querySelectorAll('button')];
    act(() => {
      buttons[1]?.click();
    });

    const checkboxes = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(checkboxes).toHaveLength(2);
    act(() => {
      checkboxes[0]?.click();
    });

    const saveButton = [...container.querySelectorAll('button')].find((btn) =>
      btn.textContent?.includes('Enregistrer mes choix'),
    );
    expect(saveButton).toBeDefined();
    act(() => {
      saveButton?.click();
    });

    expect(mocks.storedConsent.audiencePerformance).toBe('granted');
    expect(mocks.storedConsent.productMeasurement).toBe('denied');
    expect(container.querySelector('[role="region"]')).toBeNull();
  });
});
