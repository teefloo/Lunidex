-- Reconcile the 0003 collection projection and the helper definitions that
-- 0004 superseded. Helpers are not replaced; only an exact 0001 snapshot
-- trigger is upgraded to the exact 0004 definition after the projection exists.
begin;

set local lock_timeout = '1s';

do $$
declare
  expected_contracts jsonb := jsonb_build_array(
    jsonb_build_object(
      'signature', 'public.tcg_collection_cards_v3(jsonb)',
      'argument_name', 'p_cards',
      'return_type', 'jsonb',
      'language', 'sql',
      'body', $body$
  select coalesce(
    jsonb_agg(
      to_jsonb(
        case
          when cardinality(string_to_array(value, '|')) = 2
            then value || '|unspecified|1'
          else value
        end
      ) order by ordinal
    ),
    '[]'::jsonb
  )
  from jsonb_array_elements_text(
    case when jsonb_typeof(p_cards) = 'array' then p_cards else '[]'::jsonb end
  ) with ordinality as cards(value, ordinal);
$body$
    ),
    jsonb_build_object(
      'signature', 'public.physical_tcg_collection_state_count(jsonb)',
      'argument_name', 'p_state',
      'return_type', 'integer',
      'language', 'sql',
      'body', $body$
  select case
    when jsonb_typeof(p_state) <> 'object' then 0
    else
      (case when jsonb_typeof(p_state -> 'legacyOwnedCards') = 'array'
        then jsonb_array_length(p_state -> 'legacyOwnedCards') else 0 end)
      + (case when jsonb_typeof(p_state -> 'collectionCards') = 'array'
        then (
          select coalesce(sum(
            case
              when cardinality(string_to_array(value, '|')) = 4
                and split_part(value, '|', 4) ~ '^([1-9][0-9]{0,3}|10000)$'
                then split_part(value, '|', 4)::integer
              when cardinality(string_to_array(value, '|')) = 2 then 1
              else 0
            end
          ), 0)::integer
          from jsonb_array_elements_text(p_state -> 'collectionCards') as cards(value)
        )
        else 0 end)
  end;
$body$
    ),
    jsonb_build_object(
      'signature', 'public.physical_tcg_owned_count(jsonb)',
      'argument_name', 'p_data',
      'return_type', 'integer',
      'language', 'plpgsql',
      'body', $body$
declare
  has_new_model boolean;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    return 0;
  end if;

  /* Empty v2 fields can be appended to a v1 export. Match the client-side
   * migration rules so historical IDs stay physical until attributed. */
  has_new_model := coalesce(p_data ->> 'tcgCollectionModelVersion', '') <> '1'
    and (
      (p_data ->> 'tcgCollectionModelVersion') in ('2', '3')
      or (jsonb_typeof(p_data -> 'tcgLegacyOwnedCards') = 'array'
        and jsonb_array_length(p_data -> 'tcgLegacyOwnedCards') > 0)
      or (jsonb_typeof(p_data -> 'tcgCollectionCards') = 'array'
        and jsonb_array_length(p_data -> 'tcgCollectionCards') > 0)
      or (jsonb_typeof(p_data -> 'tcgCollections') = 'array'
        and jsonb_array_length(p_data -> 'tcgCollections') > 0)
      or (jsonb_typeof(p_data -> 'tcgActiveCollections') = 'array'
        and jsonb_array_length(p_data -> 'tcgActiveCollections') > 0)
    );

  if has_new_model then
    return public.physical_tcg_collection_state_count(jsonb_build_object(
      'legacyOwnedCards', case
        when jsonb_typeof(p_data -> 'tcgLegacyOwnedCards') = 'array'
          then p_data -> 'tcgLegacyOwnedCards'
        else '[]'::jsonb
      end,
      'collectionCards', case
        when jsonb_typeof(p_data -> 'tcgCollectionCards') = 'array'
          then p_data -> 'tcgCollectionCards'
        else '[]'::jsonb
      end
    ));
  end if;

  /* v1 has one deduplicated compatibility list. */
  return public.distinct_tcg_owned_count(p_data -> 'tcgOwnedCards');
end;
$body$
    )
  );
  spec record;
  function_oid oid;
  actual_return_type oid;
  actual_argument_names text[];
  actual_language text;
  actual_volatility "char";
  actual_security_definer boolean;
  actual_source text;
  actual_search_path boolean;
  sync_source_hash text;
  expected_data_attnum smallint;
