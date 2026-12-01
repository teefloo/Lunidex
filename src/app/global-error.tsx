'use client';

import { useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    const context = {
      feature: 'route-boundary',
      route: window.location.pathname,
      operation: 'global-error',
    };

    void Promise.all([
      import('@/lib/sentry-observability').then(({ reportSentryException }) => reportSentryException(error, context)),
      import('@/lib/posthog-client').then(({ capturePostHogException }) => capturePostHogException(error, context)),
    ]).catch(() => {
      // Optional telemetry must never prevent the global recovery UI.
    });
  }, [error]);

  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif', background: '#151820', color: '#F1F0ED' }}>
        <main style={{ display: 'grid', minHeight: '100vh', placeItems: 'center', padding: '2rem', textAlign: 'center' }}>
          <div>
            <p style={{ letterSpacing: '0.14em', textTransform: 'uppercase', opacity: 0.7 }}>Lunidex</p>
            <h1>Something went wrong</h1>
            <button
              type="button"
              onClick={() => reset()}
              style={{ cursor: 'pointer', border: 0, borderRadius: 8, padding: '0.75rem 1rem', fontWeight: 700, background: '#C9B8FF', color: '#211A43' }}
            >
              Try again
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
