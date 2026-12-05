import { flushSentryEvents, reportHttpFailure, reportSentryException } from '@/lib/sentry-observability';
import { capturePostHogServerException } from '@/lib/posthog-server';

export interface ObservedRouteHandlerOptions {
  /**
   * Statuses whose response failures are already reported with their original
   * exception by the handler. Avoid creating a second synthetic Sentry issue.
   */
  skipSentryResponseFailureStatuses?: readonly number[];
  /** Summarize thrown failures before sending them to observability services. */
  safeFailureDiagnostics?: boolean;
}

interface SafeRouteFailureDiagnostic {
  errorType: string;
  sqlState?: string;
}

const observedFailureDiagnostics = new WeakMap<Response, SafeRouteFailureDiagnostic>();
const SAFE_ERROR_TYPE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;
// Checking both shape and PostgreSQL's known classes excludes unrelated codes such as EPIPE.
const SQLSTATE_CLASSES = new Set([
  '00', '01', '02', '03', '08', '09', '0A', '0B', '0F', '0L', '0P', '0Z',
  '20', '21', '22', '23', '24', '25', '26', '27', '28', '2B', '2D', '2F',
  '34', '38', '39', '3B', '3D', '3F', '40', '42', '44', '53', '54', '55',
  '57', '58', '72', 'F0', 'HV', 'P0', 'XX',
]);

function classifyRouteFailure(error: unknown): SafeRouteFailureDiagnostic {
  if (!(error instanceof Error)) return { errorType: 'UnknownError' };

  let errorType = 'Error';
  let sqlState: string | undefined;
  try {
    const constructorName = error.constructor.name;
    if (SAFE_ERROR_TYPE.test(constructorName)) errorType = constructorName;
    const code = (error as Error & { code?: unknown }).code;
    if (typeof code === 'string'
      && SQLSTATE_PATTERN.test(code)
      && SQLSTATE_CLASSES.has(code.slice(0, 2))) {
      sqlState = code;
    }
  } catch {
    return { errorType: 'UnknownError' };
  }

  return { errorType, ...(sqlState ? { sqlState } : {}) };
}

function createSafeRouteFailureError(diagnostic: SafeRouteFailureDiagnostic): Error {
  const suffix = diagnostic.sqlState ? `; SQLSTATE ${diagnostic.sqlState}` : '';
  const error = new Error(`Observed route failure (${diagnostic.errorType}${suffix})`);
  error.name = diagnostic.errorType;
  return error;
}

function reportSafeRouteFailure(
  diagnostic: SafeRouteFailureDiagnostic,
  context: { feature: string; route: string; method?: string; status?: number; operation: string },
): Error {
  const safeError = createSafeRouteFailureError(diagnostic);
  reportSentryException(safeError, {
    ...context,
    kind: 'route-failure',
    error_type: diagnostic.errorType,
    ...(diagnostic.sqlState ? { sqlstate: diagnostic.sqlState } : {}),
  });
  return safeError;
}

/** Associate a caught cause with a response without exposing it in HTTP headers or body. */
export function markObservedRouteFailure<T extends Response>(response: T, error: unknown): T {
  observedFailureDiagnostics.set(response, classifyRouteFailure(error));
  return response;
}

export function withObservedRouteHandler<F extends (...args: never[]) => Response | Promise<Response>>(
  route: string,
  feature: string,
  handler: F,
  options: ObservedRouteHandlerOptions = {},
): (...args: Parameters<F>) => Promise<Awaited<ReturnType<F>>> {
  return async (...args: Parameters<F>): Promise<Awaited<ReturnType<F>>> => {
    const requestCandidate = args[0] as unknown;
    const request = requestCandidate && typeof requestCandidate === 'object' && 'method' in requestCandidate
      && typeof requestCandidate.method === 'string'
      ? requestCandidate as { method: string; url?: string; headers?: Headers | Record<string, string | string[] | undefined> }
      : undefined;
    try {
      const response = await handler(...args);
      if (response.status >= 500) {
        if (!options.skipSentryResponseFailureStatuses?.includes(response.status)) {
          const context = {
            feature,
            route,
            method: request?.method,
            status: response.status,
            operation: 'route-handler',
          };
          const diagnostic = options.safeFailureDiagnostics
            ? observedFailureDiagnostics.get(response)
            : undefined;
          if (diagnostic) reportSafeRouteFailure(diagnostic, context);
          else reportHttpFailure(new Error('Route handler returned a server failure'), context);
        }
        await capturePostHogServerException(new Error('Route handler returned a server failure'), {
          feature,
          route,
          method: request?.method,
          status: response.status,
          operation: 'route-handler',
          request,
        });
      }
      // Optional upstream failures can intentionally return 200. Their queued
      // reports still need a bounded delivery opportunity before the response.
      await flushSentryEvents();
      return response as Awaited<ReturnType<F>>;
    } catch (error) {
      const context = {
        feature,
        route,
        method: request?.method,
        operation: 'route-handler',
      };
      const safeError = options.safeFailureDiagnostics
        ? reportSafeRouteFailure(classifyRouteFailure(error), context)
        : error;
      if (!options.safeFailureDiagnostics) reportSentryException(error, context);
      await capturePostHogServerException(safeError, {
        feature,
        route,
        method: request?.method,
        operation: 'route-handler',
        request,
      });
      await flushSentryEvents();
      throw error;
    }
  };
}