begin
  if not exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_language l on l.oid = p.prolang
    where p.oid = to_regprocedure('public.distinct_tcg_owned_count(jsonb)')
      and p.prorettype = 'pg_catalog.int4'::regtype
      and p.proargnames = array['p_cards']::text[]
      and l.lanname = 'sql'
      and p.provolatile = 'i'
      and not p.prosecdef
      and md5(regexp_replace(p.prosrc,
        '^[[:space:]]+|[[:space:]]+$', '', 'g'))
        = '20cffbbdac5cb955314aa2098ebb6a30'
      and exists (
        select 1 from unnest(coalesce(p.proconfig, array[]::text[])) as cfg(setting)
        where regexp_replace(lower(cfg.setting), '[[:space:]]', '', 'g')
          = 'search_path=pg_catalog,public'
      )
  ) then
    raise exception '0011 requires the exact 0001 distinct_tcg_owned_count v1 fallback; manual review required';
  end if;

  -- Validate every existing helper before creating any missing helper. The
  -- normalized body comparison tolerates only leading/trailing whitespace;
  -- comments, expressions, and quantity rules must match migration 0004.
  for spec in
    select * from jsonb_to_recordset(expected_contracts)
      as contract(signature text, argument_name text, return_type text, language text, body text)
  loop
    function_oid := to_regprocedure(spec.signature);
    if function_oid is null then
      continue;
    end if;

    select p.prorettype, p.proargnames, l.lanname, p.provolatile, p.prosecdef, p.prosrc,
      exists (
        select 1
        from unnest(coalesce(p.proconfig, array[]::text[])) as cfg(setting)
        where regexp_replace(lower(cfg.setting), '[[:space:]]', '', 'g')
          = 'search_path=pg_catalog,public'
      )
    into actual_return_type, actual_argument_names, actual_language, actual_volatility,
      actual_security_definer, actual_source, actual_search_path
    from pg_catalog.pg_proc p
    join pg_catalog.pg_language l on l.oid = p.prolang
    where p.oid = function_oid;

    if actual_return_type <> to_regtype(spec.return_type)
      or actual_argument_names is distinct from array[spec.argument_name]::text[]
      or actual_language <> spec.language
      or actual_volatility <> 'i'
      or actual_security_definer
      or not actual_search_path
      or btrim(actual_source) is distinct from btrim(spec.body) then
      raise exception '0011 found a non-0004 collection helper; manual review required';
    end if;
  end loop;

  -- Create only missing functions. Existing definitions are never replaced.
  for spec in
    select * from jsonb_to_recordset(expected_contracts)
      as contract(signature text, argument_name text, return_type text, language text, body text)
  loop
    if to_regprocedure(spec.signature) is null then
      execute format(
        'create function %s(%s jsonb) returns %s language %s immutable set search_path = pg_catalog, public as %L',
        left(spec.signature, position('(' in spec.signature) - 1),
        spec.argument_name,
        spec.return_type,
        spec.language,
        spec.body
      );
    end if;
  end loop;

  -- The inspected production function exactly matches 0001, which only
  -- projects tcgOwnedCards and decks. It is a known historical state, but it
  -- cannot keep collection_state current after this migration. Accept only
  -- that exact legacy body or the exact 0004 body; unknown definitions fail.
  select p.prorettype, l.lanname, p.provolatile, p.prosecdef, p.prosrc,
    cardinality(coalesce(p.proconfig, array[]::text[])) = 1 and exists (
      select 1 from unnest(coalesce(p.proconfig, array[]::text[])) as cfg(setting)
      where regexp_replace(lower(cfg.setting), '[[:space:]]', '', 'g')
        = 'search_path=pg_catalog,public'
    )
  into actual_return_type, actual_language, actual_volatility, actual_security_definer,
    actual_source, actual_search_path
  from pg_catalog.pg_proc p
  join pg_catalog.pg_language l on l.oid = p.prolang
  where p.oid = to_regprocedure('public.sync_friend_snapshots()');

  if not found then
    raise exception '0011 requires public.sync_friend_snapshots(); manual review required';
  end if;

  sync_source_hash := md5(regexp_replace(actual_source,
    '^[[:space:]]+|[[:space:]]+$', '', 'g'));
  if actual_return_type <> 'pg_catalog.trigger'::regtype
    or actual_language <> 'plpgsql'
    or actual_volatility <> 'v'
    or not actual_security_definer
    or not actual_search_path
    or sync_source_hash not in (
      '47f5e2c5ee953315f0ab5ce5e5542164', -- exact 0001 legacy body
      '2ed35a52e91e6f0b0cdbcbeac4f07bb7'  -- exact 0004 projection body
    ) then
    raise exception '0011 found an unknown sync_friend_snapshots definition; manual review required';
  end if;

  -- The function body alone is insufficient: this projection only stays
  -- current when the baseline AFTER INSERT / UPDATE OF data / DELETE trigger
  -- is attached and enabled for ordinary application writes.
  if to_regclass('public.user_state') is null then
    raise exception '0011 requires public.user_state from the baseline schema';
  end if;

  -- Acquire this before the snapshot-table lock below, matching the order
  -- taken by writes that fire the projection trigger.
  execute 'lock table public.user_state in share row exclusive mode';

  select a.attnum into expected_data_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = to_regclass('public.user_state')
    and a.attname = 'data'
    and a.attnum > 0
    and not a.attisdropped;

  if expected_data_attnum is null or not exists (
    select 1
    from pg_catalog.pg_trigger t
    where t.tgrelid = to_regclass('public.user_state')
      and t.tgname = 'sync_friend_snapshots_on_user_state'
      and t.tgfoid = to_regprocedure('public.sync_friend_snapshots()')
      and not t.tgisinternal
      and t.tgenabled = 'O'
      -- 1=row, 4=INSERT, 8=DELETE, 16=UPDATE; tgattr limits UPDATE to data.
      and t.tgtype = 29
      and t.tgattr::text = expected_data_attnum::text
      and t.tgqual is null
  ) then
    raise exception '0011 requires the enabled baseline sync_friend_snapshots_on_user_state trigger; manual review required';
  end if;

  if exists (
    select 1
    from pg_catalog.pg_trigger t
    where t.tgrelid = to_regclass('public.user_state')
      and t.tgfoid = to_regprocedure('public.sync_friend_snapshots()')
      and t.tgname <> 'sync_friend_snapshots_on_user_state'
      and not t.tgisinternal
  ) then
    raise exception '0011 found an unexpected additional snapshot sync trigger; manual review required';
  end if;
