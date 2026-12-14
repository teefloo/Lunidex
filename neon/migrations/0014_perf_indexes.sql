-- Performance indexes for public sealed catalogue search and recent price lookups.
-- Note: CREATE INDEX CONCURRENTLY cannot run inside a transaction block.

create extension if not exists pg_trgm;

create index concurrently if not exists tcg_sealed_price_snapshots_source_at_idx
  on public.tcg_sealed_price_snapshots (source_at)
  where trend_cents > 0;

create index concurrently if not exists tcg_sealed_products_active_category_idx
  on public.tcg_sealed_products (active, category_id, expansion_id);

create index concurrently if not exists tcg_sealed_products_name_trgm_idx
  on public.tcg_sealed_products using gin (lower(name) gin_trgm_ops);
