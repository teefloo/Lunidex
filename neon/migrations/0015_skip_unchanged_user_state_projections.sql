begin;

/*
 * Refuse to replace an unknown installed function. Accept only the exact
 * known baseline definitions from the ordered migration chain, including the
 * 0001 profile body paired with the current 0004 friend snapshot projection,
 * or this migration's own definitions when safely reapplied.
 */
do $migration_guard$
declare
  v_profile_hash text;
  v_friend_hash text;
  v_data_attnum smallint;
begin
  select md5(regexp_replace(p.prosrc, '^[[:space:]]+|[[:space:]]+$', '', 'g'))
  into v_profile_hash
  from pg_catalog.pg_proc p
  where p.oid = to_regprocedure('public.sync_public_profile_from_user_state()')
    and p.prorettype = 'pg_catalog.trigger'::regtype
    and p.provolatile = 'v'
    and p.prosecdef
    and exists (
      select 1 from pg_catalog.pg_language l
      where l.oid = p.prolang and l.lanname = 'plpgsql'
    )
    and cardinality(coalesce(p.proconfig, array[]::text[])) = 1
    and exists (
      select 1 from unnest(coalesce(p.proconfig, array[]::text[])) as cfg(setting)
      where regexp_replace(lower(cfg.setting), '[[:space:]]', '', 'g')
        = 'search_path=pg_catalog,public'
    );

  select md5(regexp_replace(p.prosrc, '^[[:space:]]+|[[:space:]]+$', '', 'g'))
  into v_friend_hash
  from pg_catalog.pg_proc p
  where p.oid = to_regprocedure('public.sync_friend_snapshots()')
    and p.prorettype = 'pg_catalog.trigger'::regtype
    and p.provolatile = 'v'
    and p.prosecdef
    and exists (
      select 1 from pg_catalog.pg_language l
      where l.oid = p.prolang and l.lanname = 'plpgsql'
    )
    and cardinality(coalesce(p.proconfig, array[]::text[])) = 1
    and exists (
      select 1 from unnest(coalesce(p.proconfig, array[]::text[])) as cfg(setting)
      where regexp_replace(lower(cfg.setting), '[[:space:]]', '', 'g')
        = 'search_path=pg_catalog,public'
    );

  if not (
    (v_profile_hash = '39355a6961b29af054b46e1b60dc5894' and v_friend_hash = '2ed35a52e91e6f0b0cdbcbeac4f07bb7')
    or
    (v_profile_hash = '645f253a696927caf5f24b5fb650d41f' and v_friend_hash = '2ed35a52e91e6f0b0cdbcbeac4f07bb7')
    or
    (v_profile_hash = 'd33d732f091da87417b58dfeb55e2ad5' and v_friend_hash = '90d95f5775a1d1035ebbe1cb49dba9fe')
  ) then
    raise exception '0015 found unknown user_state projection functions; manual review required';
  end if;

  select a.attnum into v_data_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = to_regclass('public.user_state')
    and a.attname = 'data'
    and a.attnum > 0
    and not a.attisdropped;

  if v_data_attnum is null
    or not exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = to_regclass('public.user_state')
        and t.tgname = 'sync_public_profile_insert'
        and t.tgfoid = to_regprocedure('public.sync_public_profile_from_user_state()')
        and not t.tgisinternal and t.tgenabled = 'O'
        and t.tgtype = 5 and t.tgqual is null
    )
    or not exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = to_regclass('public.user_state')
        and t.tgname = 'sync_public_profile'
        and t.tgfoid = to_regprocedure('public.sync_public_profile_from_user_state()')
        and not t.tgisinternal and t.tgenabled = 'O'
        and t.tgtype = 17 and t.tgattr::text = v_data_attnum::text and t.tgqual is null
    )
    or not exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = to_regclass('public.user_state')
        and t.tgname = 'sync_friend_snapshots_on_user_state'
        and t.tgfoid = to_regprocedure('public.sync_friend_snapshots()')
        and not t.tgisinternal and t.tgenabled = 'O'
        and t.tgtype = 29 and t.tgattr::text = v_data_attnum::text and t.tgqual is null
    ) then
    raise exception '0015 requires the enabled baseline user_state projection triggers; manual review required';
  end if;
end;
$migration_guard$;

/*
 * user_state remains the source of truth. Every accepted sync writes a new
 * snapshot, but most writes do not change the derived profile or TCG friend
 * fields. Preserve their existing updated_at freshness while avoiding a
 * second parse/aggregation of large collection arrays on those writes.
 *
 * INSERT, DELETE, changed projection inputs, and missing friend projection
 * rows continue through the existing full projection logic. The profile API
 * separately refreshes derived counters when a private profile becomes
 * public, so skipping unchanged source keys does not bypass that transition.
 */
