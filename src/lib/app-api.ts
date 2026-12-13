'use client';

import { isLikelyNetworkError, reportHttpFailure, type ObservabilityContext } from '@/lib/sentry-observability';

/**
 * Calls an application API route with the same-origin Better Auth session
 * cookie. Database credentials never enter this browser-side helper or bundle.
 */
export async function fetchAppApi(
  input: RequestInfo | URL,
  init: RequestInit = {},
  observability: Partial<Pick<ObservabilityContext, 'feature' | 'operation'>> = {},
): Promise<Response> {
  const requestUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const route = requestUrl.split(/[?#]/, 1)[0] ?? requestUrl;
  const feature = observability.feature ?? route.split('/').filter(Boolean)[1] ?? 'application-api';
  const method = (init.method ?? 'GET').toUpperCase();

  try {
    const headers = new Headers(init.headers);
    const response = await fetch(input, { ...init, headers, credentials: 'same-origin' });
    if (response.status >= 500) {
      reportHttpFailure(new Error('Application API request failed'), {
        feature,
        route,
        method,
        status: response.status,
        operation: observability.operation,
      });
    }
    return response;
  } catch (error) {
    reportHttpFailure(error, {
      feature,
      route,
      method,
      operation: observability.operation,
      ...(isLikelyNetworkError(error) ? { service: 'application-api' } : {}),
    });
    throw error;
  }
}
