-- Reconcile 0009's non-user refresh queue. Existing rows are preserved;
-- unknown/incomplete populated shapes fail closed instead of guessing keys.
begin;

set local lock_timeout = '1s';

do $$
declare
  target_relation regclass := to_regclass('public.tcg_price_history_refresh_targets');
  missing_columns integer;
  extra_columns integer;
  incompatible_columns integer;
  existing_comment text;
  relation_kind "char";
  relation_persistence "char";
  row_security boolean;
  force_row_security boolean;
  is_partition boolean;
begin
  if target_relation is not null then
    select c.relkind, c.relpersistence, c.relrowsecurity,
      c.relforcerowsecurity, c.relispartition
    into relation_kind, relation_persistence, row_security,
      force_row_security, is_partition
    from pg_catalog.pg_class c
    where c.oid = target_relation;

    if relation_kind <> 'r' or relation_persistence <> 'p'
      or row_security or force_row_security or is_partition then
      raise exception '0012 found an unexpected refresh-target relation form; manual review required';
    end if;

    execute 'lock table public.tcg_price_history_refresh_targets in access exclusive mode';

    -- Recheck after acquiring the relation lock so concurrent DDL cannot make
    -- the preflight stale before the migration proceeds.
    select c.relkind, c.relpersistence, c.relrowsecurity,
      c.relforcerowsecurity, c.relispartition
    into relation_kind, relation_persistence, row_security,
      force_row_security, is_partition
    from pg_catalog.pg_class c
    where c.oid = target_relation;

    if relation_kind <> 'r' or relation_persistence <> 'p'
      or row_security or force_row_security or is_partition
      or exists (
        select 1 from pg_catalog.pg_trigger t
        where t.tgrelid = target_relation and not t.tgisinternal
      )
      or exists (select 1 from pg_catalog.pg_policy p where p.polrelid = target_relation)
      or exists (
        select 1 from pg_catalog.pg_rewrite r
        where r.ev_class = target_relation and r.rulename <> '_RETURN'
      )
      or exists (
        select 1 from pg_catalog.pg_inherits i
        where i.inhrelid = target_relation or i.inhparent = target_relation
      ) then
      raise exception '0012 found RLS, policies, triggers, or an unexpected refresh-target relation form; manual review required';
    end if;

    select count(*) into missing_columns
    from (values
      ('card_id'),
      ('card_language'),
      ('last_seen_at'),
      ('last_checked_at')
    ) as expected(column_name)
    where not exists (
      select 1
      from pg_catalog.pg_attribute a
      where a.attrelid = target_relation
        and a.attname = expected.column_name
        and a.attnum > 0
        and not a.attisdropped
    );

    if missing_columns > 0 and exists (
      select 1 from public.tcg_price_history_refresh_targets limit 1
    ) then
      raise exception '0012 found populated refresh targets with missing columns; manual review required';
    end if;

    select count(*) into extra_columns
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'tcg_price_history_refresh_targets'
      and column_name not in ('card_id', 'card_language', 'last_seen_at', 'last_checked_at');

    if extra_columns > 0 then
      raise exception '0012 found unexpected refresh target columns; manual review required';
    end if;

    with expected(column_name, data_type, is_nullable, column_default) as (
      values
        ('card_id', 'text', 'NO', null::text),
        ('card_language', 'text', 'NO', null::text),
        ('last_seen_at', 'timestamp with time zone', 'NO', 'now()'),
        ('last_checked_at', 'timestamp with time zone', 'YES', null::text)
    )
    select count(*) into incompatible_columns
    from information_schema.columns actual
    join expected on expected.column_name = actual.column_name
    where actual.table_schema = 'public'
      and actual.table_name = 'tcg_price_history_refresh_targets'
      and (
        actual.data_type is distinct from expected.data_type
        or actual.is_nullable is distinct from expected.is_nullable
        or actual.column_default is distinct from expected.column_default
      );

    if incompatible_columns > 0 then
      raise exception '0012 found incompatible refresh target column metadata; manual review required';
    end if;

    existing_comment := obj_description(target_relation::oid, 'pg_class');
    if existing_comment is not null and existing_comment <>
      'Recently consulted localized card IDs for the capped daily TCGdex/Cardmarket price refresh; contains no user identity.' then
      raise exception '0012 found an existing refresh target comment; manual review required';
    end if;
  end if;
