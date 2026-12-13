'use client';

import { useSupabaseSync } from '@/lib/supabase/useSupabaseSync';

export function AccountSyncBridge() {
  useSupabaseSync();
  return null;
}