end;
$$;

do $$
begin
  if to_regclass('public.friend_collection_snapshots') is null then
    raise exception '0011 requires public.friend_collection_snapshots from the baseline schema';
  end if;

  execute 'lock table public.friend_collection_snapshots in access exclusive mode';

  if not exists (
    select 1
    from pg_catalog.pg_attribute
    where attrelid = 'public.friend_collection_snapshots'::regclass
      and attname = 'card_ids'
      and atttypid = 'text[]'::regtype
      and not attisdropped
  ) then
    raise exception '0011 requires public.friend_collection_snapshots.card_ids text[]';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'friend_collection_snapshots'
      and column_name = 'card_ids'
      and is_nullable = 'NO'
      and column_default = '''{}''::text[]'
  ) then
    raise exception '0011 requires the baseline card_ids not-null/default contract';
  end if;

  if exists (
    select 1
    from pg_catalog.pg_attribute
    where attrelid = 'public.friend_collection_snapshots'::regclass
      and attname = 'collection_state'
      and atttypid <> 'jsonb'::regtype
      and not attisdropped
  ) then
    raise exception '0011 found an incompatible collection_state type; manual review required';
  end if;

  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'friend_collection_snapshots'
      and column_name = 'collection_state'
      and column_default is not null
      and column_default <> '''{}''::jsonb'
  ) then
    raise exception '0011 found an unexpected collection_state default; manual review required';
  end if;
