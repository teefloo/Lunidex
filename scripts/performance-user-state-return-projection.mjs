#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { performance } from 'node:perf_hooks';
import { Client } from 'pg';

const POSTGRES_BIN_CANDIDATES = [
  process.env.PG_BIN_DIR,
  '/opt/homebrew/opt/postgresql@17/bin',
  '/usr/lib/postgresql/17/bin',
].filter((candidate) => typeof candidate === 'string' && candidate.length > 0);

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

function runCommand(binary, args) {
  const result = spawnSync(binary, args, { stdio: 'ignore' });
  if (result.error || result.status !== 0) {
    throw new Error(`Temporary benchmark command failed: ${path.basename(binary)}.`);
  }
}

function percentile(samples, fraction) {
  const sorted = [...samples].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1);
  return Number(sorted[index]?.toFixed(2) ?? 0);
}

async function measure(client, query, serialized, validate) {
  const startedAt = performance.now();
  const result = await client.query(query, [serialized]);
  const elapsedMs = performance.now() - startedAt;
  validate(result.rows[0]);
  return {
    elapsedMs,
    rowBytes: Buffer.byteLength(JSON.stringify(result.rows[0])),
  };
}

const initdb = findPostgresBinary('initdb');
const pgCtl = findPostgresBinary('pg_ctl');
const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'lunidex-user-state-projection-'));
const dataDirectory = path.join(temporaryRoot, 'data');
const logFile = path.join(temporaryRoot, 'postgres.log');
const port = await findLoopbackPort();
let serverStarted = false;
let client;

try {
  runCommand(initdb, ['-D', dataDirectory, '--auth=trust', '--no-locale', '--encoding=UTF8']);
  runCommand(pgCtl, [
    '-D', dataDirectory,
    '-o', `-h 127.0.0.1 -p ${port} -c listen_addresses=127.0.0.1 -c fsync=off -c synchronous_commit=off`,
    '-l', logFile,
    '-w', 'start',
  ]);
  serverStarted = true;

  client = new Client({
    host: '127.0.0.1',
    port,
    user: os.userInfo().username,
    database: 'postgres',
  });
  await client.connect();

  const payload = {
    favorites: [25, 150],
    tcgOwnedCards: [],
    padding: 'x'.repeat(1_500_000),
  };
  const serialized = JSON.stringify(payload);
  await client.query('create temp table user_state_bench (id integer primary key, data jsonb not null, updated_at timestamptz not null default now())');
  await client.query('insert into user_state_bench (id, data) values (1, $1::jsonb)', [serialized]);

  const returningDataQuery = `
    update user_state_bench
    set data = $1::jsonb, updated_at = clock_timestamp()
    where id = 1
    returning data, updated_at::text as updated_at
  `;
  const returningVersionQuery = `
    update user_state_bench
    set data = $1::jsonb, updated_at = clock_timestamp()
    where id = 1
    returning updated_at::text as updated_at
  `;
  const validatePayload = (row) => {
    if (!row || !isDeepStrictEqual(row.data, payload)) {
      throw new Error('PostgreSQL changed the JSONB value returned to the application.');
    }
  };
  const validateVersion = (row) => {
    if (!row?.updated_at) throw new Error('The timestamp-only update returned no version.');
  };

  for (let index = 0; index < 3; index += 1) {
    await measure(client, returningDataQuery, serialized, validatePayload);
    await measure(client, returningVersionQuery, serialized, validateVersion);
  }

  const baseline = [];
  const optimized = [];
  for (let index = 0; index < 20; index += 1) {
    baseline.push(await measure(client, returningDataQuery, serialized, validatePayload));
    optimized.push(await measure(client, returningVersionQuery, serialized, validateVersion));
  }

  const baselineP50 = percentile(baseline.map((sample) => sample.elapsedMs), 0.5);
  const optimizedP50 = percentile(optimized.map((sample) => sample.elapsedMs), 0.5);
  const baselineRowBytes = baseline[0]?.rowBytes ?? 0;
  const optimizedRowBytes = optimized[0]?.rowBytes ?? 0;

  console.log(JSON.stringify({
    benchmark: 'user-state-postgres-return-projection',
    target: 'ephemeral-loopback-postgres-17',
    payloadBytes: Buffer.byteLength(serialized),
    repetitions: baseline.length,
    baseline: {
      latencyMs: {
        p50: baselineP50,
        p25: percentile(baseline.map((sample) => sample.elapsedMs), 0.25),
        p75: percentile(baseline.map((sample) => sample.elapsedMs), 0.75),
      },
      returnedRowBytes: baselineRowBytes,
    },
    optimized: {
      latencyMs: {
        p50: optimizedP50,
        p25: percentile(optimized.map((sample) => sample.elapsedMs), 0.25),
        p75: percentile(optimized.map((sample) => sample.elapsedMs), 0.75),
      },
      returnedRowBytes: optimizedRowBytes,
    },
    p50Speedup: Number((baselineP50 / optimizedP50).toFixed(2)),
    returnedBytesReductionPercent: Number(((1 - optimizedRowBytes / baselineRowBytes) * 100).toFixed(3)),
    applicationTriggersIncluded: false,
  }));
} finally {
  if (client) await client.end().catch(() => undefined);
  if (serverStarted) {
    spawnSync(pgCtl, ['-D', dataDirectory, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' });
  }
  await rm(temporaryRoot, { recursive: true, force: true });
}
