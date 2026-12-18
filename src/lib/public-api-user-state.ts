import type { PostgresSql } from '@/lib/database/postgres';
import { getCardSnapshot, PublicCardError, type CardSnapshot } from '@/lib/public-api-tcg';
import { advanceTcgApiSyncMetadata, attachTcgApiSyncMetadata, type TcgApiState } from '@/lib/tcg-api-sync';
import { MAX_USER_STATE_BYTES } from '@/lib/user-state-limit';
import { normalizeUserStateData } from '@/lib/tcg-owned-cards';

interface UserStateRow {
  updated_at: string;
}

/** Store a narrowly scoped account change and its matching browser sync clocks. */
export async function persistTcgAccountState<T>(
  sql: PostgresSql,
  userId: string,
  keyId: string,
  mutate: (snapshot: CardSnapshot) => Promise<{
    nextState: TcgApiState;
    result: T;
    unchanged?: boolean;
  }> | {
    nextState: TcgApiState;
    result: T;
    unchanged?: boolean;
  },
): Promise<T & { updatedAt: string }> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await getCardSnapshot(sql, userId);
    const { nextState, result, unchanged } = await mutate(current);
    if (unchanged) {
      return {
        ...result,
        updatedAt: current.updatedAt ?? new Date().toISOString(),
      };
    }

    const normalized = normalizeUserStateData(nextState);
    if (!normalized) {
      throw new PublicCardError(422, 'INVALID_COLLECTION', 'The updated TCG account state is invalid.');
    }

    const metadata = advanceTcgApiSyncMetadata(
      current.metadata,
      current.state,
      normalized,
      `api:${keyId}`,
    );
    const nextData = attachTcgApiSyncMetadata(normalized, metadata);
    const serialized = JSON.stringify(nextData);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_USER_STATE_BYTES) {
      throw new PublicCardError(422, 'COLLECTION_LIMIT_REACHED', 'The synced TCG account state would exceed its size limit.');
    }

    let updatedRows: UserStateRow[];
    if (current.updatedAt === null) {
      updatedRows = await sql`
        insert into public.user_state (user_id, data)
        values (${userId}::uuid, ${serialized}::jsonb)
        on conflict (user_id) do nothing
        returning updated_at::text as updated_at
      ` as UserStateRow[];
    } else {
      updatedRows = await sql`
        update public.user_state
        set data = ${serialized}::jsonb
        where user_id = ${userId}::uuid
          and updated_at = ${current.updatedAt}::timestamptz
        returning updated_at::text as updated_at
      ` as UserStateRow[];
    }

    if (updatedRows[0]) {
      return {
        ...result,
        updatedAt: updatedRows[0].updated_at,
      };
    }
  }
  throw new PublicCardError(409, 'STATE_CONFLICT', 'The collection changed concurrently. Retry the request.');
}
