-- Additive storage for exchanges that give more than one sealed product.
-- The original singular columns remain populated with the first leg so old
-- readers continue to recognize and display legacy-compatible exchanges.

begin;

alter table public.tcg_sealed_transactions
  add column if not exists exchange_gives jsonb;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'tcg_sealed_transactions_exchange_gives_shape_check'
      and conrelid = 'public.tcg_sealed_transactions'::regclass
  ) then
    alter table public.tcg_sealed_transactions
      add constraint tcg_sealed_transactions_exchange_gives_shape_check
      check (
        exchange_gives is null
        or (
          kind = 'exchange'
          and case
            when jsonb_typeof(exchange_gives) = 'array'
              then jsonb_array_length(exchange_gives) between 1 and 100
            else false
          end
        )
      );
  end if;
end
$$;

create index if not exists tcg_sealed_transactions_user_exchange_gives_idx
  on public.tcg_sealed_transactions using gin (exchange_gives jsonb_path_ops);

alter table public.tcg_sealed_allocations
  add column if not exists exchange_give_index smallint;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'tcg_sealed_allocations_exchange_give_index_check'
      and conrelid = 'public.tcg_sealed_allocations'::regclass
  ) then
    alter table public.tcg_sealed_allocations
      add constraint tcg_sealed_allocations_exchange_give_index_check
      check (exchange_give_index is null or exchange_give_index >= 0);
  end if;
end
$$;

update public.tcg_sealed_allocations a
set exchange_give_index = 0
from public.tcg_sealed_transactions t
where t.id = a.sale_id
  and t.user_id = a.user_id
  and t.kind = 'exchange'
  and a.exchange_give_index is null;

create index if not exists tcg_sealed_allocations_exchange_give_idx
  on public.tcg_sealed_allocations (sale_id, exchange_give_index)
  where exchange_give_index is not null;

comment on column public.tcg_sealed_transactions.exchange_gives is
  'Ordered outgoing legs for an exchange; null on older records and non-exchanges.';
comment on column public.tcg_sealed_allocations.exchange_give_index is
  'Zero-based outgoing exchange leg index; null for sale allocations.';

commit;
