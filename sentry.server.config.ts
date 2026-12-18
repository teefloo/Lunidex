import * as Sentry from '@sentry/nextjs';

import { SENTRY_DATA_COLLECTION, scrubSentryEvent } from './src/lib/sentry-common';

const dsn = process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN;
const environment = process.env.SENTRY_ENVIRONMENT
  ?? process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT
  ?? process.env.NODE_ENV
  ?? 'development';
Sentry.init({
  dsn,
  enabled: Boolean(dsn),
  release: process.env.SENTRY_RELEASE ?? process.env.NEXT_PUBLIC_APP_RELEASE,
  environment,
  dataCollection: SENTRY_DATA_COLLECTION,
  // Error events remain unsampled; only performance transactions are reduced
  // to keep production tracing focused on actionable transaction samples.
  tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.02 : 0,
  beforeSend: scrubSentryEvent,
  initialScope: {
    tags: {
      app: 'lunidex',
      runtime: 'nodejs',
    },
  },
});
