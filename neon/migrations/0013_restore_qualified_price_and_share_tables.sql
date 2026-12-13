-- Restore only the exact empty-by-default runtime tables established by
-- 0008/0010. No legacy prices or collection links are synthesized.
begin;

set local lock_timeout = '1s';

do $preflight$
declare
  expected_contracts constant jsonb := $contracts$[
    {
      "relation": "public.tcg_price_history_qualified",
      "table_comment": "Qualified daily TCGdex/Cardmarket trend observations; source quotes aggregate market language and card condition.",
      "columns": [
        {"ordinal":1,"name":"id","type":"bigint","not_null":true,"default":"nextval('tcg_price_history_qualified_id_seq'::regclass)","generated":null,"identity":null},
        {"ordinal":2,"name":"card_id","type":"text","not_null":true,"default":null,"generated":null,"identity":null},
        {"ordinal":3,"name":"set_id","type":"text","not_null":true,"default":null,"generated":null,"identity":null},
        {"ordinal":4,"name":"card_language","type":"text","not_null":true,"default":null,"generated":null,"identity":null},
        {"ordinal":5,"name":"cardmarket_product_id","type":"integer","not_null":true,"default":null,"generated":null,"identity":null},
        {"ordinal":6,"name":"variant","type":"text","not_null":true,"default":null,"generated":null,"identity":null},
        {"ordinal":7,"name":"market_language_scope","type":"text","not_null":true,"default":"'aggregate'::text","generated":null,"identity":null},
        {"ordinal":8,"name":"condition_scope","type":"text","not_null":true,"default":"'aggregate'::text","generated":null,"identity":null},
        {"ordinal":9,"name":"source","type":"text","not_null":true,"default":null,"generated":null,"identity":null},
        {"ordinal":10,"name":"metric","type":"text","not_null":true,"default":null,"generated":null,"identity":null},
        {"ordinal":11,"name":"currency","type":"character(3)","not_null":true,"default":null,"generated":null,"identity":null},
        {"ordinal":12,"name":"value","type":"numeric(12,4)","not_null":true,"default":null,"generated":null,"identity":null},
        {"ordinal":13,"name":"source_observed_at","type":"timestamp with time zone","not_null":true,"default":null,"generated":null,"identity":null},
        {"ordinal":14,"name":"source_day","type":"date","not_null":false,"default":null,"generated":"s","identity":null},
        {"ordinal":15,"name":"collected_at","type":"timestamp with time zone","not_null":true,"default":"now()","generated":null,"identity":null}
      ],
      "constraints": [
        {"name":"tcg_price_history_qualified_card_id_card_language_cardmarke_key","type":"u","validated":true,"deferrable":false,"deferred":false,"definition":"UNIQUE (card_id, card_language, cardmarket_product_id, set_id, variant, source, metric, currency, source_day)"},
        {"name":"tcg_price_history_qualified_card_id_check","type":"c","validated":true,"deferrable":false,"deferred":false,"definition":"CHECK (char_length(card_id) >= 1 AND char_length(card_id) <= 128)"},
        {"name":"tcg_price_history_qualified_card_language_check","type":"c","validated":true,"deferrable":false,"deferred":false,"definition":"CHECK (card_language = ANY (ARRAY['en'::text, 'fr'::text, 'es'::text, 'it'::text, 'pt'::text, 'pt-br'::text, 'pt-pt'::text, 'de'::text, 'nl'::text, 'pl'::text, 'ru'::text, 'ja'::text, 'ko'::text, 'zh-tw'::text, 'id'::text, 'th'::text, 'zh-cn'::text]))"},
        {"name":"tcg_price_history_qualified_cardmarket_product_id_check","type":"c","validated":true,"deferrable":false,"deferred":false,"definition":"CHECK (cardmarket_product_id > 0)"},
        {"name":"tcg_price_history_qualified_condition_scope_check","type":"c","validated":true,"deferrable":false,"deferred":false,"definition":"CHECK (condition_scope = 'aggregate'::text)"},
        {"name":"tcg_price_history_qualified_currency_check","type":"c","validated":true,"deferrable":false,"deferred":false,"definition":"CHECK (currency = 'EUR'::bpchar)"},
        {"name":"tcg_price_history_qualified_market_language_scope_check","type":"c","validated":true,"deferrable":false,"deferred":false,"definition":"CHECK (market_language_scope = 'aggregate'::text)"},
        {"name":"tcg_price_history_qualified_metric_check","type":"c","validated":true,"deferrable":false,"deferred":false,"definition":"CHECK (metric = 'trend'::text)"},
        {"name":"tcg_price_history_qualified_pkey","type":"p","validated":true,"deferrable":false,"deferred":false,"definition":"PRIMARY KEY (id)"},
        {"name":"tcg_price_history_qualified_set_id_check","type":"c","validated":true,"deferrable":false,"deferred":false,"definition":"CHECK (char_length(set_id) >= 1 AND char_length(set_id) <= 80)"},
        {"name":"tcg_price_history_qualified_source_check","type":"c","validated":true,"deferrable":false,"deferred":false,"definition":"CHECK (source = 'tcgdex-cardmarket'::text)"},
        {"name":"tcg_price_history_qualified_value_check","type":"c","validated":true,"deferrable":false,"deferred":false,"definition":"CHECK (value > 0::numeric)"},
        {"name":"tcg_price_history_qualified_variant_check","type":"c","validated":true,"deferrable":false,"deferred":false,"definition":"CHECK (variant = ANY (ARRAY['normal'::text, 'holo'::text, 'reverse'::text]))"}
      ],
      "indexes": [
        {"name":"tcg_price_history_qualified_card_id_card_language_cardmarke_key","definition":"CREATE UNIQUE INDEX tcg_price_history_qualified_card_id_card_language_cardmarke_key ON public.tcg_price_history_qualified USING btree (card_id, card_language, cardmarket_product_id, set_id, variant, source, metric, currency, source_day)","valid":true,"ready":true,"live":true},
        {"name":"tcg_price_history_qualified_collected_at_idx","definition":"CREATE INDEX tcg_price_history_qualified_collected_at_idx ON public.tcg_price_history_qualified USING btree (collected_at)","valid":true,"ready":true,"live":true},
        {"name":"tcg_price_history_qualified_pkey","definition":"CREATE UNIQUE INDEX tcg_price_history_qualified_pkey ON public.tcg_price_history_qualified USING btree (id)","valid":true,"ready":true,"live":true},
        {"name":"tcg_price_history_qualified_series_idx","definition":"CREATE INDEX tcg_price_history_qualified_series_idx ON public.tcg_price_history_qualified USING btree (card_id, card_language, variant, source_day DESC)","valid":true,"ready":true,"live":true}
      ]
    },
    {
      "relation": "public.tcg_collection_shares",
      "table_comment": "Owner-controlled unlisted read-only links for one custom TCG binder; stores only token hashes and opt-in fields.",
      "columns": [
        {"ordinal":1,"name":"user_id","type":"uuid","not_null":true,"default":null,"generated":null,"identity":null},
        {"ordinal":2,"name":"collection_id","type":"uuid","not_null":true,"default":null,"generated":null,"identity":null},
        {"ordinal":3,"name":"token_hash","type":"text","not_null":true,"default":null,"generated":null,"identity":null},
        {"ordinal":4,"name":"show_quantities","type":"boolean","not_null":true,"default":"false","generated":null,"identity":null},
        {"ordinal":5,"name":"show_prices","type":"boolean","not_null":true,"default":"false","generated":null,"identity":null},
        {"ordinal":6,"name":"created_at","type":"timestamp with time zone","not_null":true,"default":"now()","generated":null,"identity":null},
        {"ordinal":7,"name":"updated_at","type":"timestamp with time zone","not_null":true,"default":"now()","generated":null,"identity":null}
      ],
      "constraints": [
        {"name":"tcg_collection_shares_pkey","type":"p","validated":true,"deferrable":false,"deferred":false,"definition":"PRIMARY KEY (user_id, collection_id)"},
        {"name":"tcg_collection_shares_token_hash_check","type":"c","validated":true,"deferrable":false,"deferred":false,"definition":"CHECK (token_hash ~ '^[0-9a-f]{64}$'::text)"},
        {"name":"tcg_collection_shares_token_hash_key","type":"u","validated":true,"deferrable":false,"deferred":false,"definition":"UNIQUE (token_hash)"},
        {"name":"tcg_collection_shares_user_id_fkey","type":"f","validated":true,"deferrable":false,"deferred":false,"definition":"FOREIGN KEY (user_id) REFERENCES app.users(id) ON DELETE CASCADE"}
      ],
      "indexes": [
        {"name":"tcg_collection_shares_pkey","definition":"CREATE UNIQUE INDEX tcg_collection_shares_pkey ON public.tcg_collection_shares USING btree (user_id, collection_id)","valid":true,"ready":true,"live":true},
        {"name":"tcg_collection_shares_token_hash_key","definition":"CREATE UNIQUE INDEX tcg_collection_shares_token_hash_key ON public.tcg_collection_shares USING btree (token_hash)","valid":true,"ready":true,"live":true}
      ]
    }
  ]$contracts$::jsonb;
  contract record;
  relation_oid oid;
  relation_kind "char";
  relation_persistence "char";
  row_security boolean;
  force_row_security boolean;
  is_partition boolean;
  actual_columns jsonb;
  actual_constraints jsonb;
  actual_indexes jsonb;
  parent_users oid;
  parent_id smallint;
  sequence_last_value bigint;
  sequence_is_called boolean;
  highest_existing_id bigint;
