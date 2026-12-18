-- Multi-instance rate-limit bucket storage (idempotent).
-- Used by src/lib/rate-limit-store.ts once applied in production.

create table if not exists public.rate_limit_buckets (
  bucket_key text not null,
  window_start timestamptz not null,
  hit_count integer not null default 1 check (hit_count > 0),
  expires_at timestamptz not null,
  primary key (bucket_key, window_start)
);

create index if not exists rate_limit_buckets_expires_at_idx
  on public.rate_limit_buckets (expires_at);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'lunidex_ovh_runtime') then
    grant select, insert, update, delete on public.rate_limit_buckets to lunidex_ovh_runtime;
  end if;
end
$$;
