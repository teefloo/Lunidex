-- Complementary Poképédia metadata for Pokémon sealed products (idempotent).
--
-- Source attribution: Poképédia (https://www.pokepedia.fr), CC BY-NC-SA 3.0.
-- Cardmarket remains the catalogue/pricing source of truth; this table only
-- stores verified FR/EU enrichment matched with certainty.

begin;

create table if not exists public.tcg_sealed_product_metadata (
  id bigserial primary key,
  cardmarket_product_id integer not null
    references public.tcg_sealed_products (cardmarket_product_id) on delete cascade,
  source text not null default 'pokepedia'
    check (source in ('pokepedia')),
  market text not null default 'FR'
    check (char_length(market) between 2 and 16),
  variant_key text not null default 'default'
    check (char_length(variant_key) between 1 and 120),
  pokepedia_page_id integer not null check (pokepedia_page_id > 0),
  pokepedia_revision_id bigint not null check (pokepedia_revision_id > 0),
  pokepedia_title text not null check (char_length(pokepedia_title) between 1 and 500),
  source_url text not null check (source_url like 'https://www.pokepedia.fr/%'),
  license text not null default 'CC BY-NC-SA 3.0',
  name_fr text,
  name_en text,
  product_type text,
  ean text check (ean is null or ean ~ '^[0-9]{8,14}$'),
  release_date_fr text,
  release_date_precision text not null default 'unknown'
    check (release_date_precision in ('day', 'month', 'quarter', 'year', 'unknown')),
  expansions jsonb not null default '[]'::jsonb
    check (jsonb_typeof(expansions) = 'array'),
  booster_count integer check (booster_count is null or booster_count >= 0),
  boosters jsonb not null default '[]'::jsonb
    check (jsonb_typeof(boosters) = 'array'),
  promo_cards jsonb not null default '[]'::jsonb
    check (jsonb_typeof(promo_cards) = 'array'),
  is_french_exclusive boolean not null default false,
  has_jumbo_card boolean not null default false,
  has_stamped_card boolean not null default false,
  notes jsonb not null default '[]'::jsonb
    check (jsonb_typeof(notes) = 'array'),
  match_status text not null check (match_status in ('certain')),
  match_method text not null,
  match_confidence numeric(4,3) not null
    check (match_confidence >= 0 and match_confidence <= 1),
  content_hash text not null check (char_length(content_hash) = 64),
  matched_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (cardmarket_product_id, source, market, variant_key)
);

create index if not exists tcg_sealed_product_metadata_cardmarket_id_idx
  on public.tcg_sealed_product_metadata (cardmarket_product_id);
create index if not exists tcg_sealed_product_metadata_pokepedia_page_id_idx
  on public.tcg_sealed_product_metadata (pokepedia_page_id);
create index if not exists tcg_sealed_product_metadata_ean_idx
  on public.tcg_sealed_product_metadata (ean)
  where ean is not null;
create index if not exists tcg_sealed_product_metadata_promo_cards_gin_idx
  on public.tcg_sealed_product_metadata using gin (promo_cards jsonb_path_ops);

drop trigger if exists tcg_sealed_product_metadata_set_updated_at
  on public.tcg_sealed_product_metadata;
create trigger tcg_sealed_product_metadata_set_updated_at
before update on public.tcg_sealed_product_metadata
for each row execute function public.set_updated_at();

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'lunidex_ovh_runtime') then
    grant select, insert, update, delete on public.tcg_sealed_product_metadata to lunidex_ovh_runtime;
    grant usage, select on sequence public.tcg_sealed_product_metadata_id_seq to lunidex_ovh_runtime;
  end if;
end
$$;

commit;