begin
  parent_users := to_regclass('app.users');
  if parent_users is null then
    raise exception '0013 requires app.users from the baseline schema';
  end if;

  select c.relkind into relation_kind
  from pg_catalog.pg_class c where c.oid = parent_users;
  select a.attnum into parent_id
  from pg_catalog.pg_attribute a
  where a.attrelid = parent_users and a.attname = 'id'
    and a.atttypid = 'pg_catalog.uuid'::regtype and a.attnotnull and not a.attisdropped;
  if relation_kind <> 'r' or parent_id is null or not exists (
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid = parent_users and c.contype = 'p'
      and c.conkey = array[parent_id]::smallint[]
      and c.convalidated and not c.condeferrable and not c.condeferred
  ) then
    raise exception '0013 requires app.users.id uuid as a validated primary key';
  end if;

  for contract in
    select * from jsonb_to_recordset(expected_contracts) as expected(
      relation text, table_comment text, columns jsonb, constraints jsonb, indexes jsonb
    )
  loop
    relation_oid := to_regclass(contract.relation);
    if relation_oid is null then
      if contract.relation = 'public.tcg_price_history_qualified'
        and to_regclass('public.tcg_price_history_qualified_id_seq') is not null then
        raise exception '0013 found an orphan qualified-price sequence; manual review required';
      end if;
      continue;
    end if;

    select c.relkind, c.relpersistence, c.relrowsecurity, c.relforcerowsecurity, c.relispartition
    into relation_kind, relation_persistence, row_security, force_row_security, is_partition
    from pg_catalog.pg_class c where c.oid = relation_oid;
    if relation_kind <> 'r' or relation_persistence <> 'p'
      or row_security or force_row_security or is_partition then
      raise exception '0013 found an unexpected relation form for %; manual review required', contract.relation;
    end if;

    if contract.relation = 'public.tcg_price_history_qualified' then
      execute 'lock table public.tcg_price_history_qualified in access exclusive mode';
    else
      execute 'lock table public.tcg_collection_shares in access exclusive mode';
    end if;

    select jsonb_agg(jsonb_build_object(
      'ordinal', a.attnum,
      'name', a.attname,
      'type', format_type(a.atttypid, a.atttypmod),
      'not_null', a.attnotnull,
      'default', case
        when nullif(btrim(a.attgenerated::text), '') is not null
          or nullif(btrim(a.attidentity::text), '') is not null then null
        else pg_get_expr(d.adbin, d.adrelid)
      end,
      'generated', nullif(btrim(a.attgenerated::text), ''),
      'identity', nullif(btrim(a.attidentity::text), '')
    ) order by a.attnum)
    into actual_columns
    from pg_catalog.pg_attribute a
    left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where a.attrelid = relation_oid and a.attnum > 0 and not a.attisdropped;

    select jsonb_agg(jsonb_build_object(
      'name', c.conname,
      'type', c.contype::text,
      'validated', c.convalidated,
      'deferrable', c.condeferrable,
      'deferred', c.condeferred,
      'definition', pg_get_constraintdef(c.oid, true)
    ) order by c.conname)
    into actual_constraints
    from pg_catalog.pg_constraint c where c.conrelid = relation_oid;

    select jsonb_agg(jsonb_build_object(
      'name', ix.relname,
      'definition', pg_get_indexdef(i.indexrelid),
      'valid', i.indisvalid,
      'ready', i.indisready,
      'live', i.indislive
    ) order by ix.relname)
    into actual_indexes
    from pg_catalog.pg_index i
    join pg_catalog.pg_class ix on ix.oid = i.indexrelid
    where i.indrelid = relation_oid;

    if actual_columns is distinct from contract.columns
      or actual_constraints is distinct from contract.constraints
      or actual_indexes is distinct from contract.indexes
      or obj_description(relation_oid, 'pg_class') is distinct from contract.table_comment
      or exists (
        select 1 from pg_catalog.pg_description d
        where d.classoid = 'pg_catalog.pg_class'::regclass
          and d.objoid = relation_oid and d.objsubid > 0
      )
      or (
        contract.relation = 'public.tcg_price_history_qualified'
        and not exists (
          select 1 from pg_catalog.pg_attribute a
          join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
          where a.attrelid = relation_oid and a.attname = 'source_day'
            and pg_get_expr(d.adbin, d.adrelid) = '((source_observed_at AT TIME ZONE ''UTC''::text))::date'
        )
      )
      or exists (
        select 1 from pg_catalog.pg_trigger t
        where t.tgrelid = relation_oid and not t.tgisinternal
      )
      or exists (select 1 from pg_catalog.pg_policy p where p.polrelid = relation_oid)
      or exists (
        select 1 from pg_catalog.pg_rewrite r
        where r.ev_class = relation_oid and r.rulename <> '_RETURN'
      )
      or exists (
        select 1 from pg_catalog.pg_inherits i
        where i.inhrelid = relation_oid or i.inhparent = relation_oid
      ) then
      raise exception '0013 found an incompatible or unexpected contract for %; manual review required', contract.relation;
    end if;

    if contract.relation = 'public.tcg_price_history_qualified' then
      if pg_get_serial_sequence(contract.relation, 'id') is distinct from 'public.tcg_price_history_qualified_id_seq'
        or not exists (
          select 1
          from pg_catalog.pg_class sequence_relation
          join pg_catalog.pg_sequence sequence_config on sequence_config.seqrelid = sequence_relation.oid
          where sequence_relation.oid = to_regclass('public.tcg_price_history_qualified_id_seq')
            and sequence_config.seqtypid = 'pg_catalog.int8'::regtype
            and sequence_config.seqstart = 1
            and sequence_config.seqincrement = 1
            and sequence_config.seqmin = 1
            and sequence_config.seqmax = 9223372036854775807
            and sequence_config.seqcache = 1
            and not sequence_config.seqcycle
        ) then
        raise exception '0013 found an incompatible qualified-price ID sequence; manual review required';
      end if;

      execute 'select last_value, is_called from public.tcg_price_history_qualified_id_seq'
        into sequence_last_value, sequence_is_called;
      select max(id) into highest_existing_id
      from public.tcg_price_history_qualified;

      if highest_existing_id is not null and (
        (sequence_is_called and sequence_last_value < highest_existing_id)
        or (not sequence_is_called and sequence_last_value <= highest_existing_id)
      ) then
        raise exception '0013 found a qualified-price ID sequence behind existing rows; manual review required';
      end if;
    end if;

    if exists (
      select 1 from pg_catalog.pg_attribute a
      where a.attrelid = relation_oid and a.attnum > 0 and not a.attisdropped
        and a.attcollation <> 0
        and a.attcollation <> (select t.typcollation from pg_catalog.pg_type t where t.oid = a.atttypid)
    ) then
      raise exception '0013 found an unexpected column collation in %; manual review required', contract.relation;
    end if;
  end loop;
