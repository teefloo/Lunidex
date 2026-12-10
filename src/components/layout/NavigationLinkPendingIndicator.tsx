'use client';

import { useLinkStatus } from 'next/link';

/** Fixed-size feedback that stays out of the way when a route transition is fast. */
export function NavigationLinkPendingIndicator() {
  const { pending } = useLinkStatus();

  return (
    <span
      aria-hidden="true"
      className="navigation-link-pending"
      data-pending={pending ? 'true' : undefined}
    />
  );
}