end;
$$;

create table if not exists public.tcg_price_history_refresh_targets (
  card_id text not null,
  card_language text not null,
  last_seen_at timestamptz not null default now(),
  last_checked_at timestamptz
);

-- A partially created but empty table can be completed without inventing
-- values. If it contains rows and misses a column, the guard above stops.
alter table public.tcg_price_history_refresh_targets
  add column if not exists card_id text not null;
alter table public.tcg_price_history_refresh_targets
  add column if not exists card_language text not null;
alter table public.tcg_price_history_refresh_targets
  add column if not exists last_seen_at timestamptz not null default now();
alter table public.tcg_price_history_refresh_targets
  add column if not exists last_checked_at timestamptz;

do $$
declare
  null_values boolean;
  actual_column_count integer;
begin
  select count(*) into actual_column_count
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'tcg_price_history_refresh_targets';

  if actual_column_count <> 4 then
    raise exception '0012 found an unexpected refresh target column set; manual review required';
  end if;

  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'tcg_price_history_refresh_targets'
      and case column_name
        when 'card_id' then data_type <> 'text'
        when 'card_language' then data_type <> 'text'
        when 'last_seen_at' then data_type <> 'timestamp with time zone'
        when 'last_checked_at' then data_type <> 'timestamp with time zone'
        else true
      end
  ) then
    raise exception '0012 found an incompatible refresh target column type; manual review required';
  end if;

  select exists (
    select 1
    from public.tcg_price_history_refresh_targets
    where card_id is null or card_language is null or last_seen_at is null
  ) into null_values;

  if null_values then
    raise exception '0012 found null values in required refresh target columns; manual review required';
  end if;
end;
$$;

do $$
declare
  primary_key_count integer;
  expected_primary_key boolean;
  constraint_definition text;
begin
  select count(*) into primary_key_count
  from pg_catalog.pg_constraint c
  where c.conrelid = 'public.tcg_price_history_refresh_targets'::regclass
    and c.contype = 'p';

  select exists (
    select 1
    from pg_catalog.pg_constraint c
    where c.conrelid = 'public.tcg_price_history_refresh_targets'::regclass
      and c.contype = 'p'
      and c.conkey = array[
        (select attnum from pg_catalog.pg_attribute
          where attrelid = c.conrelid and attname = 'card_id' and not attisdropped),
        (select attnum from pg_catalog.pg_attribute
          where attrelid = c.conrelid and attname = 'card_language' and not attisdropped)
      ]::smallint[]
  ) into expected_primary_key;

  if primary_key_count = 0 then
    alter table public.tcg_price_history_refresh_targets
      add constraint tcg_price_history_refresh_targets_pkey
      primary key (card_id, card_language);
  elsif primary_key_count <> 1 or not expected_primary_key then
    raise exception '0012 found an incompatible refresh target primary key; manual review required';
  end if;

  if exists (
    select 1
    from pg_catalog.pg_constraint c
    where c.conrelid = 'public.tcg_price_history_refresh_targets'::regclass
      and c.contype = 'c'
      and c.conname not in (
        'tcg_price_history_refresh_targets_card_id_check',
        'tcg_price_history_refresh_targets_card_language_check'
      )
  ) then
    raise exception '0012 found an unexpected refresh target check constraint; manual review required';
  end if;

  select regexp_replace(
    replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
      '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', ''),
    '[[:space:]]', '', 'g'
  ) into constraint_definition
  from pg_catalog.pg_constraint c
  where c.conrelid = 'public.tcg_price_history_refresh_targets'::regclass
    and c.conname = 'tcg_price_history_refresh_targets_card_id_check';

  if not found then
    alter table public.tcg_price_history_refresh_targets
      add constraint tcg_price_history_refresh_targets_card_id_check
      check (char_length(card_id) between 1 and 128) not valid;
  elsif constraint_definition <> 'checkchar_lengthcard_id>=1andchar_lengthcard_id<=128' then
    raise exception '0012 found an incompatible card_id check; manual review required';
  end if;

  select regexp_replace(
    replace(replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)),
      '[[:space:]()]', '', 'g'), '::text[]', ''), '::text', ''),
    '[[:space:]]', '', 'g'
  ) into constraint_definition
  from pg_catalog.pg_constraint c
  where c.conrelid = 'public.tcg_price_history_refresh_targets'::regclass
    and c.conname = 'tcg_price_history_refresh_targets_card_language_check';

  if not found then
    alter table public.tcg_price_history_refresh_targets
      add constraint tcg_price_history_refresh_targets_card_language_check
      check (card_language in (
        'en', 'fr', 'es', 'it', 'pt', 'pt-br', 'pt-pt', 'de', 'nl', 'pl', 'ru', 'ja', 'ko', 'zh-tw', 'id', 'th', 'zh-cn'
      )) not valid;
  elsif constraint_definition <> 'checkcard_language=anyarray[''en'',''fr'',''es'',''it'',''pt'',''pt-br'',''pt-pt'',''de'',''nl'',''pl'',''ru'',''ja'',''ko'',''zh-tw'',''id'',''th'',''zh-cn'']' then
    raise exception '0012 found an incompatible card_language check; manual review required';
  end if;
