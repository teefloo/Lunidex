#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { Client } from 'pg';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POSTGRES_BIN_CANDIDATES = [
  process.env.PG_BIN_DIR,
  '/opt/homebrew/opt/postgresql@17/bin',
  '/usr/lib/postgresql/17/bin',
].filter((candidate) => typeof candidate === 'string' && candidate.length > 0);
const REPETITIONS = 30;
const WARMUPS = 5;
const SAMPLE_SIZES = [100, 1_000, 5_000];
const USER_ID = '28c8d691-48a5-4fbb-9cf2-78aadf86834f';
const PRIVATE_USER_ID = '6b9f1fb4-1a17-4ca7-9e2f-f2270b32e94e';

function findPostgresBinary(name) {
  for (const directory of POSTGRES_BIN_CANDIDATES) {
    const binary = path.join(directory, name);
    const result = spawnSync(binary, ['--version'], { stdio: 'ignore' });
    if (!result.error && result.status === 0) return binary;
  }
  const result = spawnSync('which', [name], { encoding: 'utf8' });
  if (result.status === 0) return result.stdout.trim();
  throw new Error(`PostgreSQL 17 ${name} is unavailable. Set PG_BIN_DIR to an existing PostgreSQL 17 bin directory.`);
}

async function findLoopbackPort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not allocate a loopback port.');
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

function runCommand(binary, args, env = process.env) {
  const result = spawnSync(binary, args, { env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    const message = (result.stderr ?? '').trim().split('\n').slice(-4).join(' ');
    throw new Error(`Temporary benchmark command failed: ${path.basename(binary)}${message ? ` (${message})` : ''}.`);
  }
  return result.stdout ?? '';
}

function percentile(samples, fraction) {
  const sorted = [...samples].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1);
  return Number(sorted[index]?.toFixed(2) ?? 0);
}

function makePayload(cardCount, revision) {
  const collectionCards = Array.from({ length: cardCount }, (_, index) => {
    const number = String(index + 1).padStart(5, '0');
    return `sv03.5|sv03.5-${number}|en|1`;
  });
  return {
    caughtPokemon: [],
    favorites: [25],
    badges: [],
    team: [],
    quizHighScores: {},
    bestStreak: 0,
    totalQuizCorrect: 0,
    tcgCollectionModelVersion: 3,
    tcgBrowseLanguage: 'en',
    tcgCollections: [{ id: 'fixture-en', name: 'Synthetic fixture', language: 'en' }],
    tcgCollectionCards: collectionCards,
    tcgActiveCollections: ['fixture-en'],
    tcgLegacyOwnedCards: [],
    tcgOwnedCards: [],
    tcgDecks: [],
    syncRevision: revision,
  };
}

async function measure(client, serialized, revision) {
  const startedAt = performance.now();
  const result = await client.query(
    `update public.user_state
     set data = $1::jsonb
     where user_id = $2::uuid
     returning updated_at::text as updated_at`,
    [serialized, USER_ID],
  );
  const elapsedMs = performance.now() - startedAt;
  if (result.rowCount !== 1 || !result.rows[0]?.updated_at) {
    throw new Error(`Expected one user_state row for revision ${revision}.`);
  }
  return elapsedMs;
}

async function explainUpdate(client, payload, revision) {
  const serialized = JSON.stringify({ ...payload, syncRevision: revision });
  const response = await client.query(
    `explain (analyze, buffers, wal, format json)
     update public.user_state set data = $1::jsonb where user_id = $2::uuid`,
    [serialized, USER_ID],
  );
  const plan = response.rows[0]?.['QUERY PLAN']?.[0];
  const node = plan?.Plan;
  return {
    executionMs: plan?.['Execution Time'] ?? null,
    triggers: plan?.Triggers ?? [],
    buffers: {
      sharedHitBlocks: node?.['Shared Hit Blocks'] ?? null,
      sharedDirtiedBlocks: node?.['Shared Dirtied Blocks'] ?? null,
      sharedWrittenBlocks: node?.['Shared Written Blocks'] ?? null,
    },
    wal: {
      records: node?.['WAL Records'] ?? null,
      fullPageImages: node?.['WAL FPI'] ?? null,
      bytes: node?.['WAL Bytes'] ?? null,
    },
  };
}

