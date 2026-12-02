import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { neonTelemetryRouteFamilyForTemplate } from './cu-route-family';
import type { NeonTelemetryRouteFamily } from './cu-telemetry';

const routeTemplates = [
  ['/', 'home_page'],
  ['/en', 'home_page'],
  ['/fr', 'home_page'],
  ['/es', 'home_page'],
  ['/de', 'home_page'],
  ['/it', 'home_page'],
  ['/ja', 'home_page'],
  ['/ko', 'home_page'],
  ['/zh', 'home_page'],
  ['/u/[handle]', 'public_profile_page'],
  ['/[locale]/u/[handle]', 'public_profile_page'],
  ['/sitemap.xml', 'sitemap_index'],
  ['/sitemaps/[name]', 'sitemap_file'],
  ['/api/account', 'account_api'],
  ['/api/account/api-keys', 'account_api'],
  ['/api/account/api-keys/:id', 'account_api'],
  ['/api/account/export', 'account_api'],
  ['/api/profile', 'profile_api'],
  ['/api/friends', 'friends_api'],
  ['/api/battle/room', 'battle_room_api'],
  ['/api/quiz/attempt', 'quiz_api'],
  ['/api/quiz/leaderboard', 'quiz_api'],
  ['/api/user-state', 'user_state_api'],
  ['/api/tcg/price-alerts', 'price_alerts_api'],
  ['/api/tcg/price-history/:id', 'price_history_api'],
  ['/api/tcg/custom-collections/:id/share', 'collection_share_api'],
  ['/api/tcg/showcase/:token', 'showcase_api'],
  ['/api/push/send', 'push_api'],
  ['/api/push/subscription', 'push_api'],
  ['/api/analytics/product', 'analytics_api'],
  ['/api/cron/tcg-sealed-sync', 'cron_tcg_sync_api'],
  ['/api/cron/metrics-retention', 'cron_metrics_retention_api'],
  ['/api/v1/sealed/catalogue', 'v1_sealed_api'],
  ['/api/v1/sealed/positions', 'v1_sealed_api'],
  ['/api/v1/sealed/positions/:productId', 'v1_sealed_api'],
  ['/api/v1/sealed/transactions', 'v1_sealed_api'],
  ['/api/v1/sealed/transactions/:id', 'v1_sealed_api'],
  ['/api/v1/sealed/transactions/:id/void', 'v1_sealed_api'],
  ['/api/tcg/sealed/market-catalogue', 'sealed_catalogue_api'],
  ['/api/tcg/sealed/market-products/[id]', 'sealed_product_api'],
  ['/api/tcg/sealed/catalogue', 'sealed_catalogue_api'],
  ['/api/tcg/sealed/products/:id', 'sealed_product_api'],
  ['/api/tcg/sealed/products/:id/image', 'sealed_product_api'],
  ['/api/tcg/sealed/guide', 'sealed_catalogue_api'],
  ['/api/tcg/sealed/overview', 'sealed_catalogue_api'],
  ['/api/tcg/sealed/sources', 'sealed_catalogue_api'],
  ['/api/tcg/sealed/transactions', 'sealed_private_api'],
  ['/api/tcg/sealed/transactions/:id', 'sealed_private_api'],
  ['/api/tcg/sealed/transactions/:id/void', 'sealed_private_api'],
  ['/api/tcg/sealed/aliases/:id', 'sealed_private_api'],
  ['/api/tcg/sealed/export', 'sealed_private_api'],
  ['/api/auth/:path', 'neon_auth_api'],
  ['/api/healthz', 'health_api'],
] as const;

