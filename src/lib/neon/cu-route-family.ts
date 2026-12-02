import type { NeonTelemetryRouteFamily } from './cu-telemetry';

/**
 * Maps source-defined route templates to the same fixed labels used by the
 * Caddy access log. Runtime URLs and identifiers are never inspected.
 */
export function neonTelemetryRouteFamilyForTemplate(
  route: string,
): Exclude<NeonTelemetryRouteFamily, 'unscoped'> {
  switch (route) {
    case '/':
    case '/en':
    case '/en/':
    case '/fr':
    case '/fr/':
    case '/es':
    case '/es/':
    case '/de':
    case '/de/':
    case '/it':
    case '/it/':
    case '/ja':
    case '/ja/':
    case '/ko':
    case '/ko/':
    case '/zh':
    case '/zh/':
      return 'home_page';
    case '/u/[handle]':
    case '/[locale]/u/[handle]':
      return 'public_profile_page';
    case '/sitemap.xml':
      return 'sitemap_index';
    case '/sitemaps/[name]':
      return 'sitemap_file';
    case '/api/account':
    case '/api/account/api-keys':
    case '/api/account/api-keys/:id':
    case '/api/account/export':
      return 'account_api';
    case '/api/profile':
      return 'profile_api';
    case '/api/friends':
      return 'friends_api';
    case '/api/battle/room':
      return 'battle_room_api';
    case '/api/quiz/attempt':
    case '/api/quiz/leaderboard':
      return 'quiz_api';
    case '/api/user-state':
      return 'user_state_api';
    case '/api/tcg/price-alerts':
      return 'price_alerts_api';
    case '/api/tcg/custom-collections/:id/share':
      return 'collection_share_api';
    case '/api/tcg/showcase/:token':
      return 'showcase_api';
    case '/api/push/send':
    case '/api/push/subscription':
      return 'push_api';
    case '/api/analytics/product':
      return 'analytics_api';
    case '/api/cron/tcg-sealed-sync':
      return 'cron_tcg_sync_api';
    case '/api/cron/metrics-retention':
      return 'cron_metrics_retention_api';
    case '/api/v1/sealed/catalogue':
    case '/api/v1/sealed/positions':
    case '/api/v1/sealed/positions/:productId':
    case '/api/v1/sealed/transactions':
    case '/api/v1/sealed/transactions/:id':
    case '/api/v1/sealed/transactions/:id/void':
      return 'v1_sealed_api';
    case '/api/tcg/sealed/market-catalogue':
    case '/api/tcg/sealed/catalogue':
    case '/api/tcg/sealed/guide':
    case '/api/tcg/sealed/overview':
    case '/api/tcg/sealed/sources':
      return 'sealed_catalogue_api';
    case '/api/tcg/sealed/products/:id':
    case '/api/tcg/sealed/products/:id/image':
    case '/api/tcg/sealed/market-products/[id]':
      return 'sealed_product_api';
    case '/api/tcg/sealed/transactions':
    case '/api/tcg/sealed/transactions/:id':
    case '/api/tcg/sealed/transactions/:id/void':
    case '/api/tcg/sealed/aliases/:id':
    case '/api/tcg/sealed/export':
      return 'sealed_private_api';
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
