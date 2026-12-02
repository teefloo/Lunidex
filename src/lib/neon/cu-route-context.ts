import { AsyncLocalStorage } from 'node:async_hooks';
import type { NeonTelemetryRouteFamily } from './cu-telemetry';

// Node-only module. It is imported by Route Handlers/Server Components and by
// the Node runtime bootstrap, never by browser-facing API or component modules.
const routeFamilyStorage = new AsyncLocalStorage<NeonTelemetryRouteFamily>();

export function getCurrentNeonTelemetryRouteFamily(): NeonTelemetryRouteFamily {
  return routeFamilyStorage.getStore() ?? 'unscoped';
}

export function withNeonTelemetryRouteFamily<T>(
  routeFamily: Exclude<NeonTelemetryRouteFamily, 'unscoped'>,
  operation: () => T,
): T {
  return routeFamilyStorage.run(routeFamily, operation);
}