create or replace function public.sync_public_profile_from_user_state()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_data jsonb := new.data;
begin
  if tg_op = 'UPDATE'
    and row(
      old.data -> 'caughtPokemon',
      old.data -> 'badges',
      old.data -> 'team',
      old.data -> 'quizHighScores',
      old.data -> 'bestStreak',
      old.data -> 'totalQuizCorrect',
      old.data -> 'tcgOwnedCards',
      old.data -> 'tcgCollectionModelVersion',
      old.data -> 'tcgLegacyOwnedCards',
      old.data -> 'tcgCollectionCards',
      old.data -> 'tcgCollections',
      old.data -> 'tcgActiveCollections',
      old.data -> 'favorites'
    ) is not distinct from row(
      new.data -> 'caughtPokemon',
      new.data -> 'badges',
      new.data -> 'team',
      new.data -> 'quizHighScores',
      new.data -> 'bestStreak',
      new.data -> 'totalQuizCorrect',
      new.data -> 'tcgOwnedCards',
      new.data -> 'tcgCollectionModelVersion',
      new.data -> 'tcgLegacyOwnedCards',
      new.data -> 'tcgCollectionCards',
      new.data -> 'tcgCollections',
      new.data -> 'tcgActiveCollections',
      new.data -> 'favorites'
    ) then
    update public.profiles
    set updated_at = now(),
        member_since = coalesce(member_since, now())
    where id = new.user_id and is_public = true;
    return new;
  end if;

  update public.profiles
  set
    caught_count = coalesce(jsonb_array_length(v_data -> 'caughtPokemon'), 0),
    caught_by_gen = public.caught_by_generation(v_data -> 'caughtPokemon'),
    unlocked_badges = coalesce(array(select jsonb_array_elements_text(v_data -> 'badges')), '{}'),
    team_ids = coalesce(array(select jsonb_array_elements_text(v_data -> 'team')::int), '{}'),
    quiz_best_score = greatest(
      coalesce((v_data -> 'quizHighScores' ->> 'classic')::int, 0),
      coalesce((v_data -> 'quizHighScores' ->> 'silhouette')::int, 0),
      coalesce((v_data -> 'quizHighScores' ->> 'stats')::int, 0),
      coalesce((v_data -> 'quizHighScores' ->> 'timeAttack')::int, 0)
    ),
    quiz_best_streak = coalesce((v_data ->> 'bestStreak')::int, 0),
    quiz_total_correct = coalesce((v_data ->> 'totalQuizCorrect')::int, 0),
    tcg_owned_count = public.physical_tcg_owned_count(v_data),
    avatar_pokemon_id = (
      select (elem #>> '{}')::int
      from jsonb_array_elements(coalesce(v_data -> 'favorites', '[]'::jsonb)) elem
      limit 1
    ),
    member_since = coalesce(member_since, now())
  where id = new.user_id and is_public = true;
  return new;
end;
$$;

create or replace function public.sync_friend_snapshots()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_data jsonb;
  v_collection_state jsonb;
  v_model text;
  v_collection_rows integer;
  v_deck_rows integer;
begin
  if tg_op = 'DELETE' then
    delete from public.friend_collection_snapshots where user_id = old.user_id;
    delete from public.friend_deck_snapshots where user_id = old.user_id;
    return old;
  end if;

  v_data := new.data;
  if tg_op = 'UPDATE'
    and row(
      old.data -> 'tcgCollectionModelVersion',
      old.data -> 'tcgBrowseLanguage',
      old.data -> 'tcgCollections',
      old.data -> 'tcgCollectionCards',
      old.data -> 'tcgActiveCollections',
      old.data -> 'tcgLegacyOwnedCards',
      old.data -> 'tcgOwnedCards',
      old.data -> 'tcgDecks'
    ) is not distinct from row(
      new.data -> 'tcgCollectionModelVersion',
      new.data -> 'tcgBrowseLanguage',
      new.data -> 'tcgCollections',
      new.data -> 'tcgCollectionCards',
      new.data -> 'tcgActiveCollections',
      new.data -> 'tcgLegacyOwnedCards',
      new.data -> 'tcgOwnedCards',
      new.data -> 'tcgDecks'
    ) then
    update public.friend_collection_snapshots
    set updated_at = now()
    where user_id = new.user_id;
    get diagnostics v_collection_rows = row_count;

    update public.friend_deck_snapshots
    set updated_at = now()
    where user_id = new.user_id;
    get diagnostics v_deck_rows = row_count;

    if v_collection_rows = 1 and v_deck_rows = 1 then
      return new;
    end if;
  end if;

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
$$;

commit;
