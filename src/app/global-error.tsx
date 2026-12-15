'use client';

import { useEffect } from 'react';
import { THEME_INIT_SCRIPT } from '@/lib/theme';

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
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          id="primedex-theme-init"
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
        <style>{`
          :root {
            --bg: #f7f5ef;
            --fg: #252831;
            --btn-bg: #5140ad;
            --btn-fg: #ffffff;
          }
          html.dark {
            --bg: #151820;
            --fg: #f1f0ed;
            --btn-bg: #c9b8ff;
            --btn-fg: #211a43;
          }
          html, body {
            margin: 0;
            background: var(--bg);
            color: var(--fg);
            font-family: system-ui, sans-serif;
          }
        `}</style>
      </head>
      <body>
        <main style={{ display: 'grid', minHeight: '100vh', placeItems: 'center', padding: '2rem', textAlign: 'center' }}>
          <div>
            <p style={{ letterSpacing: '0.14em', textTransform: 'uppercase', opacity: 0.7 }}>Lunidex</p>
            <h1>Something went wrong</h1>
            <button
              type="button"
              onClick={() => reset()}
              style={{ cursor: 'pointer', border: 0, borderRadius: 8, padding: '0.75rem 1rem', fontWeight: 700, background: 'var(--btn-bg)', color: 'var(--btn-fg)' }}
            >
              Try again
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
