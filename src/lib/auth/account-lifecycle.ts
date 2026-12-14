import type { PostgresSql } from '@/lib/database/postgres';

/** Erases application records before Better Auth removes the identity. */
export async function removeApplicationData(sql: PostgresSql, userId: string): Promise<void> {
  await sql.transaction((tx) => [
    tx`delete from public.api_idempotency where user_id = ${userId}::uuid`,
    tx`delete from public.api_keys where user_id = ${userId}::uuid`,
    tx`delete from public.api_quota_buckets where subject_key = 'user:' || ${userId}::uuid::text`,
    tx`delete from public.battle_rooms where player1_id = ${userId}::uuid or player2_id = ${userId}::uuid`,
    tx`delete from public.friendships where requester_id = ${userId}::uuid or addressee_id = ${userId}::uuid`,
    tx`delete from public.user_state where user_id = ${userId}::uuid`,
    tx`delete from public.profiles where id = ${userId}::uuid`,
    tx`delete from public.quiz_scores where user_id = ${userId}::uuid`,
    tx`delete from public.quiz_attempts where user_id = ${userId}::uuid`,
    tx`delete from public.tcg_price_alerts where user_id = ${userId}::uuid`,
    tx`delete from public.tcg_sealed_portfolio_daily where user_id = ${userId}::uuid`,
    tx`delete from public.tcg_sealed_audit where user_id = ${userId}::uuid`,
    tx`delete from public.tcg_sealed_allocations where user_id = ${userId}::uuid`,
    tx`delete from public.tcg_sealed_aliases where user_id = ${userId}::uuid`,
    tx`delete from public.tcg_sealed_transactions where user_id = ${userId}::uuid`,
    tx`delete from public.tcg_sealed_user_revisions where user_id = ${userId}::uuid`,
    tx`delete from public.user_push_subscriptions where user_id = ${userId}::uuid`,
    tx`delete from public.friend_directory where user_id = ${userId}::uuid`,
    tx`delete from public.friend_collection_snapshots where user_id = ${userId}::uuid`,
    tx`delete from public.friend_deck_snapshots where user_id = ${userId}::uuid`,
  ]);
}

/** Keeps the UUID tombstone so deleted users cannot be recreated on sign-in. */
export async function markAppAccountDeleted(sql: PostgresSql, userId: string): Promise<void> {
  await sql`
    update app.users
    set deletion_state = 'deleted',
        deleted_at = coalesce(deleted_at, now()),
        deletion_completed_at = now()
    where id = ${userId}::uuid
  `;
}