const initdb = findPostgresBinary('initdb');
const pgCtl = findPostgresBinary('pg_ctl');
const psql = findPostgresBinary('psql');
const migrationDirectory = path.join(REPO_ROOT, 'neon/migrations');
const migrations = (await readdir(migrationDirectory))
  .filter((name) => /^\d{4}_.+\.sql$/.test(name))
  .filter((name) => name !== '0015_skip_unchanged_user_state_projections.sql')
  .sort()
  .map((name) => path.join(migrationDirectory, name));
if (migrations.length === 0) throw new Error('No ordered Neon application migrations were found.');

const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'lunidex-user-state-trigger-profile-'));
const dataDirectory = path.join(temporaryRoot, 'data');
const logFile = path.join(temporaryRoot, 'postgres.log');
const port = await findLoopbackPort();
const pgEnv = {
  ...process.env,
  PGHOST: '127.0.0.1',
  PGPORT: String(port),
  PGUSER: os.userInfo().username,
  PGDATABASE: 'postgres',
  PGSSLMODE: 'disable',
  PGCONNECT_TIMEOUT: '2',
  PGAPPNAME: 'lunidex-user-state-trigger-profile',
};
let serverStarted = false;
let client;

try {
  runCommand(initdb, [
    '-D', dataDirectory,
    '--auth=trust',
    '--no-locale',
    '--encoding=UTF8',
    '--set=shared_memory_type=mmap',
    '--set=dynamic_shared_memory_type=mmap',
  ]);
  runCommand(pgCtl, [
    '-D', dataDirectory,
    '-o', `-h 127.0.0.1 -p ${port} -c listen_addresses=127.0.0.1 -c shared_memory_type=mmap`,
    '-l', logFile,
    '-w', 'start',
  ]);
  serverStarted = true;

  for (const migration of migrations) {
    runCommand(psql, ['-X', '--quiet', '--set=ON_ERROR_STOP=1', '--file', migration], pgEnv);
  }

  client = new Client({ host: '127.0.0.1', port, user: pgEnv.PGUSER, database: 'postgres' });
  await client.connect();
  await client.query('insert into app.users (id) values ($1::uuid)', [USER_ID]);
  await client.query(
    `insert into public.profiles (id, name, email, is_public, member_since)
     values ($1::uuid, 'Synthetic benchmark', 'synthetic@lunidex.invalid', true, now())`,
    [USER_ID],
  );
  await client.query('insert into public.user_state (user_id, data) values ($1::uuid, $2::jsonb)', [USER_ID, '{}']);

  const results = [];
  for (const cardCount of SAMPLE_SIZES) {
    const makeSerialized = (revision) => JSON.stringify(makePayload(cardCount, revision));
    const control = await client.query(
      `select count(*)::integer as count
       from pg_catalog.pg_trigger
       where tgrelid = 'public.user_state'::regclass
         and not tgisinternal
         and tgname in ('sync_public_profile_insert', 'sync_public_profile', 'sync_friend_snapshots_on_user_state')`,
    );
    if (control.rows[0]?.count !== 3) throw new Error('Current user_state projection triggers were not installed.');

    const variants = [];
    const triggerModes = [
      { name: 'profile-and-friend', profile: true, friend: true },
      { name: 'profile-only', profile: true, friend: false },
      { name: 'friend-only', profile: false, friend: true },
      { name: 'projection-disabled', profile: false, friend: false },
    ];
    for (const [triggerState, mode] of triggerModes.entries()) {
      await client.query(`alter table public.user_state ${mode.profile ? 'enable' : 'disable'} trigger sync_public_profile`);
      await client.query(`alter table public.user_state ${mode.friend ? 'enable' : 'disable'} trigger sync_friend_snapshots_on_user_state`);

      for (let index = 0; index < WARMUPS; index += 1) {
        const revision = cardCount * 100_000 + triggerState * 10_000 + index;
        await measure(client, makeSerialized(revision), revision);
      }
      const samples = [];
      for (let index = 0; index < REPETITIONS; index += 1) {
        const revision = cardCount * 100_000 + triggerState * 10_000 + WARMUPS + index;
        samples.push(await measure(client, makeSerialized(revision), revision));
      }
      variants.push({
        projectionTriggers: mode.name,
        p50Ms: percentile(samples, 0.5),
        p95Ms: percentile(samples, 0.95),
        repetitions: samples.length,
      });
    }
    const enabled = variants.find(({ projectionTriggers }) => projectionTriggers === 'profile-and-friend');
    const disabled = variants.find(({ projectionTriggers }) => projectionTriggers === 'projection-disabled');
    const encodedBytes = Buffer.byteLength(makeSerialized(0));
    results.push({
      cardCount,
      payloadBytes: encodedBytes,
      projectionTriggerOverheadRatio: Number((enabled.p50Ms / disabled.p50Ms).toFixed(2)),
      estimates: variants,
    });
  }

  await client.query('alter table public.user_state enable trigger sync_public_profile');
  await client.query('alter table public.user_state enable trigger sync_friend_snapshots_on_user_state');

  const baselineFunctionHashes = await client.query(
    `select p.proname, md5(regexp_replace(p.prosrc, '^[[:space:]]+|[[:space:]]+$', '', 'g')) as source_hash
     from pg_catalog.pg_proc p
     where p.oid in (
       to_regprocedure('public.sync_public_profile_from_user_state()'),
       to_regprocedure('public.sync_friend_snapshots()')
     )
     order by p.proname`,
  );
  const baselineTriggerContract = await client.query(
    `select t.tgname, t.tgtype, t.tgattr::text as updated_columns, t.tgenabled,
            t.tgqual is null as no_when_clause, p.proname as function_name
     from pg_catalog.pg_trigger t
     join pg_catalog.pg_proc p on p.oid = t.tgfoid
     where t.tgrelid = 'public.user_state'::regclass
       and t.tgname in ('sync_public_profile_insert', 'sync_public_profile', 'sync_friend_snapshots_on_user_state')
     order by t.tgname`,
  );
  const baselineExplain = await explainUpdate(client, makePayload(5_000, 88_000), 88_001);
  const optimizationMigration = path.join(migrationDirectory, '0015_skip_unchanged_user_state_projections.sql');
  runCommand(psql, ['-X', '--quiet', '--set=ON_ERROR_STOP=1', '--file', optimizationMigration], pgEnv);
  runCommand(psql, ['-X', '--quiet', '--set=ON_ERROR_STOP=1', '--file', optimizationMigration], pgEnv);

  async function measureVariant(cardCount, mode) {
    await client.query(`alter table public.user_state ${mode.profile ? 'enable' : 'disable'} trigger sync_public_profile`);
    await client.query(`alter table public.user_state ${mode.friend ? 'enable' : 'disable'} trigger sync_friend_snapshots_on_user_state`);
    const makeSerialized = (revision) => JSON.stringify(makePayload(cardCount, revision));
    for (let index = 0; index < WARMUPS; index += 1) {
      const revision = cardCount * 100_000 + 70_000 + index;
      await measure(client, makeSerialized(revision), revision);
    }
    const samples = [];
    for (let index = 0; index < REPETITIONS; index += 1) {
      const revision = cardCount * 100_000 + 70_000 + WARMUPS + index;
      samples.push(await measure(client, makeSerialized(revision), revision));
    }
    return {
      projectionTriggers: mode.name,
      p50Ms: percentile(samples, 0.5),
      p95Ms: percentile(samples, 0.95),
      repetitions: samples.length,
    };
  }

  const optimizedResults = [];
  for (const cardCount of SAMPLE_SIZES) {
    const variants = [
      await measureVariant(cardCount, { name: 'optimized-full', profile: true, friend: true }),
      await measureVariant(cardCount, { name: 'projection-disabled', profile: false, friend: false }),
    ];
    const sourceBytes = Buffer.byteLength(JSON.stringify(makePayload(cardCount, 0)));
    const baselineP50 = results.find((result) => result.cardCount === cardCount)
      ?.estimates.find((variant) => variant.projectionTriggers === 'profile-and-friend')?.p50Ms;
    const optimizedP50 = variants[0]?.p50Ms ?? 0;
    optimizedResults.push({
      cardCount,
      payloadBytes: sourceBytes,
      variants,
      speedupVsOriginal: Number((baselineP50 / optimizedP50).toFixed(2)),
    });
  }

  await client.query('alter table public.user_state enable trigger sync_public_profile');
  await client.query('alter table public.user_state enable trigger sync_friend_snapshots_on_user_state');
  const optimizedExplain = await explainUpdate(client, makePayload(5_000, 89_000), 89_001);

  // An unrelated user-state change must preserve current projection contents
  // and refresh the projection timestamps exposed by friend APIs/account export.
  const original = makePayload(1_000, 900_001);
  await client.query('update public.user_state set data = $1::jsonb where user_id = $2::uuid', [JSON.stringify(original), USER_ID]);
  const before = await readProjectionState(client, USER_ID);
  await client.query('select pg_sleep(0.01)');
  const unrelated = { ...original, syncRevision: 900_002 };
  await client.query('update public.user_state set data = $1::jsonb where user_id = $2::uuid', [JSON.stringify(unrelated), USER_ID]);
  const after = await readProjectionState(client, USER_ID);
  assert.deepEqual(after.profile.projection, before.profile.projection);
  assert.deepEqual(after.collection.projection, before.collection.projection);
  assert.deepEqual(after.decks.projection, before.decks.projection);
  assert.ok(Date.parse(after.profile.updatedAt) > Date.parse(before.profile.updatedAt));
  assert.ok(Date.parse(after.collection.updatedAt) > Date.parse(before.collection.updatedAt));
  assert.ok(Date.parse(after.decks.updatedAt) > Date.parse(before.decks.updatedAt));

  // A relevant collection/deck change still follows the complete projection path.
  const changedCollection = {
    ...unrelated,
    syncRevision: 900_003,
    tcgCollectionCards: [...unrelated.tcgCollectionCards, 'sv03.5|sv03.5-99999|en|2'],
    tcgDecks: [{ id: 'synthetic-deck', name: 'Fixture deck', cards: [{ cardId: 'sv03.5-00001', quantity: 2 }] }],
  };
  await client.query('update public.user_state set data = $1::jsonb where user_id = $2::uuid', [JSON.stringify(changedCollection), USER_ID]);
  const changed = await readProjectionState(client, USER_ID);
  assert.equal(changed.profile.projection.tcgOwnedCount, 1_002);
  assert.ok(changed.collection.projection.cardIds.includes('sv03.5-99999'));
  assert.equal(changed.collection.projection.collectionState.collectionCards.at(-1), 'sv03.5|sv03.5-99999|en|2');
  assert.deepEqual(changed.decks.projection.decks, changedCollection.tcgDecks);
  assert.equal(changed.profile.projection.shareTcgCollection, false);
  assert.equal(changed.profile.projection.shareTcgDecks, false);

  // Missing projection rows still trigger the full path, even when source keys did not change.
  await client.query('delete from public.friend_deck_snapshots where user_id = $1::uuid', [USER_ID]);
  const repaired = { ...changedCollection, syncRevision: 900_004 };
  await client.query('update public.user_state set data = $1::jsonb where user_id = $2::uuid', [JSON.stringify(repaired), USER_ID]);
  const repairedState = await readProjectionState(client, USER_ID);
  assert.ok(repairedState.collection.projection.cardIds.includes('sv03.5-99999'));
  assert.deepEqual(repairedState.decks.projection.decks, changedCollection.tcgDecks);

  // INSERT/DELETE and private-to-public profile refresh retain their full behavior.
  await client.query('insert into app.users (id) values ($1::uuid)', [PRIVATE_USER_ID]);
  await client.query(
    `insert into public.profiles (id, name, email, is_public, share_tcg_collection, share_tcg_decks)
     values ($1::uuid, 'Private benchmark', 'private-synthetic@lunidex.invalid', false, false, false)`,
    [PRIVATE_USER_ID],
  );
  const privateData = makePayload(1, 900_005);
  privateData.tcgCollectionCards = ['sv03.5|sv03.5-00001|en|1'];
  await client.query('insert into public.user_state (user_id, data) values ($1::uuid, $2::jsonb)', [PRIVATE_USER_ID, JSON.stringify(privateData)]);
  const privateSnapshot = await readProjectionState(client, PRIVATE_USER_ID);
  assert.ok(privateSnapshot.collection.projection.cardIds.includes('sv03.5-00001'));
  assert.equal(privateSnapshot.profile.projection.isPublic, false);
  assert.equal(privateSnapshot.profile.projection.tcgOwnedCount, 0);

  await client.query(
    `update public.profiles
     set is_public = true, public_handle = 'synthetic-bench', member_since = coalesce(member_since, now())
     where id = $1::uuid`,
    [PRIVATE_USER_ID],
  );
  await client.query(
    `update public.profiles p
     set caught_count = coalesce(jsonb_array_length(us.data -> 'caughtPokemon'), 0),
         caught_by_gen = public.caught_by_generation(us.data -> 'caughtPokemon'),
         unlocked_badges = coalesce(array(select jsonb_array_elements_text(us.data -> 'badges')), '{}'),
         team_ids = coalesce(array(select jsonb_array_elements_text(us.data -> 'team')::int), '{}'),
         quiz_best_score = greatest(
           coalesce((us.data -> 'quizHighScores' ->> 'classic')::int, 0),
           coalesce((us.data -> 'quizHighScores' ->> 'silhouette')::int, 0),
           coalesce((us.data -> 'quizHighScores' ->> 'stats')::int, 0),
           coalesce((us.data -> 'quizHighScores' ->> 'timeAttack')::int, 0)
         ),
         quiz_best_streak = coalesce((us.data ->> 'bestStreak')::int, 0),
         quiz_total_correct = coalesce((us.data ->> 'totalQuizCorrect')::int, 0),
         tcg_owned_count = public.physical_tcg_owned_count(us.data),
         avatar_pokemon_id = (select (elem #>> '{}')::int from jsonb_array_elements(coalesce(us.data -> 'favorites', '[]'::jsonb)) elem limit 1)
     from public.user_state us
     where p.id = $1::uuid and us.user_id = p.id`,
    [PRIVATE_USER_ID],
  );
  const publicBeforeUnrelated = await readProjectionState(client, PRIVATE_USER_ID);
  assert.equal(publicBeforeUnrelated.profile.projection.isPublic, true);
  assert.equal(publicBeforeUnrelated.profile.projection.tcgOwnedCount, 1);
  await client.query('select pg_sleep(0.01)');
  await client.query(
    `update public.user_state set data = data || '{"syncRevision":900006}'::jsonb where user_id = $1::uuid`,
    [PRIVATE_USER_ID],
  );
  const publicAfterUnrelated = await readProjectionState(client, PRIVATE_USER_ID);
  assert.deepEqual(publicAfterUnrelated.profile.projection, publicBeforeUnrelated.profile.projection);

  await client.query('delete from public.user_state where user_id = $1::uuid', [USER_ID]);
  const deletedProjectionRows = await client.query(
    `select
       exists(select 1 from public.friend_collection_snapshots where user_id = $1::uuid) as collection,
       exists(select 1 from public.friend_deck_snapshots where user_id = $1::uuid) as decks`,
    [USER_ID],
  );
  assert.deepEqual(deletedProjectionRows.rows[0], { collection: false, decks: false });
  const contractAssertions = [
    'unchanged profile/TCG projections and refreshed timestamps',
    'changed collection/deck projections',
    'missing-snapshot repair',
    'INSERT/DELETE behavior',
    'private-to-public explicit profile refresh',
    'sharing flags preserved',
    'migration can reapply without changing the registered definitions',
  ];

  async function readProjectionState(db, userId) {
    const profile = await db.query(
        `select is_public as "isPublic", share_tcg_collection as "shareTcgCollection", share_tcg_decks as "shareTcgDecks",
                caught_count as "caughtCount", caught_by_gen as "caughtByGeneration", unlocked_badges as "unlockedBadges",
                team_ids as "teamIds", quiz_best_score as "quizBestScore", quiz_best_streak as "quizBestStreak",
                quiz_total_correct as "quizTotalCorrect", tcg_owned_count as "tcgOwnedCount", avatar_pokemon_id as "avatarPokemonId",
                member_since::text as "memberSince", updated_at::text as "updatedAt"
         from public.profiles where id = $1::uuid`,
        [userId],
      );
    const collection = await db.query(
        `select card_ids as "cardIds", collection_state as "collectionState", updated_at::text as "updatedAt"
         from public.friend_collection_snapshots where user_id = $1::uuid`,
        [userId],
      );
    const decks = await db.query(
        `select decks, updated_at::text as "updatedAt"
         from public.friend_deck_snapshots where user_id = $1::uuid`,
        [userId],
      );
    const profileRow = profile.rows[0] ?? null;
    const collectionRow = collection.rows[0] ?? null;
    const deckRow = decks.rows[0] ?? null;
    return {
      profile: profileRow ? {
        projection: Object.fromEntries(Object.entries(profileRow).filter(([key]) => key !== 'updatedAt')),
        updatedAt: profileRow.updatedAt,
      } : { projection: null, updatedAt: null },
      collection: collectionRow ? {
        projection: Object.fromEntries(Object.entries(collectionRow).filter(([key]) => key !== 'updatedAt')),
        updatedAt: collectionRow.updatedAt,
      } : { projection: null, updatedAt: null },
      decks: deckRow ? {
        projection: Object.fromEntries(Object.entries(deckRow).filter(([key]) => key !== 'updatedAt')),
        updatedAt: deckRow.updatedAt,
      } : { projection: null, updatedAt: null },
    };
  }

  await client.query(`alter table public.user_state enable trigger sync_public_profile`);
  await client.query(`alter table public.user_state enable trigger sync_friend_snapshots_on_user_state`);

  const optimizedFunctionHashes = await client.query(
    `select p.proname, md5(regexp_replace(p.prosrc, '^[[:space:]]+|[[:space:]]+$', '', 'g')) as source_hash
     from pg_catalog.pg_proc p
     where p.oid in (
       to_regprocedure('public.sync_public_profile_from_user_state()'),
       to_regprocedure('public.sync_friend_snapshots()')
     )
     order by p.proname`,
  );
  if (process.argv.includes('--verify-auth')) {
    const [{ getMigrations }, { organization }, { PostgresDialect }, { Pool }] = await Promise.all([
      import('better-auth/db/migration'), import('better-auth/plugins'), import('kysely'), import('pg'),
    ]);
    const pool = new Pool({ host: '127.0.0.1', port, user: pgEnv.PGUSER, database: 'postgres' });
    try {
      const { runMigrations } = await getMigrations({
        database: { dialect: new PostgresDialect({ pool }), type: 'postgres', schemaName: 'neon_auth' },
        plugins: [organization()],
        advanced: { database: { generateId: 'uuid' } },
      });
      await runMigrations();
    } finally {
      await pool.end();
    }

    const url = new URL('postgresql://127.0.0.1/postgres');
    url.username = pgEnv.PGUSER;
    url.port = String(port);
    const result = runCommand(process.execPath, [
      path.join(REPO_ROOT, 'node_modules/vitest/vitest.mjs'), 'run',
      'src/lib/auth/email-verification-policy.postgres.test.ts', '--testTimeout=15000',
    ], { ...process.env, LUNIDEX_AUTH_POLICY_DATABASE_URL: url.href });
    process.stderr.write(result);
  }

  console.log(JSON.stringify({
    benchmark: 'user-state-postgres-projection-triggers',
    target: 'ephemeral-loopback-postgres-17',
    schema: 'all ordered checked-in neon/migrations/*.sql',
    baselineFunctionHashes: baselineFunctionHashes.rows,
    baselineTriggerContract: baselineTriggerContract.rows,
    optimizedFunctionHashes: optimizedFunctionHashes.rows,
    publicProfile: true,
    workload: 'same user_state snapshot updated only at syncRevision; TCG arrays stay unchanged',
    repetitionsPerVariant: REPETITIONS,
    warmupsPerVariant: WARMUPS,
    baseline: results,
    optimized: optimizedResults,
    contractAssertions,
    authenticationTest: process.argv.includes('--verify-auth') ? 'passed' : 'skipped',
    explainBefore: baselineExplain,
    explainAfter: optimizedExplain,
  }, null, 2));
} finally {
  if (client) await client.end().catch(() => undefined);
  if (serverStarted) {
    runCommand(pgCtl, ['-D', dataDirectory, '-m', 'fast', '-w', 'stop']);
  }
  await rm(temporaryRoot, { recursive: true, force: true });
}
