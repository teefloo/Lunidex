#!/usr/bin/env node

import { open } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const SAMPLE_INTERVAL_MS = 60_000;
export const MIN_DURATION_HOURS = 24;
export const MAX_DURATION_HOURS = 48;
export const MAX_OUTPUT_BYTES = 1024 * 1024;
export const MAX_SAMPLES = MAX_DURATION_HOURS * 60 + 1;
export const MAX_UTC_INTERVAL_DRIFT_MS = 15_000;
const MAX_ID_LENGTH = 128;
const REQUEST_TIMEOUT_MS = 10_000;
const API_ORIGIN = 'https://console.neon.tech';

const STATES = new Set(['active', 'suspended', 'transitional', 'disabled', 'unknown']);
const RESULTS = new Set(['ok', 'http_error', 'network_error', 'invalid_response']);
const TRANSITIONAL_STATES = new Set([
  'init',
  'starting',
  'stopping',
  'suspending',
  'resuming',
  'provisioning',
  'creating',
  'restarting',
  'updating',
  'deleting',
]);

export function validateDurationHours(value) {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < MIN_DURATION_HOURS || parsed > MAX_DURATION_HOURS) {
    throw new Error('Duration must be a whole number from 24 to 48 hours.');
  }
  return parsed;
}

function validateId(value, label) {
  if (typeof value !== 'string' || value.length > MAX_ID_LENGTH || !/^[a-zA-Z0-9_-]+$/.test(value)) {
    throw new Error(`${label} is invalid.`);
  }
  return value;
}

function normalizeTimestamp(value) {
  if (typeof value !== 'string' || value.length > 64) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

export function categorizeEndpointState(endpoint) {
  if (endpoint.disabled === true) return 'disabled';
  const currentState = typeof endpoint.current_state === 'string'
    ? endpoint.current_state.toLowerCase()
    : '';

  if (currentState === 'active') return 'active';
  if (currentState === 'idle' || currentState === 'suspended' || currentState === 'stopped') {
    return 'suspended';
  }
  if (currentState === 'disabled') return 'disabled';
  if (TRANSITIONAL_STATES.has(currentState)) return 'transitional';
  return 'unknown';
}

export function parseReadWriteEndpoint(payload) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.endpoints)) return null;

  const endpoints = payload.endpoints.filter((endpoint) => (
    endpoint && typeof endpoint === 'object' && endpoint.type === 'read_write'
  ));
  if (endpoints.length !== 1) return null;

  const endpoint = endpoints[0];
  if (typeof endpoint.current_state !== 'string') return null;
  if (endpoint.disabled !== undefined && typeof endpoint.disabled !== 'boolean') return null;

  return {
    state: categorizeEndpointState(endpoint),
    last_active: normalizeTimestamp(endpoint.last_active),
    started_at: normalizeTimestamp(endpoint.started_at),
    suspended_at: normalizeTimestamp(endpoint.suspended_at),
  };
}

function sanitizedRecord({ sampledAt, endpoint, result }) {
  const record = {
    sampled_at: sampledAt.toISOString(),
    state: STATES.has(endpoint?.state) ? endpoint.state : 'unknown',
  };

  for (const key of ['last_active', 'started_at', 'suspended_at']) {
    const timestamp = endpoint?.[key];
    if (typeof timestamp === 'string' && normalizeTimestamp(timestamp) === timestamp) {
      record[key] = timestamp;
    }
  }

  record.result = RESULTS.has(result) ? result : 'invalid_response';
  return record;
}

function endpointUrl(projectId, branchId) {
  return new URL(
    `/api/v2/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/endpoints`,
    API_ORIGIN,
  );
}

/**
 * Samples only Neon control-plane endpoint state. It never issues SQL and it
 * never includes response bodies, endpoint/project IDs, hosts, or credentials
 * in the output record.
 */
