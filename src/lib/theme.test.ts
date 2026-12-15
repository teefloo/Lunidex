// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyThemeToDocument,
  isThemePreference,
  persistThemePreference,
  resolveThemeIsDark,
  THEME_COOKIE_NAME,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
} from './theme';

function mockMatchMedia(prefersDark: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-color-scheme: dark)' ? prefersDark : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function clearThemeCookie() {
  document.cookie = `${THEME_COOKIE_NAME}=; path=/; max-age=0`;
}

describe('theme utilities', () => {
  beforeEach(() => {
    localStorage.clear();
    clearThemeCookie();
    document.documentElement.className = '';
    document.documentElement.style.colorScheme = '';
    delete document.documentElement.dataset.themeReady;
    mockMatchMedia(false);
  });

  describe('isThemePreference', () => {
    it('accepts valid theme preferences', () => {
      expect(isThemePreference('light')).toBe(true);
      expect(isThemePreference('dark')).toBe(true);
      expect(isThemePreference('system')).toBe(true);
    });

    it('rejects invalid values', () => {
      expect(isThemePreference(undefined)).toBe(false);
      expect(isThemePreference(null)).toBe(false);
      expect(isThemePreference('')).toBe(false);
      expect(isThemePreference('auto')).toBe(false);
      expect(isThemePreference(123)).toBe(false);
      expect(isThemePreference({})).toBe(false);
    });
  });

  describe('resolveThemeIsDark', () => {
    it('resolves explicit light and dark regardless of system preference', () => {
      expect(resolveThemeIsDark('light', true)).toBe(false);
      expect(resolveThemeIsDark('light', false)).toBe(false);
      expect(resolveThemeIsDark('dark', true)).toBe(true);
      expect(resolveThemeIsDark('dark', false)).toBe(true);
    });

    it('follows prefersDark when theme is system', () => {
      expect(resolveThemeIsDark('system', true)).toBe(true);
      expect(resolveThemeIsDark('system', false)).toBe(false);
    });
  });

  describe('persistThemePreference', () => {
    it('writes theme to localStorage and document.cookie', () => {
      persistThemePreference('dark');

      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
      expect(document.cookie).toContain(`${THEME_COOKIE_NAME}=dark`);
    });
  });

  describe('applyThemeToDocument', () => {
    it('applies dark class and colorScheme for dark mode', () => {
      const isDark = applyThemeToDocument('dark');

      expect(isDark).toBe(true);
      expect(document.documentElement.classList.contains('dark')).toBe(true);
      expect(document.documentElement.style.colorScheme).toBe('dark');
    });

    it('removes dark class and sets light colorScheme for light mode', () => {
      document.documentElement.classList.add('dark');
      const isDark = applyThemeToDocument('light');

      expect(isDark).toBe(false);
      expect(document.documentElement.classList.contains('dark')).toBe(false);
      expect(document.documentElement.style.colorScheme).toBe('light');
    });

    it('uses matchMedia when theme is system', () => {
      mockMatchMedia(true);
      expect(applyThemeToDocument('system')).toBe(true);
      expect(document.documentElement.classList.contains('dark')).toBe(true);
      expect(document.documentElement.style.colorScheme).toBe('dark');

      mockMatchMedia(false);
      expect(applyThemeToDocument('system')).toBe(false);
      expect(document.documentElement.classList.contains('dark')).toBe(false);
      expect(document.documentElement.style.colorScheme).toBe('light');
    });
  });

  describe('THEME_INIT_SCRIPT', () => {
    it('reads localStorage first, applies dark mode, and marks themeReady', () => {
      localStorage.setItem(THEME_STORAGE_KEY, 'dark');
      document.cookie = `${THEME_COOKIE_NAME}=light; path=/`;

      new Function(THEME_INIT_SCRIPT)();

      expect(document.documentElement.classList.contains('dark')).toBe(true);
      expect(document.documentElement.style.colorScheme).toBe('dark');
      expect(document.documentElement.dataset.themeReady).toBe('true');
    });

    it('falls back to cookie when localStorage is empty', () => {
      document.cookie = `${THEME_COOKIE_NAME}=dark; path=/`;

      new Function(THEME_INIT_SCRIPT)();

      expect(document.documentElement.classList.contains('dark')).toBe(true);
      expect(document.documentElement.style.colorScheme).toBe('dark');
      expect(document.documentElement.dataset.themeReady).toBe('true');
    });

    it('falls back to system preference when stored value is invalid', () => {
      localStorage.setItem(THEME_STORAGE_KEY, 'invalid-theme');
      mockMatchMedia(true);

      new Function(THEME_INIT_SCRIPT)();

      expect(document.documentElement.classList.contains('dark')).toBe(true);
      expect(document.documentElement.style.colorScheme).toBe('dark');
      expect(document.documentElement.dataset.themeReady).toBe('true');
    });

    it('applies light mode when system prefers light and no preference is stored', () => {
      document.documentElement.classList.add('dark');
      mockMatchMedia(false);

      new Function(THEME_INIT_SCRIPT)();

      expect(document.documentElement.classList.contains('dark')).toBe(false);
      expect(document.documentElement.style.colorScheme).toBe('light');
      expect(document.documentElement.dataset.themeReady).toBe('true');
    });
  });
});
