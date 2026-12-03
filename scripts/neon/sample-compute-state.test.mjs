import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  MAX_OUTPUT_BYTES,
  MAX_SAMPLES,
  SAMPLE_INTERVAL_MS,
  MAX_UTC_INTERVAL_DRIFT_MS,
  categorizeEndpointState,
  openExclusiveOutput,
  parseReadWriteEndpoint,
  runComputeStateSampler,
  validateDurationHours,
} from './sample-compute-state.mjs';

const API_KEY = 'test-secret-never-output';
const PROJECT_ID = 'project-test-123';
const BRANCH_ID = 'br-test-456';
const START = new Date('2026-12-02T10:00:00.000Z');

function makeResponse(payload, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => payload };
}

function makeEndpoint(overrides = {}) {
  return {
    id: 'ep-private-id',
    host: 'private-host.neon.tech',
    type: 'read_write',
    current_state: 'active',
    last_active: '2026-12-02T09:59:00Z',
    started_at: '2026-12-02T08:00:00Z',
    suspended_at: 'not-a-timestamp',
    ...overrides,
  };
}

function endpointPayload(endpoint = makeEndpoint()) {
  return { endpoints: [{ type: 'read_only', host: 'ignore.neon.tech' }, endpoint] };
}

function createHarness({ fetchImpl, durationHours = 24, maxOutputBytes = MAX_OUTPUT_BYTES } = {}) {
  let monotonic = 0;
  const lines = [];
  const requestOptions = [];
  const requestUrls = [];
  const sampler = runComputeStateSampler({
    durationHours,
    projectId: PROJECT_ID,
    branchId: BRANCH_ID,
    apiKey: API_KEY,
    appendLine: async (line) => lines.push(line),
    fetchImpl: async (url, options) => {
      requestUrls.push(url.toString());
      requestOptions.push(options);
      return fetchImpl(url, options, () => monotonic, (milliseconds) => { monotonic += milliseconds; });
    },
    monotonicNow: () => monotonic,
    wallClockNow: () => new Date(START.getTime() + monotonic),
    sleep: async (milliseconds) => { monotonic += milliseconds; },
    maxOutputBytes,
  });

  return { sampler, lines, requestOptions, requestUrls, getMonotonic: () => monotonic };
}

test('duration is explicitly bounded to whole 24–48 hour windows', () => {
  assert.equal(validateDurationHours('24'), 24);
  assert.equal(validateDurationHours(48), 48);
  for (const value of [0, 23, 49, 24.5, 'not-a-number']) {
    assert.throws(() => validateDurationHours(value));
  }
  assert.equal(MAX_SAMPLES, 2881);
});

test('samples only read_write state and writes fixed fields without identifiers or secrets', async () => {
  const harness = createHarness({
    fetchImpl: async () => makeResponse(endpointPayload()),
  });
  const result = await harness.sampler;
  assert.equal(result.status, 'complete');
  assert.equal(harness.lines.length, 1441);
  assert.equal(Buffer.byteLength(harness.lines.join(''), 'utf8') <= MAX_OUTPUT_BYTES, true);

  const first = JSON.parse(harness.lines[0]);
  assert.deepEqual(first, {
    sampled_at: START.toISOString(),
    state: 'active',
    last_active: '2026-12-02T09:59:00.000Z',
    started_at: '2026-12-02T08:00:00.000Z',
    result: 'ok',
  });
  assert.equal(harness.requestOptions[0].method, 'GET');
  assert.deepEqual(Object.keys(harness.requestOptions[0].headers).sort(), ['accept', 'authorization']);
  assert.equal(harness.requestOptions[0].headers.authorization, `Bearer ${API_KEY}`);
  assert.equal(harness.requestUrls[0], `https://console.neon.tech/api/v2/projects/${PROJECT_ID}/branches/${BRANCH_ID}/endpoints`);

  const output = harness.lines.join('');
  for (const forbidden of [API_KEY, PROJECT_ID, BRANCH_ID, 'ep-private-id', 'private-host.neon.tech', 'ignore.neon.tech']) {
    assert.equal(output.includes(forbidden), false, `unexpected output field: ${forbidden}`);
  }
});

test('categorizes active, idle, disabled, transitional, and unknown states', () => {
  assert.equal(categorizeEndpointState({ current_state: 'active' }), 'active');
  assert.equal(categorizeEndpointState({ current_state: 'idle' }), 'suspended');
  assert.equal(categorizeEndpointState({ current_state: 'init' }), 'transitional');
  assert.equal(categorizeEndpointState({ current_state: 'future-state' }), 'unknown');
  assert.equal(categorizeEndpointState({ current_state: 'active', disabled: true }), 'disabled');
  assert.equal(parseReadWriteEndpoint(endpointPayload(makeEndpoint({ current_state: 'resuming' }))).state, 'transitional');
  assert.equal(parseReadWriteEndpoint(endpointPayload(makeEndpoint({ current_state: 'idle' }))).state, 'suspended');
});

test('invalid payload is recorded without response content and stops as incomplete', async () => {
  const invalidResponses = [
    makeResponse({ secret: 'body-must-not-leak' }),
    { ok: true, status: 200, json: async () => { throw new Error('private parse detail'); } },
  ];
  for (const response of invalidResponses) {
    const harness = createHarness({ fetchImpl: async () => response });
    const result = await harness.sampler;
    assert.deepEqual(result, { status: 'incomplete', reason: 'invalid_response', samples: 1 });
    assert.deepEqual(JSON.parse(harness.lines[0]), {
      sampled_at: START.toISOString(),
      state: 'unknown',
      result: 'invalid_response',
    });
    assert.equal(harness.lines.join('').includes('body-must-not-leak'), false);
    assert.equal(harness.lines.join('').includes('private parse detail'), false);
  }
});

