// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/image', async () => {
  const { createElement: h } = await import('react');
  return {
    default: ({
      src,
      alt,
      width,
      height,
      className,
      unoptimized,
    }: {
      src: string;
      alt: string;
      width: number;
      height: number;
      className?: string;
      unoptimized?: boolean;
    }) => h('img', { src, alt, width, height, className, 'data-unoptimized': String(Boolean(unoptimized)) }),
  };
});

vi.mock('@/components/ui/button', async () => {
  const { createElement: h } = await import('react');
  return {
    Button: ({ children, variant, size, ...props }: {
      children?: React.ReactNode;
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
  useTranslation: () => ({ t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }),
}));

import { InstallPrompt } from './InstallPrompt';
import { markPwaInstallEngagement, PWA_INSTALL_OPEN_EVENT } from '@/lib/pwa-install-trigger';

describe('InstallPrompt', () => {
  let container: HTMLDivElement;
  let root: Root | null;
  let originalUserAgent: PropertyDescriptor | undefined;
  let originalPlatform: PropertyDescriptor | undefined;
  let originalMaxTouchPoints: PropertyDescriptor | undefined;
  let originalMatchMedia: PropertyDescriptor | undefined;
  let originalLocalStorage: PropertyDescriptor | undefined;
  let originalSessionStorage: PropertyDescriptor | undefined;

  function createStorage(): Storage {
    const values = new Map<string, string>();
    return {
      get length() { return values.size; },
      clear: () => { values.clear(); },
      getItem: (key: string) => values.get(key) ?? null,
      key: (index: number) => [...values.keys()][index] ?? null,
      removeItem: (key: string) => { values.delete(key); },
      setItem: (key: string, value: string) => { values.set(key, value); },
    };
  }

  function setDevice(userAgent: string, platform = 'iPhone', maxTouchPoints = 1) {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: userAgent });
    Object.defineProperty(navigator, 'platform', { configurable: true, value: platform });
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: maxTouchPoints });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({ matches: query === '(display-mode: standalone)' && false }),
    });
  }

  async function mountPrompt() {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root?.render(createElement(InstallPrompt)));
  }

  async function unmountPrompt() {
    if (root) {
      await act(async () => root?.unmount());
      root = null;
    }
    container?.remove();
  }

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    originalUserAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
    originalPlatform = Object.getOwnPropertyDescriptor(navigator, 'platform');
    originalMaxTouchPoints = Object.getOwnPropertyDescriptor(navigator, 'maxTouchPoints');
    originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    originalLocalStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');
    originalSessionStorage = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    Object.defineProperty(window, 'localStorage', { configurable: true, value: createStorage() });
    Object.defineProperty(window, 'sessionStorage', { configurable: true, value: createStorage() });
    window.localStorage.clear();
    window.sessionStorage.clear();
    root = null;
  });

  afterEach(async () => {
    await unmountPrompt();
    window.localStorage.clear();
    window.sessionStorage.clear();
    for (const [target, key, descriptor] of [
      [navigator, 'userAgent', originalUserAgent],
      [navigator, 'platform', originalPlatform],
      [navigator, 'maxTouchPoints', originalMaxTouchPoints],
      [window, 'matchMedia', originalMatchMedia],
      [window, 'localStorage', originalLocalStorage],
      [window, 'sessionStorage', originalSessionStorage],
    ] as const) {
      if (descriptor) Object.defineProperty(target, key, descriptor);
      else Reflect.deleteProperty(target, key);
    }
  });

  it('keeps the first iOS visit clear and shows the invite after the first card interaction', async () => {
    setDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1');
    await mountPrompt();

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => markPwaInstallEngagement());
    expect(container.textContent).toContain('Install Lunidex on your iPhone');
    const icon = container.querySelector('img');
    expect(icon?.getAttribute('src')).toBe('/brand/lunidex-mark-128.webp');
    expect(icon?.getAttribute('data-unoptimized')).toBe('true');
  });

  it('shows the iOS instructions on a later visit', async () => {
    setDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1');
    await mountPrompt();
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    await unmountPrompt();
    await mountPrompt();
    expect(container.textContent).toContain('Install Lunidex on your iPhone');
  });

  it('hydrates a returning iOS visit without a server/client markup mismatch', async () => {
    setDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1');
    window.localStorage.setItem('primedex-pwa-visited', '1');

    let serverMarkup = '';
    vi.stubGlobal('navigator', undefined);
    try {
      serverMarkup = renderToString(createElement(InstallPrompt));
    } finally {
      vi.unstubAllGlobals();
    }
    expect(serverMarkup).toBe('');

    container = document.createElement('div');
    container.innerHTML = serverMarkup;
    document.body.appendChild(container);
    const hydrationErrors: unknown[] = [];
    root = hydrateRoot(container, createElement(InstallPrompt), {
      onRecoverableError: (error) => hydrationErrors.push(error),
    });

    await act(async () => Promise.resolve());

    expect(hydrationErrors).toEqual([]);
    expect(container.textContent).toContain('Install Lunidex on your iPhone');
  });

  it('does not repeat a dismissed automatic invite in the same tab', async () => {
    setDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1');
    await mountPrompt();
    await act(async () => markPwaInstallEngagement());

    const dismissButton = [...container.querySelectorAll('button')].find(button => button.textContent?.includes('Not now'));
    expect(dismissButton).toBeDefined();
    await act(async () => dismissButton?.click());
    await act(async () => markPwaInstallEngagement());

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => window.dispatchEvent(new Event(PWA_INSTALL_OPEN_EVENT)));
    expect(container.textContent).toContain('Install Lunidex on your iPhone');
  });

  it('does not show iOS installation instructions in standalone mode', async () => {
    setDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1');
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({ matches: query === '(display-mode: standalone)' }),
    });
    await mountPrompt();
    await act(async () => markPwaInstallEngagement());

    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('keeps Android installation browser-triggered and opens the native prompt', async () => {
    setDevice('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36', 'Linux', 1);
    await mountPrompt();
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    const prompt = vi.fn().mockResolvedValue(undefined);
    const beforeInstallPrompt = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
    };
    Object.defineProperties(beforeInstallPrompt, {
      prompt: { value: prompt },
      userChoice: { value: Promise.resolve({ outcome: 'accepted' }) },
    });
    await act(async () => window.dispatchEvent(beforeInstallPrompt));

    expect(beforeInstallPrompt.defaultPrevented).toBe(true);
    expect(container.textContent).toContain('Install Lunidex');
    const installButton = [...container.querySelectorAll('button')].find(button => button.textContent?.includes('Install'));
    await act(async () => installButton?.click());
    expect(prompt).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });
});
