#!/usr/bin/env node

import { readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const MAX_INPUT_BYTES = 1024 * 1024;
export const MIN_INTERVAL_MS = 45_000;
export const MAX_INTERVAL_MS = 75_000;
const ALLOWED_STATES = new Set(['active', 'suspended', 'transitional', 'disabled', 'unknown']);
const ALLOWED_RESULTS = new Set(['ok', 'http_error', 'network_error', 'invalid_response']);
const STABLE_STATES = new Set(['active', 'suspended']);

function parseDurationHours(value) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 24 || parsed > 48) {
    throw new Error('Duration must be a whole number from 24 to 48 hours.');
  }
  return parsed;
}

function validRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.sampled_at !== 'string' || typeof value.state !== 'string' || typeof value.result !== 'string') return null;
  const timestamp = Date.parse(value.sampled_at);
  if (!Number.isFinite(timestamp) || !ALLOWED_STATES.has(value.state) || !ALLOWED_RESULTS.has(value.result)) return null;
  return { timestamp, state: value.state, result: value.result };
}

function roundedMinutes(milliseconds) {
  return Math.round((milliseconds / 60_000) * 100) / 100;
}

/** Summarizes state samples without ever re-emitting a source record or field. */
export function summarizeComputeStateLines(lines, durationHours) {
  const hours = parseDurationHours(durationHours);
  // Sample both boundaries of the requested duration: t=0 through t=duration.
  const expectedSamples = hours * 60 + 1;
  const samplesObserved = lines.length;
  const stateCounts = { active: 0, suspended: 0, transitional: 0, disabled: 0, unknown: 0 };
  const minutes = { active: 0, suspended: 0 };
  const transitions = { active_to_suspended: 0, suspended_to_active: 0 };
  let validRecords = 0;
  let invalidRecords = 0;
  let errors = 0;
  let gaps = 0;
  let previousTimestamp;
  let previousStableState;

  for (const line of lines) {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      invalidRecords += 1;
      previousTimestamp = undefined;
      previousStableState = undefined;
      continue;
    }

    const record = validRecord(parsed);
    if (!record) {
      invalidRecords += 1;
      previousTimestamp = undefined;
      previousStableState = undefined;
      continue;
    }
    validRecords += 1;
    stateCounts[record.state] += 1;

    let intervalIsUsable = false;
    let intervalMs = 0;
    if (previousTimestamp !== undefined) {
      intervalMs = record.timestamp - previousTimestamp;
      intervalIsUsable = intervalMs >= MIN_INTERVAL_MS && intervalMs <= MAX_INTERVAL_MS;
      if (!intervalIsUsable) gaps += 1;
    }

    if (record.result !== 'ok') errors += 1;
    const stateIsStable = record.result === 'ok' && STABLE_STATES.has(record.state);
    if (stateIsStable && previousStableState && intervalIsUsable) {
      minutes[previousStableState] += intervalMs;
      if (previousStableState === 'active' && record.state === 'suspended') {
        transitions.active_to_suspended += 1;
      } else if (previousStableState === 'suspended' && record.state === 'active') {
        transitions.suspended_to_active += 1;
      }
    }

    if (record.state === 'unknown' || record.state === 'transitional' || record.state === 'disabled') {
      previousStableState = undefined;
    } else {
      previousStableState = stateIsStable ? record.state : undefined;
    }
    previousTimestamp = record.timestamp;
  }

  const missingSamples = Math.max(0, expectedSamples - samplesObserved);
  const extraSamples = Math.max(0, samplesObserved - expectedSamples);
  const coveragePercent = Math.round((Math.min(validRecords, expectedSamples) / expectedSamples) * 10000) / 100;
  const hasNonStableState = stateCounts.transitional > 0 || stateCounts.disabled > 0 || stateCounts.unknown > 0;
  const complete = (
    samplesObserved === expectedSamples
    && validRecords === expectedSamples
    && invalidRecords === 0
    && errors === 0
    && gaps === 0
    && !hasNonStableState
  );

  return {
    status: complete ? 'COMPLETE' : 'INCOMPLETE',
    duration_hours: hours,
    expected_samples: expectedSamples,
    samples_observed: samplesObserved,
    valid_records: validRecords,
    missing_samples: missingSamples,
    extra_samples: extraSamples,
    coverage_percent: coveragePercent,
    state_counts: stateCounts,
    estimated_stable_minutes: {
      active: roundedMinutes(minutes.active),
      suspended: roundedMinutes(minutes.suspended),
    },
    observed_transitions_lower_bound: transitions,
    gaps,
    errors,
    invalid_records: invalidRecords,
  };
}

function parseArguments(argv) {
  if (argv.length !== 3 || argv[0] !== '--duration-hours') {
    throw new Error('Expected --duration-hours <24..48> <jsonl-file>.');
  }
  return { durationHours: parseDurationHours(argv[1]), filename: argv[2] };
}

function main(argv) {
  let args;
  try {
    args = parseArguments(argv);
  } catch {
    process.stderr.write('Usage: node scripts/neon/summarize-compute-state.mjs --duration-hours <24..48> <jsonl-file>\n');
    process.exitCode = 64;
    return;
  }

  let summary;
  try {
    const fileStat = statSync(args.filename);
    if (!fileStat.isFile() || fileStat.size > MAX_INPUT_BYTES) {
      summary = summarizeComputeStateLines([], args.durationHours);
      summary.status = 'INCOMPLETE';
      summary.input_too_large = fileStat.size > MAX_INPUT_BYTES;
      process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
      process.exitCode = 1;
      return;
    }
    const content = readFileSync(args.filename, 'utf8');
    const lines = content.split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    summary = summarizeComputeStateLines(lines, args.durationHours);
  } catch {
    process.stderr.write('Unable to read or summarize the supplied local sample file.\n');
    process.exitCode = 66;
    return;
  }

  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  if (summary.status !== 'COMPLETE') process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
