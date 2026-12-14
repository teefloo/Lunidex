#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const LIMITS = Object.freeze({
  durationSeconds: { min: 10, max: 300, default: 60 },
  httpConcurrency: { min: 1, max: 10, default: 2 },
  pgbenchConcurrency: { min: 1, max: 5, default: 5 },
  requestTimeoutMs: 5_000,
  maxCookieFileBytes: 16_384,
});

export const PG_BENCH_SQL = [
  'SELECT count(*) FROM app.users',
  'SELECT count(*) FROM public.profiles',
  'SELECT count(*) FROM neon_auth."session" WHERE "expiresAt" > now()',
].join('\n');

export function buildReadOnlySql(syntheticEmail) {
  if (typeof syntheticEmail !== 'string'
    || !/^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,126}@lunidex\.invalid$/.test(syntheticEmail)) {
    fail('synthetic_better_auth_session_required');
  }
  return [
    `SELECT 1 / CASE WHEN EXISTS (SELECT 1 FROM neon_auth."session" s JOIN neon_auth."user" u ON u.id = s."userId" WHERE u.email = '${syntheticEmail}' AND s."expiresAt" > now()) THEN 1 ELSE 0 END`,
    ...PG_BENCH_SQL.split('\n'),
  ].join('\n');
}

export class LocalLoadError extends Error {
  constructor(category) {
    super(category);
    this.name = 'LocalLoadError';
    this.category = category;
  }
}

function fail(category) {
  throw new LocalLoadError(category);
}

function loopbackHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return host === '127.0.0.1' || (isIP(host) === 6 && host === '::1');
}

export function validateOptions(options) {
  if (!options || typeof options !== 'object') fail('load_limit_exceeded');
  for (const key of ['durationSeconds', 'httpConcurrency', 'pgbenchConcurrency']) {
    const value = options[key];
    const { min, max } = LIMITS[key];
    if (!Number.isSafeInteger(value) || value < min || value > max) fail('load_limit_exceeded');
  }
  return options;
}

export function parseOptions(argv) {
  const options = {
    durationSeconds: LIMITS.durationSeconds.default,
    httpConcurrency: LIMITS.httpConcurrency.default,
    pgbenchConcurrency: LIMITS.pgbenchConcurrency.default,
  };
  const keys = new Map([
    ['--duration-seconds', 'durationSeconds'],
    ['--http-concurrency', 'httpConcurrency'],
    ['--pgbench-concurrency', 'pgbenchConcurrency'],
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const key = keys.get(argv[index]);
    if (!key || index + 1 >= argv.length) fail('invalid_arguments');
    const raw = argv[index + 1];
    if (!/^\d+$/.test(raw)) fail('invalid_arguments');
    const value = Number(raw);
    const { min, max } = LIMITS[key];
    if (!Number.isSafeInteger(value) || value < min || value > max) fail('load_limit_exceeded');
    options[key] = value;
    index += 1;
  }
  return validateOptions(options);
}

export function validateDatabaseUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 4_096) fail('database_url_missing_or_invalid');
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail('database_url_missing_or_invalid');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !loopbackHost(url.hostname)
    || url.search || url.hash
    || !url.username) fail('database_target_not_allowed');

  let database;
  try {
    database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  } catch {
    fail('database_target_not_allowed');
  }
  if (!/^lunidex_rehearsal_(?:load|run)_[a-z0-9][a-z0-9_]{0,55}$/.test(database)
    || /^lunidex_rehearsal_(?:recovered|reference)(?:_|$)/.test(database)) {
    fail('database_target_not_allowed');
  }

  try {
    return Object.freeze({
      host: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port || '5432',
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database,
    });
  } catch {
    fail('database_target_not_allowed');
  }
}

export function validateAppUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail('app_target_not_allowed');
  }
  if (url.protocol !== 'http:' || !loopbackHost(url.hostname)
    || url.username || url.password || url.search || url.hash
    || !['', '/'].includes(url.pathname)) fail('app_target_not_allowed');
  return new URL('/api/auth/get-session', url.origin);
}

export function validateCookie(cookie) {
  if (typeof cookie !== 'string' || cookie.length === 0 || cookie.length > LIMITS.maxCookieFileBytes
    || /[\r\n\0]/.test(cookie)) fail('synthetic_cookie_invalid');
  const pairs = cookie.split(';').map((part) => part.trim());
  const sessionCookie = pairs.find((part) => /^(?:__Secure-)?lunidex-auth\.session_token=[^;\s]+$/.test(part));
  if (!sessionCookie) fail('synthetic_cookie_invalid');
  return cookie;
}

