#!/usr/bin/env node
/**
 * Rehearses migration 0015, encrypted backup/restore, restore-based rollback,
 * projection integrity, and an optimistic multi-device conflict against a
 * disposable PostgreSQL 17 cluster bound to loopback only.
 *
 * This intentionally never reads DATABASE_URL/NEON_DATABASE_URL from the
 * caller. Backup and restore subprocesses receive URLs generated for this
 * temporary cluster, and all data and encryption material live under tmpdir.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PG_CANDIDATES = [
  process.env.PG_BIN_DIR,
  '/opt/homebrew/opt/postgresql@17/bin',
  '/usr/lib/postgresql/17/bin',
].filter((candidate) => typeof candidate === 'string' && candidate.length > 0);
const USER_ID = '28c8d691-48a5-4fbb-9cf2-78aadf86834f';
const BASE_STATE = {
  favorites: [25],
  caughtPokemon: [1, 4],
  badges: ['starter'],
  team: [25],
  quizHighScores: { classic: 7 },
  bestStreak: 3,
  totalQuizCorrect: 11,
  tcgCollectionModelVersion: 3,
  tcgBrowseLanguage: 'en',
  tcgCollections: [{ id: 'fixture-en', name: 'Recovery fixture', language: 'en' }],
  tcgCollectionCards: ['sv03.5|sv03.5-00001|en|1', 'sv03.5|sv03.5-00002|en|1'],
  tcgActiveCollections: ['fixture-en'],
  tcgLegacyOwnedCards: [],
  tcgOwnedCards: [],
  tcgDecks: [{ id: 'deck-a', name: 'Fixture deck', cards: ['sv03.5-001'] }],
  syncRevision: 1,
};

function findBinary(name) {
  for (const directory of PG_CANDIDATES) {
    const candidate = path.join(directory, name);
    const result = spawnSync(candidate, ['--version'], { stdio: 'ignore' });
    if (!result.error && result.status === 0) return candidate;
  }
  const found = spawnSync('which', [name], { encoding: 'utf8' });
  if (found.status === 0) return found.stdout.trim();
  throw new Error(`PostgreSQL 17 ${name} is unavailable; set PG_BIN_DIR to its existing bin directory.`);
}

function cleanChildEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of [
    'DATABASE_URL', 'NEON_DATABASE_URL', 'TARGET_DATABASE_URL', 'SUPABASE_DB_URL',
    'PGHOST', 'PGHOSTADDR', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD',
    'PGSERVICE', 'PGSERVICEFILE', 'PGPASSFILE', 'PGOPTIONS',
  ]) delete env[key];
  return { ...env, PGSSLMODE: 'disable', PGCONNECT_TIMEOUT: '3', ...extra };
}

function run(binary, args, env = cleanChildEnv()) {
  const result = spawnSync(binary, args, {
    env,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    timeout: 180_000,
  });
  if (result.error || result.status !== 0) {
    const stderr = (result.stderr ?? '').trim().split('\n').slice(-3).join(' ');
    throw new Error(`${path.basename(binary)} failed${stderr ? ` (${stderr})` : ''}.`);
  }
  return result.stdout ?? '';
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

function connectionUrl(port, database) {
  const user = encodeURIComponent(os.userInfo().username);
  return `postgresql://${user}@127.0.0.1:${port}/${database}?sslmode=disable`;
}

async function connect(port, database) {
  const client = new Client({
    host: '127.0.0.1',
    port,
    user: os.userInfo().username,
    database,
    ssl: false,
    application_name: 'lunidex-local-recovery-rehearsal',
  });
  await client.connect();
  return client;
}

async function createDatabase(admin, name) {
  assert.match(name, /^lunidex_rehearsal_[a-z0-9_]+$/);
  await admin.query(`create database "${name}"`);
}

async function applyMigrations(psql, databaseUrl, filenames) {
  for (const filename of filenames) {
    run(psql, [
      '--no-psqlrc', '--no-password', '--quiet', '--set=ON_ERROR_STOP=1',
      `--dbname=${databaseUrl}`,
      `--file=${path.join(ROOT, 'neon/migrations', filename)}`,
    ]);
  }
}

async function createNeonAuthFixture(client) {
  await client.query(`
    create schema if not exists neon_auth;
    create table neon_auth."user" (id text primary key, email text not null);
    create table neon_auth.account (id text primary key);
    create table neon_auth.session (id text primary key);
    create table neon_auth.verification (id text primary key);
    create table neon_auth.organization (id text primary key);
    create table neon_auth.member (id text primary key);
    create table neon_auth.invitation (id text primary key);
    create table neon_auth.jwks (id text primary key);
    create table neon_auth.project_config (id text primary key);
    insert into neon_auth."user" values ('fixture-user', 'fixture@lunidex.invalid');
    insert into neon_auth.account values ('fixture-account');
    insert into neon_auth.session values ('fixture-session');
    insert into neon_auth.verification values ('fixture-verification');
    insert into neon_auth.organization values ('fixture-organization');
    insert into neon_auth.member values ('fixture-member');
    insert into neon_auth.invitation values ('fixture-invitation');
    insert into neon_auth.jwks values ('excluded-key-placeholder');
    insert into neon_auth.project_config values ('excluded-config-placeholder');
  `);
}

async function seedApplicationFixture(client) {
  await client.query('insert into app.users (id) values ($1::uuid)', [USER_ID]);
  await client.query(
    `insert into public.profiles (id, name, email, is_public, member_since)
     values ($1::uuid, 'Synthetic recovery fixture', 'fixture@lunidex.invalid', true, now())`,
    [USER_ID],
  );
  await client.query('insert into public.user_state (user_id, data) values ($1::uuid, $2::jsonb)', [USER_ID, BASE_STATE]);
}

async function projectionFingerprint(client) {
  const result = await client.query(
    `select jsonb_build_object(
       'userState', (select to_jsonb(s) from public.user_state s where user_id = $1::uuid),
       'profile', (select to_jsonb(p) from public.profiles p where id = $1::uuid),
       'collection', (select to_jsonb(s) from public.friend_collection_snapshots s where user_id = $1::uuid),
       'deck', (select to_jsonb(s) from public.friend_deck_snapshots s where user_id = $1::uuid)
     ) as fingerprint`,
    [USER_ID],
  );
  return result.rows[0]?.fingerprint;
}

async function projectedValues(client) {
  const result = await client.query(
    `select jsonb_build_object(
       'userState', (select data from public.user_state where user_id = $1::uuid),
       'profile', (select jsonb_build_object(
         'avatarPokemonId', avatar_pokemon_id,
         'caughtCount', caught_count,
         'badges', unlocked_badges,
         'team', team_ids,
         'tcgOwnedCount', tcg_owned_count,
         'quizBestScore', quiz_best_score,
         'quizBestStreak', quiz_best_streak,
         'quizTotalCorrect', quiz_total_correct
       ) from public.profiles where id = $1::uuid),
       'collection', (select jsonb_build_object(
         'cardIds', card_ids,
         'state', collection_state
       ) from public.friend_collection_snapshots where user_id = $1::uuid),
       'decks', (select decks from public.friend_deck_snapshots where user_id = $1::uuid)
     ) as projection`,
    [USER_ID],
  );
  return result.rows[0]?.projection;
}

async function functionHashes(client) {
  const result = await client.query(
    `select p.proname, md5(regexp_replace(p.prosrc, '^[[:space:]]+|[[:space:]]+$', '', 'g')) as source_hash
     from pg_catalog.pg_proc p
     where p.oid in (
       to_regprocedure('public.sync_public_profile_from_user_state()'),
       to_regprocedure('public.sync_friend_snapshots()')
     )
     order by p.proname`,
  );
  return Object.fromEntries(result.rows.map((row) => [row.proname, row.source_hash]));
}

async function projectionTimestamps(client) {
  const result = await client.query(
    `select jsonb_build_object(
       'profile', (select updated_at from public.profiles where id = $1::uuid),
       'collection', (select updated_at from public.friend_collection_snapshots where user_id = $1::uuid),
       'deck', (select updated_at from public.friend_deck_snapshots where user_id = $1::uuid)
     ) as timestamps`,
    [USER_ID],
  );
  return result.rows[0]?.timestamps;
}

async function assertPostMigrationProjectionBehavior(client) {
  const before = await projectedValues(client);
  const beforeTimestamps = await projectionTimestamps(client);
  await client.query('select pg_sleep(0.01)');
  await client.query(
    `update public.user_state
     set data = data || jsonb_build_object('syncRevision', 2)
     where user_id = $1::uuid`,
    [USER_ID],
  );
  const afterUnchanged = await projectedValues(client);
  assert.deepEqual(afterUnchanged, {
    ...before,
    userState: { ...before.userState, syncRevision: 2 },
  }, 'unchanged source projection fields must remain identical');
  const unchangedTimestamps = await projectionTimestamps(client);
  for (const table of ['profile', 'collection', 'deck']) {
    assert.ok(Date.parse(unchangedTimestamps[table]) > Date.parse(beforeTimestamps[table]), `${table} projection timestamp refreshes`);
  }

  await client.query(
    `update public.user_state
     set data = data || jsonb_build_object(
       'favorites', '[150,25]'::jsonb,
       'tcgCollectionCards', '[
         "sv03.5|sv03.5-00001|en|1",
         "sv03.5|sv03.5-00002|en|1",
         "sv03.5|sv03.5-00003|en|1"
       ]'::jsonb,
       'tcgDecks', '[{"id":"deck-a","name":"Updated fixture deck","cards":["sv03.5-001","sv03.5-002"]}]'::jsonb,
       'syncRevision', 3
     )
     where user_id = $1::uuid`,
    [USER_ID],
  );
  const changed = await projectedValues(client);
  assert.equal(changed.profile.avatarPokemonId, 150);
  assert.equal(changed.profile.tcgOwnedCount, 3);
  assert.deepEqual(changed.collection.cardIds.sort(), ['sv03.5-00001', 'sv03.5-00002', 'sv03.5-00003']);
  assert.equal(changed.collection.state.collectionCards.length, 3);
  assert.equal(changed.decks[0]?.name, 'Updated fixture deck');
  return changed.userState;
}

function deviceEdit(base, deviceId, favoriteId) {
  const data = structuredClone(base);
  data.favorites = [...new Set([...(data.favorites ?? []), favoriteId])].sort((a, b) => a - b);
  const metadata = structuredClone(data.__sync ?? { version: 3, clock: 1, fields: {}, collections: {} });
  metadata.collections.favorites ??= {};
  for (const existingId of data.favorites) {
    metadata.collections.favorites[String(existingId)] ??= {
      clock: metadata.fields.favorites?.clock ?? 1,
      deviceId: metadata.fields.favorites?.deviceId ?? 'fixture-device',
      present: true,
    };
  }
  const clock = metadata.clock + 1;
  metadata.clock = clock;
  metadata.fields.favorites = { clock, deviceId };
  metadata.collections.favorites[String(favoriteId)] = { clock, deviceId, present: true };
  data.__sync = metadata;
  return data;
}

function mergeFavoriteConflicts(remote, local) {
  const merged = structuredClone(remote);
  const entries = {
    ...(remote.__sync?.collections?.favorites ?? {}),
    ...(local.__sync?.collections?.favorites ?? {}),
  };
  const present = Object.entries(entries)
    .filter(([, entry]) => entry.present)
    .map(([id]) => Number(id))
    .filter(Number.isSafeInteger)
    .sort((a, b) => a - b);
  merged.favorites = present;
  merged.__sync = {
    ...remote.__sync,
    clock: Math.max(remote.__sync?.clock ?? 0, local.__sync?.clock ?? 0),
    fields: { ...remote.__sync?.fields, ...local.__sync?.fields },
    collections: { ...remote.__sync?.collections, favorites: entries },
  };
  return merged;
}

async function exerciseMultiDeviceConflict(first, second) {
  const initial = await first.query(
    'select data, updated_at::text as updated_at from public.user_state where user_id = $1::uuid',
    [USER_ID],
  );
  const base = initial.rows[0];
  assert.ok(base?.updated_at);
  const deviceA = deviceEdit(base.data, 'device-a', 300);
  const deviceB = deviceEdit(base.data, 'device-b', 400);

  const writeA = await first.query(
    `update public.user_state set data = $1::jsonb
     where user_id = $2::uuid and updated_at = $3::timestamptz
     returning updated_at::text as updated_at`,
    [JSON.stringify(deviceA), USER_ID, base.updated_at],
  );
  assert.equal(writeA.rowCount, 1, 'device A wins the first conditional write');

  const staleWriteB = await second.query(
    `update public.user_state set data = $1::jsonb
     where user_id = $2::uuid and updated_at = $3::timestamptz
     returning updated_at::text as updated_at`,
    [JSON.stringify(deviceB), USER_ID, base.updated_at],
  );
  assert.equal(staleWriteB.rowCount, 0, 'device B receives a stale-version conflict');

  const latest = await second.query(
    'select data, updated_at::text as updated_at from public.user_state where user_id = $1::uuid',
    [USER_ID],
  );
  const current = latest.rows[0];
  const merged = mergeFavoriteConflicts(current.data, deviceB);
  const retry = await second.query(
    `update public.user_state set data = $1::jsonb
     where user_id = $2::uuid and updated_at = $3::timestamptz
     returning updated_at::text as updated_at`,
    [JSON.stringify(merged), USER_ID, current.updated_at],
  );
  assert.equal(retry.rowCount, 1, 'device B retries with the merged current version');
  const final = await second.query('select data from public.user_state where user_id = $1::uuid', [USER_ID]);
  assert.deepEqual(final.rows[0].data.favorites, [25, 150, 300, 400]);
  assert.equal(final.rows[0].data.__sync.collections.favorites['300'].deviceId, 'device-a');
  assert.equal(final.rows[0].data.__sync.collections.favorites['400'].deviceId, 'device-b');
  return { firstWrite: 'accepted', staleWrite: 'conflict', retry: 'accepted', preservedFavorites: final.rows[0].data.favorites };
}

async function backup(backupScript, env, prefix) {
  run('/bin/bash', [backupScript, '--output-dir', env.BACKUP_OUTPUT_DIR, '--prefix', prefix], env);
  const files = (await readdir(env.BACKUP_OUTPUT_DIR)).filter((filename) => filename.startsWith(`${prefix}-`) && filename.endsWith('.dump.enc'));
  assert.equal(files.length, 1, `${prefix} must produce exactly one encrypted dump`);
  return path.join(env.BACKUP_OUTPUT_DIR, files[0]);
}

async function restore(restoreScript, env, backupFile, targetUrl) {
  run('/bin/bash', [restoreScript, '--backup-file', backupFile, '--clean-target'], {
    ...env,
    TARGET_DATABASE_URL: targetUrl,
  });
}

async function assertAuthRestoreContract(client) {
  const result = await client.query(`
    select
      (select count(*)::integer from neon_auth.session) as sessions,
      (select count(*)::integer from neon_auth.verification) as verifications,
      (select count(*)::integer from neon_auth."user") as users,
      (select count(*)::integer from neon_auth.account) as accounts,
      to_regclass('neon_auth.jwks') is not null as has_excluded_jwks,
      to_regclass('neon_auth.project_config') is not null as has_excluded_config
  `);
  const rows = result.rows[0];
  assert.deepEqual(rows, {
    sessions: 0,
    verifications: 0,
    users: 1,
    accounts: 1,
    has_excluded_jwks: false,
    has_excluded_config: false,
  });
}

const initdb = findBinary('initdb');
const pgCtl = findBinary('pg_ctl');
const psql = findBinary('psql');
const migrationsDir = path.join(ROOT, 'neon/migrations');
const allMigrations = (await readdir(migrationsDir))
  .filter((filename) => /^\d{4}_.+\.sql$/u.test(filename))
  .sort();
const optimizationMigration = '0015_skip_unchanged_user_state_projections.sql';
assert.ok(allMigrations.includes(optimizationMigration), 'migration 0015 exists');
const migrationsBefore0015 = allMigrations.filter((filename) => filename !== optimizationMigration);
const initialSchemaSql = await readFile(path.join(migrationsDir, '0001_lunidex_app.sql'), 'utf8');
const legacyProfileFunction = initialSchemaSql.match(
  /create or replace function public\.sync_public_profile_from_user_state\(\)[\s\S]*?^\$\$;/imu,
);
assert.ok(legacyProfileFunction, 'the exact initial profile projection function is available for the production baseline rehearsal');
const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'lunidex-postgres-recovery-'));
await chmod(temporaryRoot, 0o700);
const dataDirectory = path.join(temporaryRoot, 'postgres-data');
const logFile = path.join(temporaryRoot, 'postgres.log');
const backupDirectory = path.join(temporaryRoot, 'backups');
const keyFile = path.join(temporaryRoot, 'backup.key');
const port = await findLoopbackPort();
const suffix = randomBytes(4).toString('hex');
const sourceName = `lunidex_rehearsal_source_${suffix}`;
const restoredName = `lunidex_rehearsal_restored_${suffix}`;
const rollbackName = `lunidex_rehearsal_rollback_${suffix}`;
const sourceUrl = connectionUrl(port, sourceName);
const restoredUrl = connectionUrl(port, restoredName);
const rollbackUrl = connectionUrl(port, rollbackName);
const backupScript = path.join(ROOT, 'scripts/deployment/backup-postgres.sh');
const restoreScript = path.join(ROOT, 'scripts/deployment/restore-postgres.sh');
const isolatedEnv = cleanChildEnv({
  BACKUP_OUTPUT_DIR: backupDirectory,
  BACKUP_ENCRYPTION_KEY_FILE: keyFile,
});

let serverStarted = false;
let admin;
let source;
let postRestore;
let rollback;

try {
  await writeFile(keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 });
  await chmod(keyFile, 0o600);
  await mkdir(backupDirectory, { mode: 0o700 });

  run(initdb, [
    '-D', dataDirectory,
    '--auth=trust',
    '--no-locale',
    '--encoding=UTF8',
    '--set=shared_memory_type=mmap',
    '--set=dynamic_shared_memory_type=mmap',
  ]);
  run(pgCtl, [
    '-D', dataDirectory,
    '-o', `-h 127.0.0.1 -p ${port} -c listen_addresses=127.0.0.1 -c shared_memory_type=mmap -c dynamic_shared_memory_type=mmap -c unix_socket_directories=''`,
    '-l', logFile,
    '-w', 'start',
  ]);
  serverStarted = true;

  admin = await connect(port, 'postgres');
  await createDatabase(admin, sourceName);
  await createDatabase(admin, restoredName);
  await createDatabase(admin, rollbackName);

  await applyMigrations(psql, sourceUrl, migrationsBefore0015);
  source = await connect(port, sourceName);
  await createNeonAuthFixture(source);
  await seedApplicationFixture(source);

  const seededProjection = await projectionFingerprint(source);
  await source.query(legacyProfileFunction[0]);
  assert.deepEqual(await projectionFingerprint(source), seededProjection, 'installing the known legacy function does not rewrite projection data');
  assert.deepEqual(await functionHashes(source), {
    sync_friend_snapshots: '2ed35a52e91e6f0b0cdbcbeac4f07bb7',
    sync_public_profile_from_user_state: '645f253a696927caf5f24b5fb650d41f',
  }, 'the rehearsal starts from the exact profile/friend function pair found in production');

  const beforeMigrationProjection = await projectionFingerprint(source);
  const baselineHashes = await functionHashes(source);
  const preMigrationBackup = await backup(backupScript, {
    ...isolatedEnv,
    DATABASE_URL: sourceUrl,
  }, 'lunidex-pre-0015');

  await applyMigrations(psql, sourceUrl, [optimizationMigration]);
  const afterMigrationProjection = await projectionFingerprint(source);
  assert.deepEqual(afterMigrationProjection, beforeMigrationProjection, 'migration 0015 does not rewrite user data or projection rows');
  const migratedHashes = await functionHashes(source);
  assert.notDeepEqual(migratedHashes, baselineHashes, 'migration 0015 replaces the guarded projection functions');
  await applyMigrations(psql, sourceUrl, [optimizationMigration]);
  assert.deepEqual(await functionHashes(source), migratedHashes, 'migration 0015 can be safely reapplied');

  await assertPostMigrationProjectionBehavior(source);
  const first = await connect(port, sourceName);
  const second = await connect(port, sourceName);
  const conflict = await exerciseMultiDeviceConflict(first, second);
  await first.end();
  await second.end();

  const postMigrationProjection = await projectionFingerprint(source);
  const postMigrationBackup = await backup(backupScript, {
    ...isolatedEnv,
    DATABASE_URL: sourceUrl,
  }, 'lunidex-post-0015');

  await restore(restoreScript, isolatedEnv, postMigrationBackup, restoredUrl);
  postRestore = await connect(port, restoredName);
  assert.deepEqual(await projectionFingerprint(postRestore), postMigrationProjection, 'post-migration restore preserves source, profiles, and friend projections');
  assert.deepEqual(await functionHashes(postRestore), migratedHashes, 'restored post-migration functions match migration 0015');
  await assertAuthRestoreContract(postRestore);

  await restore(restoreScript, isolatedEnv, preMigrationBackup, rollbackUrl);
  rollback = await connect(port, rollbackName);
  assert.deepEqual(await projectionFingerprint(rollback), beforeMigrationProjection, 'pre-migration archive restores the original projection state');
  assert.deepEqual(await functionHashes(rollback), baselineHashes, 'restore-based rollback restores the pre-0015 functions');
  await assertAuthRestoreContract(rollback);

  console.log(JSON.stringify({
    benchmark: 'postgres-migration-backup-restore-rollback',
    target: 'ephemeral-loopback-postgres-17',
    migrationsApplied: migrationsBefore0015.length + 1,
    migration0015Reapply: 'idempotent',
    encryptedBackups: 2,
    postMigrationRestore: 'projection and function hashes match; sessions/verification invalidated; excluded auth key/config absent',
    rollback: 'restored pre-0015 encrypted backup; original projection and function hashes match',
    multiDeviceConflict: conflict,
    secrets: 'ephemeral key stored 0600 under temporary directory; no credentials printed',
  }, null, 2));
} finally {
  await Promise.allSettled([source?.end(), postRestore?.end(), rollback?.end(), admin?.end()]);
  if (serverStarted) {
    try {
      run(pgCtl, ['-D', dataDirectory, '-m', 'fast', '-w', 'stop']);
    } catch {
      run(pgCtl, ['-D', dataDirectory, '-m', 'immediate', '-w', 'stop']);
    }
  }
  await rm(temporaryRoot, { recursive: true, force: true });
}
