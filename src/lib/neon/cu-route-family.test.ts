import { describe, expect, it } from 'vitest';
import { neonTelemetryRouteFamilyForTemplate } from './cu-route-family';

describe('Neon telemetry route family mapping', () => {
  it('maps only source-defined templates to fixed low-cardinality labels', () => {
    expect(neonTelemetryRouteFamilyForTemplate('/api/tcg/sealed/market-catalogue')).toBe('sealed_catalogue_api');
    expect(neonTelemetryRouteFamilyForTemplate('/api/tcg/sealed/market-products/[id]')).toBe('sealed_product_api');
    expect(neonTelemetryRouteFamilyForTemplate('/api/tcg/price-history/:id')).toBe('price_history_api');
    expect(neonTelemetryRouteFamilyForTemplate('/api/auth/:path')).toBe('neon_auth_api');
    expect(neonTelemetryRouteFamilyForTemplate('/api/profile')).toBe('other_api');
    expect(neonTelemetryRouteFamilyForTemplate('/en/tcg/sealed/market/42')).toBe('page');
  });

  it('never promotes a runtime URL or identifier to a route-family label', () => {
    expect(neonTelemetryRouteFamilyForTemplate('/api/tcg/price-history/private-card-id')).toBe('other_api');
    expect(neonTelemetryRouteFamilyForTemplate('https://lunidex.app/api/tcg/price-history/private-card-id')).toBe('page');
  });
});
