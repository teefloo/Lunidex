import type { NeonTelemetryRouteFamily } from './cu-telemetry';

/**
 * Maps source-defined route templates to the same fixed labels used by the
 * Caddy access log. Runtime URLs and identifiers are never inspected.
 */
export function neonTelemetryRouteFamilyForTemplate(
  route: string,
): Exclude<NeonTelemetryRouteFamily, 'unscoped'> {
  switch (route) {
    case '/api/tcg/sealed/market-catalogue':
      return 'sealed_catalogue_api';
    case '/api/tcg/sealed/market-products/[id]':
      return 'sealed_product_api';
    case '/api/tcg/price-history/:id':
      return 'price_history_api';
    case '/api/auth/:path':
      return 'neon_auth_api';
    case '/api/healthz':
      return 'health_api';
    default:
      return route.startsWith('/api/') ? 'other_api' : 'page';
  }
}