export async function readSyntheticCookieFile(filename, repoRoot = REPO_ROOT) {
  if (typeof filename !== 'string' || !path.isAbsolute(filename)) fail('cookie_file_not_allowed');
  let fileInfo;
  let filePath;
  let rootPath;
  try {
    fileInfo = await lstat(filename);
    filePath = await realpath(filename);
    rootPath = await realpath(repoRoot);
  } catch {
    fail('cookie_file_not_allowed');
  }
  const relative = path.relative(rootPath, filePath);
  if (fileInfo.isSymbolicLink() || !fileInfo.isFile() || (fileInfo.mode & 0o077) !== 0
    || relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
    fail('cookie_file_not_allowed');
  }
  let contents;
  try {
    const bytes = await readFile(filePath);
    if (bytes.length > LIMITS.maxCookieFileBytes) fail('cookie_file_not_allowed');
    contents = bytes.toString('utf8').trim();
    bytes.fill(0);
  } catch (error) {
    if (error instanceof LocalLoadError) throw error;
    fail('cookie_file_not_allowed');
  }
  return validateCookie(contents);
}

export function buildPgbenchArgs(target, options, sqlFile) {
  return [
    '-n', '-M', 'simple',
    '-h', target.host,
    '-p', target.port,
    '-U', target.user,
    '-d', target.database,
    '-c', String(options.pgbenchConcurrency),
    '-j', String(Math.min(2, options.pgbenchConcurrency)),
    '-T', String(options.durationSeconds),
    '-P', '5',
    '-R', String(options.pgbenchConcurrency * 2),
    '-f', sqlFile,
  ];
}

function percentile(samples, fraction) {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)].toFixed(2));
}

async function requestSession(endpoint, cookie, signal) {
  const started = performance.now();
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: { accept: 'application/json', cookie },
    cache: 'no-store',
    redirect: 'manual',
    signal: AbortSignal.any([signal, AbortSignal.timeout(LIMITS.requestTimeoutMs)]),
  });
  const body = await response.text();
  if (body.length > 64_000) fail('auth_response_too_large');
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    fail('auth_response_invalid');
  }
  const userEmail = payload && typeof payload === 'object' && payload.user && typeof payload.user === 'object'
    ? payload.user.email
    : null;
  const authenticatedSyntheticUser = typeof userEmail === 'string' && userEmail.endsWith('@lunidex.invalid')
    && Boolean(payload.session);
  return {
    status: response.status,
    elapsedMs: performance.now() - started,
    authenticatedSyntheticUser,
    syntheticEmail: authenticatedSyntheticUser ? userEmail : null,
  };
}

function safePgEnvironment(target) {
  const env = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    LANG: 'C',
    LC_ALL: 'C',
    PGHOST: target.host,
    PGPORT: target.port,
    PGUSER: target.user,
    PGDATABASE: target.database,
    PGSSLMODE: 'disable',
    PGCONNECT_TIMEOUT: '3',
    PGAPPNAME: 'lunidex-local-combined-load',
    PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=5000',
  };
  if (target.password) env.PGPASSWORD = target.password;
  return env;
}

function launchPgbench(target, options, sqlFile) {
  const child = spawn('pgbench', buildPgbenchArgs(target, options, sqlFile), {
    env: safePgEnvironment(target),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout = `${stdout}${chunk}`.slice(-16_384); });
  // Never emit raw libpq/pgbench diagnostics: they can contain connection details.
  child.stderr.resume();
  const completed = new Promise((resolve, reject) => {
    child.once('error', () => reject(new LocalLoadError('pgbench_unavailable_or_failed')));
    child.once('close', (code, signal) => {
      if (code !== 0) reject(new LocalLoadError('pgbench_failed'));
      else resolve({ code, signal, stdout });
    });
  });
  return { child, completed };
}

export function parsePgbenchSummary(stdout) {
  const transactions = /number of transactions actually processed:\s*(\d+)/i.exec(stdout)?.[1];
  const failed = /number of failed transactions:\s*(\d+)/i.exec(stdout)?.[1];
  const latency = /latency average\s*=\s*([\d.]+)\s*ms/i.exec(stdout)?.[1];
  const tps = /tps\s*=\s*([\d.]+)/i.exec(stdout)?.[1];
  return {
    transactions: transactions ? Number(transactions) : null,
    failedTransactions: failed ? Number(failed) : null,
    averageLatencyMs: latency ? Number(latency) : null,
    transactionsPerSecond: tps ? Number(tps) : null,
  };
}

