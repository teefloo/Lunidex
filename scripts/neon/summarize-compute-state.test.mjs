import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_INPUT_BYTES,
  MAX_INTERVAL_MS,
  MIN_INTERVAL_MS,
  summarizeComputeStateLines,
} from './summarize-compute-state.mjs';

const START_MS = Date.parse('2026-12-02T10:00:00.000Z');

function makeLines(durationHours, stateForIndex, options = {}) {
  const lines = [];
  for (let index = 0; index <= durationHours * 60; index += 1) {
    const timestamp = START_MS + index * 60_000 + (options.timestampOffset?.(index) ?? 0);
    lines.push(JSON.stringify({
      sampled_at: new Date(timestamp).toISOString(),
      state: stateForIndex(index),
      result: options.resultForIndex?.(index) ?? 'ok',
      // These deliberately sensitive-looking input fields must never appear in output.
      host: 'private.neon.tech',
      id: 'ep-private-id',
      token: 'private-token',
    }));
  }
  return lines;
}

test('complete hourly state sample reports approximate stable minutes and observed transition lower bounds', () => {
  const lines = makeLines(24, (index) => (index < 720 ? 'active' : 'suspended'));
  const summary = summarizeComputeStateLines(lines, 24);

  assert.equal(summary.status, 'COMPLETE');
  assert.equal(summary.expected_samples, 1441);
  assert.equal(summary.samples_observed, 1441);
  assert.equal(summary.valid_records, 1441);
  assert.equal(summary.coverage_percent, 100);
  assert.deepEqual(summary.state_counts, {
    active: 720,
    suspended: 721,
    transitional: 0,
    disabled: 0,
    unknown: 0,
  });
  assert.deepEqual(summary.estimated_stable_minutes, { active: 720, suspended: 720 });
  assert.deepEqual(summary.observed_transitions_lower_bound, {
    active_to_suspended: 1,
    suspended_to_active: 0,
  });
  assert.equal(summary.gaps, 0);
  assert.equal(summary.errors, 0);
  const output = JSON.stringify(summary);
  for (const forbidden of ['private.neon.tech', 'ep-private-id', 'private-token', 'sampled_at', 'token']) {
    assert.equal(output.includes(forbidden), false);
  }
});

test('a removed sample and a 60-second interval gap make coverage INCOMPLETE', () => {
  const lines = makeLines(24, () => 'active');
  lines.splice(12, 1);
  const summary = summarizeComputeStateLines(lines, 24);
  assert.equal(summary.status, 'INCOMPLETE');
  assert.equal(summary.samples_observed, 1440);
  assert.equal(summary.missing_samples, 1);
  assert.ok(summary.gaps >= 1);
});

test('intervals outside the 45–75 second bound are not counted as stable duration', () => {
  assert.equal(MIN_INTERVAL_MS, 45_000);
  assert.equal(MAX_INTERVAL_MS, 75_000);
  const lines = makeLines(24, () => 'active', {
    timestampOffset: (index) => (index === 5 ? 120_000 : 0),
  });
  const summary = summarizeComputeStateLines(lines, 24);
  assert.equal(summary.status, 'INCOMPLETE');
  assert.ok(summary.gaps >= 1);
  assert.ok(summary.estimated_stable_minutes.active < 1439);
});

test('errors and unknown, transitional, or disabled states make the summary INCOMPLETE', () => {
  const lines = makeLines(24, (index) => {
    if (index === 20) return 'unknown';
    if (index === 21) return 'transitional';
    if (index === 22) return 'disabled';
    return 'active';
  }, { resultForIndex: (index) => (index === 19 ? 'network_error' : 'ok') });
  const summary = summarizeComputeStateLines(lines, 24);
  assert.equal(summary.status, 'INCOMPLETE');
  assert.equal(summary.errors, 1);
  assert.equal(summary.state_counts.unknown, 1);
  assert.equal(summary.state_counts.transitional, 1);
  assert.equal(summary.state_counts.disabled, 1);
});

test('malformed lines only affect aggregate counters and never leak their content', () => {
  const secretLine = '{"sampled_at":"2026-12-02T10:00:00.000Z","state":"unknown","result":"ok","secret":"do-not-output"}';
  const summary = summarizeComputeStateLines([secretLine, 'broken-sensitive-input'], 24);
  assert.equal(summary.status, 'INCOMPLETE');
  assert.equal(summary.invalid_records, 1);
  const output = JSON.stringify(summary);
  assert.equal(output.includes('do-not-output'), false);
  assert.equal(output.includes('broken-sensitive-input'), false);
});

test('duration limits are enforced and input byte bound stays fixed at one MiB', () => {
  assert.throws(() => summarizeComputeStateLines([], 23));
  assert.throws(() => summarizeComputeStateLines([], 49));
  assert.equal(MAX_INPUT_BYTES, 1024 * 1024);
});