export async function runComputeStateSampler({
  durationHours,
  projectId,
  branchId,
  apiKey,
  appendLine,
  fetchImpl = globalThis.fetch,
  monotonicNow = () => performance.now(),
  wallClockNow = () => new Date(),
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  maxOutputBytes = MAX_OUTPUT_BYTES,
}) {
  const hours = validateDurationHours(durationHours);
  const safeProjectId = validateId(projectId, 'Project ID');
  const safeBranchId = validateId(branchId, 'Branch ID');
  if (typeof apiKey !== 'string' || apiKey.trim().length === 0) throw new Error('NEON_API_KEY is required.');
  if (typeof appendLine !== 'function' || typeof fetchImpl !== 'function') throw new Error('Sampler dependencies are unavailable.');
  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1 || maxOutputBytes > MAX_OUTPUT_BYTES) {
    throw new Error('Output size limit is invalid.');
  }

  const startedAt = monotonicNow();
  const durationMs = hours * 60 * 60 * 1000;
  const deadline = startedAt + durationMs;
  const maxSamples = Math.min(hours * 60 + 1, MAX_SAMPLES);
  const url = endpointUrl(safeProjectId, safeBranchId);
  let samples = 0;
  let bytesWritten = 0;
  let scheduledSlot = 0;
  let missedIntervals = false;
  let captureFailed = false;
  let previousSampledAtMs;

  while (samples < maxSamples) {
    const beforeSleep = monotonicNow();
    if (beforeSleep > deadline + MAX_UTC_INTERVAL_DRIFT_MS) break;

    const scheduledAt = startedAt + scheduledSlot * SAMPLE_INTERVAL_MS;
    if (scheduledAt > beforeSleep) await sleep(scheduledAt - beforeSleep);

    const sampleStartedAt = monotonicNow();
    if (sampleStartedAt > deadline + MAX_UTC_INTERVAL_DRIFT_MS) break;
    const sampledAt = wallClockNow();
    const sampledAtMs = sampledAt instanceof Date ? sampledAt.getTime() : Number.NaN;
    if (!Number.isFinite(sampledAtMs)) {
      return { status: 'incomplete', reason: 'invalid_clock', samples };
    }
    if (
      previousSampledAtMs !== undefined
      && Math.abs((sampledAtMs - previousSampledAtMs) - SAMPLE_INTERVAL_MS) > MAX_UTC_INTERVAL_DRIFT_MS
    ) {
      // UTC catches pauses or clock changes that a platform monotonic clock
      // may not include while the machine sleeps.
      missedIntervals = true;
    }
    previousSampledAtMs = sampledAtMs;

    let result = 'ok';
    let endpoint;
    let terminal = false;
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!response?.ok) {
        result = 'http_error';
        terminal = true;
      } else {
        let payload;
        try {
          payload = await response.json();
        } catch {
          result = 'invalid_response';
          terminal = true;
        }

        if (result === 'ok') {
          endpoint = parseReadWriteEndpoint(payload);
          if (!endpoint) {
            result = 'invalid_response';
            terminal = true;
          }
        }
      }
    } catch {
      // A network/timeout failure is recorded once. The next attempt remains
      // on the regular minute boundary; there is no short retry loop.
      result = 'network_error';
    }
    if (result !== 'ok') captureFailed = true;

    const record = sanitizedRecord({ sampledAt, endpoint, result });
    const line = `${JSON.stringify(record)}\n`;
    const lineBytes = Buffer.byteLength(line, 'utf8');
    if (samples >= maxSamples || bytesWritten + lineBytes > maxOutputBytes) {
      return { status: 'incomplete', reason: 'output_limit', samples };
    }

    await appendLine(line);
    bytesWritten += lineBytes;
    samples += 1;

    if (terminal) return { status: 'incomplete', reason: result, samples };

    // Schedule from the original monotonic start. A slow or stalled request
    // skips missed slots instead of creating overlapping/catch-up requests.
    const finishedAt = monotonicNow();
    const nextScheduledSlot = Math.max(
      scheduledSlot + 1,
      Math.ceil((finishedAt - startedAt) / SAMPLE_INTERVAL_MS),
    );
    if (nextScheduledSlot > scheduledSlot + 1) missedIntervals = true;
    scheduledSlot = nextScheduledSlot;
  }

  if (missedIntervals || samples !== maxSamples) {
    return { status: 'incomplete', reason: 'missed_interval', samples };
  }
  if (captureFailed) {
    return { status: 'incomplete', reason: 'capture_error', samples };
  }
  return { status: 'complete', reason: null, samples };
}

export async function openExclusiveOutput(filename) {
  const handle = await open(filename, 'wx', 0o600);
  await handle.chmod(0o600);
  return handle;
}

function parseArguments(argv) {
  const options = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key !== '--duration-hours' && key !== '--output') throw new Error('Unknown option.');
    if (options.has(key) || !argv[index + 1] || argv[index + 1].startsWith('--')) throw new Error('Missing or duplicate option value.');
    options.set(key, argv[index + 1]);
    index += 1;
  }
  const durationHours = validateDurationHours(options.get('--duration-hours'));
  const output = options.get('--output');
  if (typeof output !== 'string' || output.length === 0) throw new Error('An output file is required.');
  return { durationHours, output };
}

async function main(argv, env = process.env) {
  let parsed;
  let output;
  try {
    parsed = parseArguments(argv);
    validateId(env.NEON_PROJECT_ID, 'Project ID');
    validateId(env.NEON_BRANCH_ID, 'Branch ID');
    if (typeof env.NEON_API_KEY !== 'string' || env.NEON_API_KEY.trim().length === 0) {
      throw new Error('NEON_API_KEY is required.');
    }
    output = await openExclusiveOutput(parsed.output);
  } catch {
    process.stderr.write('Sampler configuration/output error. Verify options, required environment variables, and that the output file does not already exist.\n');
    process.exitCode = 64;
    return;
  }

  let result;
  try {
    result = await runComputeStateSampler({
      durationHours: parsed.durationHours,
      projectId: env.NEON_PROJECT_ID,
      branchId: env.NEON_BRANCH_ID,
      apiKey: env.NEON_API_KEY,
      appendLine: async (line) => output.writeFile(line, { encoding: 'utf8' }),
    });
  } catch {
    process.stderr.write('Control-plane sampling stopped; the measurement is INCOMPLETE.\n');
    process.exitCode = 1;
    await output.close();
    return;
  }

  await output.close();
  if (result.status !== 'complete') {
    process.stderr.write(`Control-plane sampling is INCOMPLETE (${result.reason}); records=${result.samples}.\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`Control-plane sampling complete; records=${result.samples}.\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