async function runHttpWorkers(endpoint, cookie, options, controller) {
  const deadline = Date.now() + options.durationSeconds * 1_000;
  const latencies = [];
  const totals = { requests: 0, success: 0, unauthorizedOrUnexpected: 0, errors: 0 };
  const worker = async () => {
    while (!controller.signal.aborted && Date.now() < deadline) {
      try {
        const result = await requestSession(endpoint, cookie, controller.signal);
        totals.requests += 1;
        latencies.push(result.elapsedMs);
        if (result.status === 200 && result.authenticatedSyntheticUser) totals.success += 1;
        else totals.unauthorizedOrUnexpected += 1;
      } catch (error) {
        if (controller.signal.aborted) return;
        totals.requests += 1;
        totals.errors += 1;
        if (error?.name === 'AbortError' || error?.name === 'TimeoutError') totals.errors += 0;
      }
      try {
        await delay(1_000, undefined, { signal: controller.signal });
      } catch {
        return;
      }
    }
  };
  await Promise.all(Array.from({ length: options.httpConcurrency }, worker));
  return {
    ...totals,
    latencyMs: { p50: percentile(latencies, 0.50), p95: percentile(latencies, 0.95), p99: percentile(latencies, 0.99) },
  };
}

export async function runCombinedLoad({ env = process.env, options = parseOptions([]) } = {}) {
  validateOptions(options);
  if (env.LUNIDEX_LOCAL_LOAD_CONFIRM !== 'true') fail('explicit_local_confirmation_required');
  const target = validateDatabaseUrl(env.LUNIDEX_LOAD_DATABASE_URL);
  const endpoint = validateAppUrl(env.LUNIDEX_LOAD_APP_URL);
  const cookie = await readSyntheticCookieFile(env.LUNIDEX_LOAD_COOKIE_FILE);

  const initial = await requestSession(endpoint, cookie, new AbortController().signal);
  if (initial.status !== 200 || !initial.authenticatedSyntheticUser) fail('synthetic_better_auth_session_required');

  const tempDir = await mkdtemp(path.join(os.tmpdir(), `lunidex-local-load-${randomUUID()}-`));
  const sqlFile = path.join(tempDir, 'read-only.sql');
  const controller = new AbortController();
  let pgbench;
  let hardStop;
  let forceStop;
  const terminateChild = () => {
    if (pgbench && pgbench.child.exitCode === null && pgbench.child.signalCode === null) {
      pgbench.child.kill('SIGTERM');
      if (!forceStop) {
        forceStop = setTimeout(() => pgbench.child.kill('SIGKILL'), 2_000);
        forceStop.unref();
      }
    }
  };
  const interrupt = (exitCode) => {
    process.exitCode = exitCode;
    controller.abort();
    terminateChild();
  };
  const onInterrupt = () => interrupt(130);
  const onTerminate = () => interrupt(143);
  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onTerminate);
  try {
    const initialEmail = initial.syntheticEmail;
    if (!initialEmail) fail('synthetic_better_auth_session_required');
    await writeFile(sqlFile, `${buildReadOnlySql(initialEmail)}\n`, { mode: 0o600, flag: 'wx' });
    if (controller.signal.aborted) fail('load_interrupted');
    pgbench = launchPgbench(target, options, sqlFile);
    hardStop = setTimeout(() => {
      terminateChild();
    }, (options.durationSeconds + 10) * 1_000);
    hardStop.unref();
    const [http, pgbenchResult] = await Promise.all([
      runHttpWorkers(endpoint, cookie, options, controller),
      pgbench.completed,
    ]);
    if (http.success === 0 || http.unauthorizedOrUnexpected > 0) fail('authenticated_http_load_failed');
    const pgSummary = parsePgbenchSummary(pgbenchResult.stdout);
    if (pgSummary.failedTransactions !== 0 || pgSummary.transactions === 0) fail('pgbench_read_load_failed');
    return {
      target: 'loopback-only',
      database: target.database,
      durationSeconds: options.durationSeconds,
      httpConcurrency: options.httpConcurrency,
      pgbenchConcurrency: options.pgbenchConcurrency,
      http,
      pgbench: pgSummary,
    };
  } finally {
    process.removeListener('SIGINT', onInterrupt);
    process.removeListener('SIGTERM', onTerminate);
    controller.abort();
    if (hardStop) clearTimeout(hardStop);
    if (forceStop) clearTimeout(forceStop);
    if (pgbench && pgbench.child.exitCode === null && pgbench.child.signalCode === null) {
      pgbench.child.kill('SIGTERM');
      const killTimer = setTimeout(() => pgbench.child.kill('SIGKILL'), 2_000);
      killTimer.unref();
      await Promise.race([pgbench.completed.catch(() => undefined), delay(2_500)]);
      clearTimeout(killTimer);
    }
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function main() {
  try {
    const result = await runCombinedLoad({ options: parseOptions(process.argv.slice(2)) });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    const category = error instanceof LocalLoadError ? error.category : 'local_load_failed';
    process.stderr.write(`Local combined load stopped: ${category}\n`);
    if (process.exitCode !== 130 && process.exitCode !== 143) process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