end;
$$;

alter table public.friend_collection_snapshots
  add column if not exists collection_state jsonb;

-- Preserve every non-empty projection. Historical card IDs remain the
-- unspecified legacy ownership list; no language or variant is fabricated.
update public.friend_collection_snapshots
set collection_state = jsonb_build_object(
  'modelVersion', 3,
  'browseLanguage', null,
  'collections', '[]'::jsonb,
  'collectionCards', '[]'::jsonb,
  'activeCollections', '[]'::jsonb,
  'legacyOwnedCards', to_jsonb(card_ids)
)
where collection_state is null or collection_state = '{}'::jsonb;

alter table public.friend_collection_snapshots
  alter column collection_state set default '{}'::jsonb;
alter table public.friend_collection_snapshots
  alter column collection_state set not null;

-- Recheck the function metadata/body after the table lock was acquired. Only
-- the exact 0001 legacy body is upgraded; an already-current 0004 body stays
-- untouched, and any concurrent or unknown change aborts the transaction.
do $$
declare
  sync_source_hash text;
  sync_return_type oid;
  sync_language text;
  sync_volatility "char";
  sync_security_definer boolean;
  sync_search_path boolean;
  expected_data_attnum smallint;
begin
  if to_regclass('public.user_state') is null then
    raise exception '0011 requires public.user_state from the baseline schema';
  end if;

  -- The lock was acquired before the snapshot-table lock; recheck while that
  -- lock is still held so concurrent DDL cannot invalidate the contract.
  select a.attnum into expected_data_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = to_regclass('public.user_state')
    and a.attname = 'data'
    and a.attnum > 0
    and not a.attisdropped;

  if expected_data_attnum is null or not exists (
    select 1
    from pg_catalog.pg_trigger t
    where t.tgrelid = to_regclass('public.user_state')
      and t.tgname = 'sync_friend_snapshots_on_user_state'
      and t.tgfoid = to_regprocedure('public.sync_friend_snapshots()')
      and not t.tgisinternal
      and t.tgenabled = 'O'
      -- The bit mask is the baseline row-level AFTER I/U/D event set.
      and t.tgtype = 29
      and t.tgattr::text = expected_data_attnum::text
      and t.tgqual is null
  ) or exists (
    select 1
    from pg_catalog.pg_trigger t
    where t.tgrelid = to_regclass('public.user_state')
      and t.tgfoid = to_regprocedure('public.sync_friend_snapshots()')
      and t.tgname <> 'sync_friend_snapshots_on_user_state'
      and not t.tgisinternal
  ) then
    raise exception '0011 snapshot-sync trigger changed after its initial guard; manual review required';
  end if;

  select p.prorettype, l.lanname, p.provolatile, p.prosecdef,
    md5(regexp_replace(p.prosrc,
      '^[[:space:]]+|[[:space:]]+$', '', 'g')),
    cardinality(coalesce(p.proconfig, array[]::text[])) = 1 and exists (
      select 1 from unnest(coalesce(p.proconfig, array[]::text[])) as cfg(setting)
      where regexp_replace(lower(cfg.setting), '[[:space:]]', '', 'g')
        = 'search_path=pg_catalog,public'
    )
  into sync_return_type, sync_language, sync_volatility, sync_security_definer,
    sync_source_hash, sync_search_path
  from pg_catalog.pg_proc p
  join pg_catalog.pg_language l on l.oid = p.prolang
  where p.oid = to_regprocedure('public.sync_friend_snapshots()');

  if not found
    or sync_return_type <> 'pg_catalog.trigger'::regtype
    or sync_language <> 'plpgsql'
    or sync_volatility <> 'v'
    or not sync_security_definer
    or not sync_search_path
    or sync_source_hash not in (
      '47f5e2c5ee953315f0ab5ce5e5542164',
      '2ed35a52e91e6f0b0cdbcbeac4f07bb7'
    ) then
    raise exception '0011 sync_friend_snapshots changed after its initial guard; manual review required';
  end if;

  if sync_source_hash = '47f5e2c5ee953315f0ab5ce5e5542164' then
    execute $definition$
      create or replace function public.sync_friend_snapshots()
      returns trigger
      language plpgsql
      security definer
      set search_path = pg_catalog, public
      as $sync_body$
