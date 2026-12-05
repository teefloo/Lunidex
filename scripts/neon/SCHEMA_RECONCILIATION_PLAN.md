# Neon schema reconciliation plan

## Scope and evidence

The read-only inspection on 2026-12-05 found the 0003 `collection_state` column and its physical-count helpers absent, all inspected 0007 contracts conformant, and the 0009 refresh-target relation/contracts absent. The three known migration registries were absent. This does not prove the production endpoint-to-branch mapping or historical migration order.

This local draft contains two forward-only corrections:

- `0011_repair_tcg_collection_state_projection.sql` restores the JSONB snapshot column and the three helper definitions established by 0004: `tcg_collection_cards_v3`, `physical_tcg_collection_state_count` (SQL), and `physical_tcg_owned_count` (PL/pgSQL). It creates helpers only when absent. Existing definitions must match 0004's body, argument names, and metadata exactly or the transaction fails before schema repair. It verifies the 0001 body, argument name, and metadata of `distinct_tcg_owned_count`, required by the 0004 v1 fallback, and uses an exact 0004 source fingerprint for `sync_friend_snapshots` so a comment-only mention cannot satisfy the dependency check. It backfills only null/empty projections from `card_ids`; non-empty projections remain untouched. Existing `updated_at` triggers will advance timestamps for backfilled rows.
- `0012_repair_tcg_price_history_refresh_targets.sql` creates or reconciles the non-user card/language refresh queue, preserving existing rows. It can complete an empty partial table and add missing named checks, key, and indexes. It fails closed for populated tables missing key columns, unexpected columns, incompatible types/defaults/nullability/keys/checks/comments, or rows that violate the target constraints. It does not drop or rewrite unknown objects.

Both migrations set a one-second `lock_timeout` and acquire an `ACCESS EXCLUSIVE` lock before changing an existing target table. A concurrent reader or writer therefore makes the migration fail within the configured bound. Once acquired, the lock is held to commit: 0011 covers its projection backfill, and 0012 covers constraint validation and index creation. Benchmarking in CI uses synthetic rows only; it cannot predict production duration without the real relation cardinality, storage, and load.

No object from either 0007 migration is changed. The fixture compares the 0007 `exchange_gives` column, check definition, and GIN index before and after the corrective migrations.

## 0003 diagnostic contract after 0004

The original diagnostic required `physical_tcg_collection_state_count` to be PL/pgSQL. Migration 0004 replaces it with an immutable SQL helper that counts legacy IDs, two-part tokens as one, and four-part `variant|quantity` tokens by valid quantity; malformed tokens count as zero. The diagnostic now checks the exact 0004 helper-source fingerprints and language/security metadata, and checks that `sync_friend_snapshots` uses `tcg_collection_cards_v3`.

The diagnostic reads catalog metadata and function source only. Synthetic quantity, variant, v1 fallback, and v3 normalization behavior is executed by the isolated PostgreSQL harness so that a missing production helper is reported as a failed contract instead of aborting the entire diagnostic query.

## Current inspected-main blocker

A separate strict read-only inspection through Neon MCP reports that the inspected `main` branch still has incomplete 0003 contracts, conformant 0007 contracts, absent 0009 contracts, and none of the three known migration registries. The observed `sync_friend_snapshots()` fingerprint matches none of the function definitions in 0001, 0003, or 0004. Migration 0011 requires the exact 0004 fingerprint and will abort on this observed function before it locks or repairs the collection table. Any missing helper functions tentatively created earlier in the same transaction roll back; no schema or row mutation persists. The trigger definition must not be replaced from this draft. Its repair is blocked pending a targeted review of the observed body and an explicitly approved corrective definition.

The production `NEON_DATABASE_URL` secret has not been read, and the mapping from that setting to the inspected branch remains unproven. The endpoint comparison job has not been run.

## Manual endpoint-label comparison

The workflow has a separate job guarded by all of these conditions: a `workflow_dispatch` event, dispatch from `master`, a true explicit confirmation input, and the `ovh-production` environment. That job passes the existing `NEON_DATABASE_URL` secret to a local URL parser only. It does not connect to PostgreSQL, make a DNS request, run SQL, or emit a hostname, endpoint ID, URL, credentials, or raw error. It accepts both the direct endpoint and the `-pooler` hostname for that endpoint, but requires a `.neon.tech` domain. Its only output is `endpoint_match=true|false` against the endpoint ID verified through the Neon API for branch `main`. PR runs execute only the ephemeral PostgreSQL and synthetic URL tests; they receive no production secret.

This comparison is not yet run. A true result establishes that the production connection setting names the API-verified `main` endpoint ID (direct or pooler); a false result does not establish that mapping. No database connection or schema inspection is involved.

## Required validation before any production change

1. Run the separately confirmed endpoint-label comparison. Its true result establishes that the `ovh-production` URL names the Neon API-verified endpoint ID for branch `main`, accepting either direct or pooler hostnames with a valid Neon domain. Until then, these contracts are observations about the inspected branch only.
2. Review the migration diff, lock behavior, and production contract preflight. The corrections are not automatically applied by this draft. Account for the timestamp trigger on backfilled rows.
3. Run only the 0011/0012 corrections against a verified isolated target first. Do not replay all numbered migrations against an existing database.
4. Capture before/after catalog contract results and an explicit rollback/canary plan; no production migration is authorized by this draft.

## Migration history registry

The inspected branch exposed none of `supabase_migrations.schema_migrations`, `drizzle.__drizzle_migrations`, or `public.__drizzle_migrations`; the actual historical apply order cannot be reconstructed from those catalogs. Do not fabricate historical rows or mark 0003, 0007, or 0009 applied based on filenames or current objects.

A reliable forward registry should be introduced only after the production mapping is confirmed and the migration runner is reviewed. It should record migration ID, immutable checksum, applied timestamp, and runner version in one application-owned table; use a transaction-scoped advisory lock; reject checksum drift; and record only migrations actually applied. Historical baseline/adoption needs a separate explicit reconciliation decision. The current import script iterates every ordered SQL file, so it must not be used against an existing Neon environment as a substitute for a ledger.

## CI coverage

`.github/workflows/neon-migration-contracts.yml` runs for migration/diagnostic/harness changes or manual dispatch. The pull-request job uses a PostgreSQL 17 service with a synthetic test-only password and no secrets. It covers a fresh baseline, an incomplete but repairable schema, and an already-compliant schema; repeated application; exact 0004 helper preservation; quantity/variant semantics; 0007 preservation; fail-closed incompatible arguments, functions, and schemas; unchanged compliant checks; late-failure transaction rollback; lock-timeout behavior; and a 5,000-row-per-table synthetic timing measurement. Synthetic URL tests cover direct and pooler matching plus non-Neon rejection. The timing is descriptive of the runner fixture only.

The manual endpoint job is separate, confirmed, master-only, and uses `ovh-production` solely for the boolean URL-label comparison described above. Neither workflow job applies migrations to Neon.
