import { describe, expect, it } from 'vitest';
import {
  detectInstallPromptMode,
  hasPwaInstallEngagement,
  hasVisitedPwaInstallBefore,
  markPwaInstallEngagement,
  registerPwaInstallVisit,
} from './pwa-install-trigger';

function createStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
}

describe('PWA install trigger', () => {
  it('offers the iOS instructions on Safari and other iOS browsers only when not standalone', () => {
    const safari = {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1',
      platform: 'iPhone',
      maxTouchPoints: 1,
    };
    const chrome = {
      ...safari,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/120.0 Mobile/15E148 Safari/604.1',
    };

    expect(detectInstallPromptMode(safari, false)).toBe('ios-safari');
    expect(detectInstallPromptMode(chrome, false)).toBe('ios-browser');
    expect(detectInstallPromptMode(safari, true)).toBeNull();
    expect(detectInstallPromptMode({ userAgent: 'Android', platform: 'Linux', maxTouchPoints: 1 }, false)).toBeNull();
  });

  it('shows automatically on a return visit, but not on the first visit', () => {
    const storage = createStorage();

    expect(registerPwaInstallVisit(storage)).toBe(false);
    expect(hasVisitedPwaInstallBefore(storage)).toBe(true);
    expect(registerPwaInstallVisit(storage)).toBe(true);
  });

  it('marks a useful interaction for this tab without recording user data', () => {
    const storage = createStorage();

    expect(hasPwaInstallEngagement(storage)).toBe(false);
    markPwaInstallEngagement(storage);
    expect(hasPwaInstallEngagement(storage)).toBe(true);
  });

  it('does not make storage failures block a useful interaction trigger', () => {
    const unavailableStorage = {
      getItem: () => { throw new Error('storage disabled'); },
      setItem: () => { throw new Error('storage disabled'); },
    };

    expect(registerPwaInstallVisit(unavailableStorage)).toBe(false);
    expect(hasPwaInstallEngagement(unavailableStorage)).toBe(false);
    expect(() => markPwaInstallEngagement(unavailableStorage)).not.toThrow();
  });
});
