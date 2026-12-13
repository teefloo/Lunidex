import type { PostHogEventName, PostHogProperties } from './posthog-events';
import { hasGrantedProductMeasurementConsent } from './posthog-consent';

const POSTHOG_ENABLED = process.env.NEXT_PUBLIC_POSTHOG_ENABLED === 'true';
const POSTHOG_PROJECT_TOKEN = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
let postHogClientPromise: Promise<typeof import('./posthog-client')> | undefined;

function loadPostHogClient(): Promise<typeof import('./posthog-client')> {
  if (!postHogClientPromise) {
    postHogClientPromise = import('./posthog-client').catch((error: unknown) => {
      postHogClientPromise = undefined;
      throw error;
    });
  }
  return postHogClientPromise;
}

/**
 * Keep optional analytics out of route-critical bundles. The PostHog client
 * module is imported only after the visitor has opted in.
 */
export function capturePostHogEvent(
  event: PostHogEventName,
  properties: PostHogProperties = {},
): void {
  // Check consent at event time so pre-consent events are never queued while
  // the dynamic client chunk is loading.
  if (
    typeof window === 'undefined'
    || !POSTHOG_ENABLED
    || !POSTHOG_PROJECT_TOKEN
    || !hasGrantedProductMeasurementConsent()
  ) return;

  void loadPostHogClient()
    .then((client) => {
      // Consent can be withdrawn while the async chunk is loading.
      if (!hasGrantedProductMeasurementConsent()) return;
      if (!client.isPostHogEnabled()) return;
      client.capturePostHogEvent(event, properties);
    })
    .catch(() => {
      // Optional telemetry must not change product behavior.
    });
}