describe('Neon telemetry route family mapping', () => {
  it('maps source-defined route templates to fixed low-cardinality labels', () => {
    for (const [template, family] of routeTemplates) {
      expect(neonTelemetryRouteFamilyForTemplate(template), template).toBe(family);
    }
    expect(neonTelemetryRouteFamilyForTemplate('/en/tcg/sealed/market/42')).toBe('page');
  });

  it('maps all localized home roots and trailing-slash variants to the same fixed label', () => {
    for (const locale of ['en', 'fr', 'es', 'de', 'it', 'ja', 'ko', 'zh']) {
      expect(neonTelemetryRouteFamilyForTemplate(`/${locale}`)).toBe('home_page');
      expect(neonTelemetryRouteFamilyForTemplate(`/${locale}/`)).toBe('home_page');
    }
  });

  it('keeps Step B baseline route handlers and sealed-market SSR explicitly scoped', () => {
    const apiRoutes = [
      [
        '../../app/(request-rendered)/api/tcg/price-history/[cardId]/route.ts',
        "withObservedRouteHandler('/api/tcg/price-history/:id'",
      ],
      [
        '../../app/(request-rendered)/api/tcg/sealed/market-catalogue/route.ts',
        "withObservedRouteHandler('/api/tcg/sealed/market-catalogue'",
      ],
      [
        '../../app/(request-rendered)/api/tcg/sealed/market-products/[id]/route.ts',
        "withObservedRouteHandler('/api/tcg/sealed/market-products/[id]'",
      ],
    ] as const;
    for (const [file, wrapper] of apiRoutes) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8')).toContain(wrapper);
    }

    for (const file of [
      '../../app/(request-rendered)/tcg/sealed/[[...view]]/page.tsx',
      '../../app/(request-rendered)/tcg/sealed/market/SealedMarketProductPage.tsx',
    ]) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8')).toContain(
        "withNeonTelemetryRouteFamily('sealed_market_page'",
      );
    }

    const fixedServerFamilies = [
      ['../../components/home/HomeArchiveExperience.tsx', "withNeonTelemetryRouteFamily(\n    'home_page'"],
      ['../../app/(request-rendered)/u/[handle]/page.tsx', "withNeonTelemetryRouteFamily('public_profile_page'"],
      ['../../app/(request-rendered)/sitemap.xml/route.ts', "withNeonTelemetryRouteFamily('sitemap_index'"],
      ['../../app/(request-rendered)/sitemaps/[name]/route.ts', "withNeonTelemetryRouteFamily('sitemap_file'"],
    ] as const;
    for (const [file, wrapper] of fixedServerFamilies) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8')).toContain(wrapper);
    }
  });

  it('does not turn runtime IDs, tokens, query strings, or full URLs into route labels', () => {
    for (const runtimeRoute of [
      '/api/tcg/price-history/private-card-id',
      '/api/tcg/custom-collections/private-user-id/share',
      '/api/tcg/showcase/private-token',
      '/api/v1/sealed/transactions/private-transaction-id',
      '/api/account/api-keys/private-key-id',
      '/u/private-profile-handle',
      '/fr/u/private-profile-handle',
      '/sitemaps/private-sitemap-name.xml',
      'https://lunidex.app/api/tcg/price-history/private-card-id?token=private-token',
    ]) {
      expect(neonTelemetryRouteFamilyForTemplate(runtimeRoute)).toBe(
        runtimeRoute.startsWith('/api/') ? 'other_api' : 'page',
      );
    }
  });

  it('keeps every measured family aligned with the Caddy path map', () => {
    const caddyfile = readFileSync(new URL('../../../deploy/production/Caddyfile.production', import.meta.url), 'utf8');
    const mapStart = caddyfile.indexOf('map {http.request.uri.path} {http.vars.lunidex_route_family} {');
    const mapEnd = caddyfile.indexOf('map {http.request.header.User-Agent}', mapStart);
    expect(mapStart).toBeGreaterThanOrEqual(0);
    expect(mapEnd).toBeGreaterThan(mapStart);
    const routeMap = caddyfile.slice(mapStart, mapEnd);

    const families = new Set<NeonTelemetryRouteFamily>(routeTemplates.map(([, family]) => family));
    families.add('sealed_market_page');
    families.add('other_api');
    families.add('page');
    families.add('home_page');
    families.add('public_profile_page');
    families.add('sitemap_index');
    families.add('sitemap_file');
    for (const family of families) {
      expect(routeMap).toContain(` ${family}\n`);
    }
  });
});
