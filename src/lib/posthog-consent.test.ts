import { describe, expect, it, vi } from 'vitest';

import {
  PRODUCT_CONSENT_POLICY_VERSION,
  PRODUCT_CONSENT_VERSION,
  PRODUCT_MEASUREMENT_CONSENT_STORAGE_KEY,
  createUnsetProductConsent,
  hasGrantedProductMeasurementConsent,
  isProductConsent,
  getProductMeasurementConsentFromCookie,
} from './posthog-consent';

const grantedConsent = {
  version: PRODUCT_CONSENT_VERSION,
  policyVersion: PRODUCT_CONSENT_POLICY_VERSION,
  chosenAt: '2026-12-13T00:00:00.000Z',
  audiencePerformance: 'denied',
  productMeasurement: 'granted',
} as const;

describe('PostHog consent contract', () => {
  it('invalidates the previous policy version by defaulting to unset', () => {
    const consent = createUnsetProductConsent();
    expect(consent.version).toBe(PRODUCT_CONSENT_VERSION);
    expect(consent.policyVersion).toBe(PRODUCT_CONSENT_POLICY_VERSION);
    expect(consent.productMeasurement).toBe('unset');
  });

  it('reads only the dedicated same-origin consent cookie', () => {
    expect(getProductMeasurementConsentFromCookie('other=value; primedex-product-measurement-consent=granted')).toBe('granted');
    expect(getProductMeasurementConsentFromCookie('primedex-product-measurement-consent=denied')).toBe('denied');
    expect(getProductMeasurementConsentFromCookie('primedex-consent-v2=granted')).toBe('unset');
  });

  it('accepts only a valid, current, explicitly granted product consent', () => {
    expect(isProductConsent(grantedConsent)).toBe(true);
    vi.stubGlobal('window', {
      localStorage: { getItem: vi.fn(() => JSON.stringify(grantedConsent)) },
    });

    expect(hasGrantedProductMeasurementConsent()).toBe(true);
    expect(window.localStorage.getItem).toHaveBeenCalledWith(PRODUCT_MEASUREMENT_CONSENT_STORAGE_KEY);
    vi.unstubAllGlobals();
  });

  it('rejects absent, stale, malformed, or non-granted stored choices', () => {
    const values: Array<string | null> = [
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
    vi.unstubAllGlobals();
  });

  it('fails closed when localStorage is unavailable or throws', () => {
    vi.stubGlobal('window', {
      get localStorage() {
        throw new DOMException('Blocked', 'SecurityError');
      },
    });
    expect(hasGrantedProductMeasurementConsent()).toBe(false);

    vi.stubGlobal('window', undefined);
    expect(hasGrantedProductMeasurementConsent()).toBe(false);
    vi.unstubAllGlobals();
  });
});
