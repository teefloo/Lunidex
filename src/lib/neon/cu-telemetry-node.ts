import { neonConfig } from '@neondatabase/serverless';
import { getCurrentNeonTelemetryRouteFamily } from './cu-route-context';
import { installNeonSqlFetchInstrumentation, setNeonTelemetryRouteFamilyProvider } from './cu-telemetry';

/** Called only from the Next instrumentation Node runtime branch. */
export function installNeonCuRouteInstrumentation(): void {
  setNeonTelemetryRouteFamilyProvider(getCurrentNeonTelemetryRouteFamily);
  installNeonSqlFetchInstrumentation({
    get: () => neonConfig.fetchFunction as typeof fetch | undefined,
    set: (fetchFunction) => {
      neonConfig.fetchFunction = fetchFunction;
    },
  });
}