declare
  v_data jsonb;
  v_collection_state jsonb;
  v_model text;
begin
  if tg_op = 'DELETE' then
    delete from public.friend_collection_snapshots where user_id = old.user_id;
    delete from public.friend_deck_snapshots where user_id = old.user_id;
    return old;
  end if;

  v_data := new.data;
  v_model := v_data ->> 'tcgCollectionModelVersion';
  v_collection_state := jsonb_build_object(
    /* Always expose the latest projection shape; v1/v2 values are upgraded
     * to unspecified x1 tokens without rewriting user_state. */
    'modelVersion', 3,
    'browseLanguage', case when jsonb_typeof(v_data -> 'tcgBrowseLanguage') = 'string' then v_data -> 'tcgBrowseLanguage' else null end,
    'collections', case when jsonb_typeof(v_data -> 'tcgCollections') = 'array' then v_data -> 'tcgCollections' else '[]'::jsonb end,
    'collectionCards', public.tcg_collection_cards_v3(v_data -> 'tcgCollectionCards'),
    'activeCollections', case when jsonb_typeof(v_data -> 'tcgActiveCollections') = 'array' then v_data -> 'tcgActiveCollections' else '[]'::jsonb end,
    'legacyOwnedCards', case
      when v_model = '1' then case when jsonb_typeof(v_data -> 'tcgOwnedCards') = 'array' then v_data -> 'tcgOwnedCards' else '[]'::jsonb end
      when v_model in ('2', '3') then case when jsonb_typeof(v_data -> 'tcgLegacyOwnedCards') = 'array' then v_data -> 'tcgLegacyOwnedCards' else '[]'::jsonb end
      when jsonb_typeof(v_data -> 'tcgLegacyOwnedCards') = 'array'
        and jsonb_array_length(v_data -> 'tcgLegacyOwnedCards') > 0 then v_data -> 'tcgLegacyOwnedCards'
      when jsonb_typeof(v_data -> 'tcgCollectionCards') = 'array'
        and jsonb_array_length(v_data -> 'tcgCollectionCards') > 0 then '[]'::jsonb
      when jsonb_typeof(v_data -> 'tcgCollections') = 'array'
        and jsonb_array_length(v_data -> 'tcgCollections') > 0 then '[]'::jsonb
      when jsonb_typeof(v_data -> 'tcgOwnedCards') = 'array' then v_data -> 'tcgOwnedCards'
      else '[]'::jsonb
    end
  );

  insert into public.friend_collection_snapshots (user_id, card_ids, collection_state)
  values (
    new.user_id,
    coalesce(array(
      select distinct card_id
      from (
        select lower(btrim(value)) as card_id
        from jsonb_array_elements_text(v_collection_state -> 'legacyOwnedCards') as legacy(value)
        union all
        select lower(btrim(split_part(value, '|', 2))) as card_id
        from jsonb_array_elements_text(v_collection_state -> 'collectionCards') as collection_cards(value)
      ) projected
      where card_id <> ''
    ), '{}'),
    v_collection_state
  )
  on conflict (user_id) do update set
    card_ids = excluded.card_ids,
    collection_state = excluded.collection_state;

  insert into public.friend_deck_snapshots (user_id, decks)
  values (
    new.user_id,
    case when jsonb_typeof(v_data -> 'tcgDecks') = 'array'
      then v_data -> 'tcgDecks' else '[]'::jsonb end
  )
  on conflict (user_id) do update set decks = excluded.decks;
  return new;
end;
$sync_body$;
    $definition$;
  end if;
end;
$$;

commit;
