import { Suspense } from 'react';
import { AppRouteLoading } from '@/components/layout/AppRouteLoading';
import CompareClient from './CompareClient';

export default function ComparePage() {
  return (
    <Suspense fallback={<AppRouteLoading variant="list" />}>
      <CompareClient />
    </Suspense>
  );
}