end;
$$;

alter table public.tcg_price_history_refresh_targets
  validate constraint tcg_price_history_refresh_targets_card_id_check;
alter table public.tcg_price_history_refresh_targets
  validate constraint tcg_price_history_refresh_targets_card_language_check;

create index if not exists tcg_price_history_refresh_targets_due_idx
  on public.tcg_price_history_refresh_targets
    (last_checked_at asc nulls first, last_seen_at desc, card_id, card_language);
create index if not exists tcg_price_history_refresh_targets_seen_idx
  on public.tcg_price_history_refresh_targets (last_seen_at);

do $$
declare
  indexes_valid boolean;
begin
  select count(*) = 2 and bool_and(
    i.indisvalid and i.indisready
    and am.amname = 'btree'
    and not i.indisunique
    and i.indpred is null
    and case index_relation.relname
      when 'tcg_price_history_refresh_targets_due_idx' then
        i.indnatts = 4 and i.indnkeyatts = 4
        and lower(pg_get_indexdef(i.indexrelid)) ~
          'using btree \(last_checked_at( asc)? nulls first, last_seen_at desc, card_id, card_language\)'
      when 'tcg_price_history_refresh_targets_seen_idx' then
        i.indnatts = 1 and i.indnkeyatts = 1
        and lower(pg_get_indexdef(i.indexrelid)) ~
          'using btree \(last_seen_at\)'
      else false
    end
  ) into indexes_valid
  from pg_catalog.pg_index i
  join pg_catalog.pg_class index_relation on index_relation.oid = i.indexrelid
  join pg_catalog.pg_class table_relation on table_relation.oid = i.indrelid
  join pg_catalog.pg_namespace n on n.oid = table_relation.relnamespace
  join pg_catalog.pg_am am on am.oid = index_relation.relam
  where n.nspname = 'public'
    and table_relation.relname = 'tcg_price_history_refresh_targets'
    and index_relation.relname in (
      'tcg_price_history_refresh_targets_due_idx',
      'tcg_price_history_refresh_targets_seen_idx'
    );

  if indexes_valid is not true then
    raise exception '0012 could not establish the expected refresh target indexes';
  end if;
end;
$$;

do $$
begin
  if obj_description(
    'public.tcg_price_history_refresh_targets'::regclass::oid,
    'pg_class'
  ) is null then
    comment on table public.tcg_price_history_refresh_targets is
      'Recently consulted localized card IDs for the capped daily TCGdex/Cardmarket price refresh; contains no user identity.';
  end if;
end;
$$;

commit;
