-- Reconcile the 0003 collection projection and the helper definitions that
-- 0004 superseded. Existing non-conforming functions are never replaced.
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

  -- 0004's friend trigger must consume the normalizer. This detects a schema
  -- whose helper is missing but whose dependent trigger is still pre-0004.
  if not exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_language l on l.oid = p.prolang
    where p.oid = to_regprocedure('public.sync_friend_snapshots()')
      and p.prorettype = 'pg_catalog.trigger'::regtype
      and l.lanname = 'plpgsql'
      and p.prosecdef
      and md5(regexp_replace(p.prosrc,
        '^[[:space:]]+|[[:space:]]+$', '', 'g'))
        = '2ed35a52e91e6f0b0cdbcbeac4f07bb7'
      and exists (
        select 1 from unnest(coalesce(p.proconfig, array[]::text[])) as cfg(setting)
        where regexp_replace(lower(cfg.setting), '[[:space:]]', '', 'g')
          = 'search_path=pg_catalog,public'
      )
  ) then
    raise exception '0011 requires the 0004 sync_friend_snapshots dependency; manual review required';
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

commit;
