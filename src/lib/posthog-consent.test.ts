import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  hasGrantedProductMeasurementConsent,
  PRODUCT_CONSENT_POLICY_VERSION,
  PRODUCT_CONSENT_VERSION,
  PRODUCT_MEASUREMENT_CONSENT_STORAGE_KEY,
  type ProductConsent,
} from './posthog-consent';

const grantedConsent: ProductConsent = {
  version: PRODUCT_CONSENT_VERSION,
  policyVersion: PRODUCT_CONSENT_POLICY_VERSION,
  chosenAt: '2026-12-13T00:00:00.000Z',
  audiencePerformance: 'denied',
  productMeasurement: 'granted',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('synchronous PostHog consent gate', () => {
  it('accepts only a valid, current, explicitly granted product consent', () => {
    vi.stubGlobal('window', {
      localStorage: { getItem: vi.fn(() => JSON.stringify(grantedConsent)) },
    });

    expect(hasGrantedProductMeasurementConsent()).toBe(true);
  });

  it('rejects absent, stale, malformed, or non-granted consent', () => {
    const values = [
      null,
      '{invalid json',
      JSON.stringify({ ...grantedConsent, productMeasurement: 'denied' }),
      JSON.stringify({ ...grantedConsent, policyVersion: 'old-policy' }),
      JSON.stringify({ ...grantedConsent, version: 1 }),
    ];
    const getItem = vi.fn(() => values.shift() ?? null);
    vi.stubGlobal('window', { localStorage: { getItem } });

    for (let index = 0; index < 5; index += 1) {
      expect(hasGrantedProductMeasurementConsent()).toBe(false);
    }
    expect(getItem).toHaveBeenCalledTimes(5);
  });

  it('fails closed when localStorage is unavailable or throws', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => { throw new DOMException('Blocked', 'SecurityError'); },
      },
    });
    expect(hasGrantedProductMeasurementConsent()).toBe(false);

    vi.stubGlobal('window', undefined);
    expect(hasGrantedProductMeasurementConsent()).toBe(false);
  });

  it('reads the shared versioned consent key', () => {
    const getItem = vi.fn(() => JSON.stringify(grantedConsent));
    vi.stubGlobal('window', { localStorage: { getItem } });

    hasGrantedProductMeasurementConsent();

    expect(getItem).toHaveBeenCalledWith(PRODUCT_MEASUREMENT_CONSENT_STORAGE_KEY);
  });
});
