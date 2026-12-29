import { Suspense } from 'react';
import { AppRouteLoading } from '@/components/layout/AppRouteLoading';
import TeamClient from './TeamClient';

export default function TeamPage() {
  return (
    <Suspense fallback={<AppRouteLoading variant="list" />}>
      <TeamClient />
    </Suspense>
  );
}
