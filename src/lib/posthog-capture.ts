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

/** Load the optional PostHog client only after product-measurement consent. */
export function capturePostHogEvent(
  event: PostHogEventName,
  properties: PostHogProperties = {},
): void {
  if (
    typeof window === 'undefined'
    || !POSTHOG_ENABLED
    || !POSTHOG_PROJECT_TOKEN
    || !hasGrantedProductMeasurementConsent()
  ) return;

  void loadPostHogClient()
    .then((client) => {
      if (!hasGrantedProductMeasurementConsent()) return;
      if (!client.isPostHogEnabled()) return;
      client.capturePostHogEvent(event, properties);
    })
    .catch(() => {
      // Optional telemetry must not change product behavior.
    });
}
