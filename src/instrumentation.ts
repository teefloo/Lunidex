import * as Sentry from '@sentry/nextjs';
import { capturePostHogServerException } from '@/lib/posthog-server';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('../sentry.server.config');

    const { isNeonCuTelemetryConfigured } = await import('./lib/neon/cu-telemetry');
    if (isNeonCuTelemetryConfigured()) {
      const { installNeonCuRouteInstrumentation } = await import('./lib/neon/cu-telemetry-node');
      installNeonCuRouteInstrumentation();
    }

    if (process.env.NODE_ENV === 'production'
      && process.env.LUNIDEX_HEAP_SAMPLER_DIAGNOSTIC === 'enabled') {
      const { startHeapAllocationSampler } = await import('./lib/server/heap-allocation-sampler');
      startHeapAllocationSampler();
    }
  }

  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('../sentry.edge.config');
  }
}

export async function onRequestError(...args: Parameters<typeof Sentry.captureRequestError>): Promise<void> {
  const [error, request, context] = args;
  Sentry.captureRequestError(...args);

  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  await capturePostHogServerException(error, {
    feature: 'next-request',
    route: context.routePath,
    operation: 'request-error',
    request,
    routerKind: context.routerKind,
    routeType: context.routeType,
  });
}