test('48-hour maximum observes exactly 2,881 boundary-inclusive scheduled samples', async () => {
  const harness = createHarness({
    durationHours: 48,
    fetchImpl: async () => makeResponse(endpointPayload()),
  });
  const result = await harness.sampler;
  assert.deepEqual(result, { status: 'complete', reason: null, samples: MAX_SAMPLES });
  assert.equal(harness.lines.length, 2881);
});

test('401, 403, and 429 produce anonymized http_error records and stop', async (t) => {
  for (const status of [401, 403, 429]) {
    await t.test(`HTTP ${status}`, async () => {
      let bodyRead = false;
      const harness = createHarness({
        fetchImpl: async () => ({
          ok: false,
          status,
          json: async () => {
            bodyRead = true;
            return { message: API_KEY, host: 'body-host.neon.tech' };
          },
        }),
      });
      const result = await harness.sampler;
      assert.deepEqual(result, { status: 'incomplete', reason: 'http_error', samples: 1 });
      assert.equal(bodyRead, false);
      assert.deepEqual(JSON.parse(harness.lines[0]), {
        sampled_at: START.toISOString(),
        state: 'unknown',
        result: 'http_error',
      });
      assert.equal(harness.lines.join('').includes(API_KEY), false);
      assert.equal(harness.lines.join('').includes(String(status)), false);
    });
  }
});

test('transient network failure waits for the next minute slot without overlap or catch-up', async () => {
  const starts = [];
  let concurrent = 0;
  let maxConcurrent = 0;
  const harness = createHarness({
    fetchImpl: async (_url, _options, now, advance) => {
      concurrent += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      starts.push(now());
      if (starts.length === 1) {
        advance(125_000);
        concurrent -= 1;
        throw new Error('network error details must never be logged');
      }
      concurrent -= 1;
      return makeResponse({ message: 'forbidden' }, { ok: false, status: 403 });
    },
  });

  const result = await harness.sampler;
  assert.deepEqual(result, { status: 'incomplete', reason: 'http_error', samples: 2 });
  assert.deepEqual(starts, [0, 180_000]);
  assert.equal(maxConcurrent, 1);
  assert.deepEqual(harness.lines.map((line) => JSON.parse(line).result), ['network_error', 'http_error']);
  assert.equal(harness.lines.join('').includes('network error details'), false);
});

test('UTC timestamp gaps detect a machine suspension even when the monotonic clock advances only one interval', async () => {
  let monotonic = 0;
  let wallOffset = 0;
  let sleepCount = 0;
  const lines = [];
  const result = await runComputeStateSampler({
    durationHours: 24,
    projectId: PROJECT_ID,
    branchId: BRANCH_ID,
    apiKey: API_KEY,
    appendLine: async (line) => lines.push(line),
    fetchImpl: async () => makeResponse(endpointPayload()),
    monotonicNow: () => monotonic,
    wallClockNow: () => new Date(START.getTime() + monotonic + wallOffset),
    sleep: async (milliseconds) => {
      monotonic += milliseconds;
      sleepCount += 1;
      if (sleepCount === 1) wallOffset += 5 * SAMPLE_INTERVAL_MS;
    },
  });

  assert.equal(MAX_UTC_INTERVAL_DRIFT_MS, 15_000);
  assert.deepEqual(result, { status: 'incomplete', reason: 'missed_interval', samples: 1441 });
  const timestamps = lines.slice(0, 3).map((line) => Date.parse(JSON.parse(line).sampled_at));
  assert.equal(timestamps[1] - timestamps[0], 6 * SAMPLE_INTERVAL_MS);
  assert.equal(timestamps[2] - timestamps[1], SAMPLE_INTERVAL_MS);
});

test('a recovered network error still marks the full observation INCOMPLETE', async () => {
  let fetchCount = 0;
  const harness = createHarness({
    fetchImpl: async () => {
      fetchCount += 1;
      if (fetchCount === 3) throw new Error('transient details are private');
      return makeResponse(endpointPayload());
    },
  });

  const result = await harness.sampler;
  assert.deepEqual(result, { status: 'incomplete', reason: 'capture_error', samples: 1441 });
  assert.equal(fetchCount, 1441);
  assert.equal(JSON.parse(harness.lines[2]).result, 'network_error');
  assert.equal(harness.lines.join('').includes('transient details'), false);
});

test('hard output byte limit stops before writing beyond the configured cap', async () => {
  const harness = createHarness({
    fetchImpl: async () => makeResponse(endpointPayload()),
    maxOutputBytes: 1,
  });
  const result = await harness.sampler;
  assert.deepEqual(result, { status: 'incomplete', reason: 'output_limit', samples: 0 });
  assert.equal(harness.lines.length, 0);
});

test('exclusive output creation uses mode 0600 and refuses to overwrite', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'neon-state-test-'));
  const filename = path.join(directory, 'state.jsonl');
  try {
    const handle = await openExclusiveOutput(filename);
    await handle.close();
    const permissions = (await stat(filename)).mode & 0o777;
    assert.equal(permissions, 0o600);
    await assert.rejects(() => openExclusiveOutput(filename));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('configuration rejects identifiers with path delimiters before any fetch', async () => {
  let fetchCalls = 0;
  await assert.rejects(() => runComputeStateSampler({
    durationHours: 24,
    projectId: '../private',
    branchId: BRANCH_ID,
    apiKey: API_KEY,
    appendLine: async () => {},
    fetchImpl: async () => { fetchCalls += 1; },
  }));
  assert.equal(fetchCalls, 0);
});