end;
$preflight$;

do $create_missing$
begin
  if to_regclass('public.tcg_price_history_qualified') is null then
    execute $ddl$
      create table public.tcg_price_history_qualified (
        id bigserial primary key,
        card_id text not null check (char_length(card_id) between 1 and 128),
        set_id text not null check (char_length(set_id) between 1 and 80),
        card_language text not null check (card_language in (
          'en', 'fr', 'es', 'it', 'pt', 'pt-br', 'pt-pt', 'de', 'nl', 'pl', 'ru', 'ja', 'ko', 'zh-tw', 'id', 'th', 'zh-cn'
        )),
        cardmarket_product_id integer not null check (cardmarket_product_id > 0),
        variant text not null check (variant in ('normal', 'holo', 'reverse')),
        market_language_scope text not null default 'aggregate' check (market_language_scope = 'aggregate'),
        condition_scope text not null default 'aggregate' check (condition_scope = 'aggregate'),
        source text not null check (source = 'tcgdex-cardmarket'),
        metric text not null check (metric = 'trend'),
        currency char(3) not null check (currency = 'EUR'),
        value numeric(12, 4) not null check (value > 0),
        source_observed_at timestamptz not null,
        source_day date generated always as ((source_observed_at at time zone 'UTC')::date) stored,
        collected_at timestamptz not null default now(),
        unique (card_id, card_language, cardmarket_product_id, set_id, variant, source, metric, currency, source_day)
      )
    $ddl$;
    execute 'create index tcg_price_history_qualified_series_idx on public.tcg_price_history_qualified (card_id, card_language, variant, source_day desc)';
    execute 'create index tcg_price_history_qualified_collected_at_idx on public.tcg_price_history_qualified (collected_at)';
    execute $comment$
      comment on table public.tcg_price_history_qualified is
        'Qualified daily TCGdex/Cardmarket trend observations; source quotes aggregate market language and card condition.'
    $comment$;
  end if;

  if to_regclass('public.tcg_collection_shares') is null then
    execute $ddl$
      create table public.tcg_collection_shares (
        user_id uuid not null references app.users (id) on delete cascade,
        collection_id uuid not null,
        token_hash text not null unique,
        show_quantities boolean not null default false,
        show_prices boolean not null default false,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        primary key (user_id, collection_id),
        constraint tcg_collection_shares_token_hash_check
          check (token_hash ~ '^[0-9a-f]{64}$')
      )
    $ddl$;
    execute $comment$
      comment on table public.tcg_collection_shares is
        'Owner-controlled unlisted read-only links for one custom TCG binder; stores only token hashes and opt-in fields.'
    $comment$;
  end if;
end;
$create_missing$;

commit;
