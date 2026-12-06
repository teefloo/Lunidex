import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizeSanitizedAuthAnnotation } from './sanitized-auth-report.mjs';
import SanitizedAuthenticatedE2EReporter from './sanitized-auth-reporter.mjs';

test('authenticated reporter emits status only and never inspects test details', () => {
  const reporter = new SanitizedAuthenticatedE2EReporter();
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    const testCase = new Proxy({}, { get: () => { throw new Error('test details must not be read'); } });
    const reportBody = Buffer.from(JSON.stringify({
      phases: [
        { phase: 'signup-ui-completed', status: 'passed' },
        { phase: 'account-session-check-started', status: 'failed' },
        { phase: 'test-body-failed', status: 'failed' },
        { phase: 'email@example.test', status: 'failed' },
      ],
      outcome: 'failed',
      lastFailedPhase: 'email@example.test',
      errorCategory: 'authentication',
      cleanupStatus: 'unconfirmed',
      error: 'raw secret text must be ignored',
    }));
    const testResult = new Proxy({
      status: 'failed',
      attachments: [
        { name: 'private-email@example.test', get body() { throw new Error('unapproved attachment must not be read'); } },
        {
          name: 'sanitized-authenticated-e2e-report.json',
          contentType: 'application/json',
          body: reportBody,
        },
      ],
    }, {
      get(target, key) {
        if (key === 'status' || key === 'attachments') return target[key];
        throw new Error('errors and attachments must not be read');
      },
    });
    const runResult = new Proxy({ status: 'failed' }, {
      get(target, key) {
        if (key === 'status') return target.status;
        throw new Error('run details must not be read');
      },
    });

    reporter.onBegin();
    reporter.onTestEnd(testCase, testResult);
    reporter.onEnd(runResult);
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.equal(output, [
    '[authenticated-e2e] run=started',
    '[authenticated-e2e] test=failed',
    '[authenticated-e2e] run=failed',
    '::notice title=Sanitized authenticated E2E report::{"phases":[{"phase":"signup-ui-completed","status":"passed"},{"phase":"account-session-check-started","status":"failed"}],"outcome":"failed","failurePhase":"account-session-check-started","errorCategory":"authentication","cleanupStatus":"unconfirmed"}',
    '',
  ].join('\n'));
  assert.equal((output.match(/::notice/g) ?? []).length, 1);
  assert.doesNotMatch(output, /private-email|example\.test|secret text|lastFailedPhase|raw secret|password/i);
});

test('other test statuses are reduced to a fixed enum', () => {
  const reporter = new SanitizedAuthenticatedE2EReporter();
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    reporter.onTestEnd({}, { status: 'skipped' });
    reporter.onTestEnd({}, { status: 'timedOut' });
    reporter.onEnd({ status: 'interrupted' });
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.equal(output, [
    '[authenticated-e2e] test=skipped',
    '[authenticated-e2e] test=failed',
    '[authenticated-e2e] run=failed',
    '::notice title=Sanitized authenticated E2E report::{"phases":[],"outcome":"failed","failurePhase":null,"errorCategory":"unknown","cleanupStatus":"unconfirmed"}',
    '',
  ].join('\n'));
});

test('fallback report recovers static phases from test output when its attachment is unavailable', () => {
  const reporter = new SanitizedAuthenticatedE2EReporter();
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    const testCase = {};
    const stdout = [Buffer.from([
      '[authenticated-binder-e2e] phase=browser-context-created',
      '[authenticated-binder-e2e] ph',
    ].join('\n')), Buffer.from([
      'ase=auth-form-visible',
      '[authenticated-binder-e2e] phase=account-session-check-started',
      '[authenticated-binder-e2e] phase=test-body-failed',
      '[authenticated-binder-e2e] phase=cleanup-started',
      '[authenticated-binder-e2e] phase=cleanup-not-confirmed',
      'arbitrary output must not enter the sanitized report',
    ].join('\n'))];
    reporter.onTestEnd(testCase, { status: 'failed', attachments: [], stdout });
    reporter.onEnd({ status: 'failed' });
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.match(output, /"phases":\[\{"phase":"browser-context-created","status":"passed"\},\{"phase":"auth-form-visible","status":"passed"\},\{"phase":"account-session-check-started","status":"failed"\}\]/);
  assert.match(output, /"failurePhase":"account-session-check-started"/);
  assert.match(output, /"errorCategory":"authentication","cleanupStatus":"unconfirmed"/);
  assert.doesNotMatch(output, /arbitrary output|test-body-failed|cleanup-not-confirmed/);
});

test('fallback report identifies a cleanup failure without exposing cleanup text', () => {
  const reporter = new SanitizedAuthenticatedE2EReporter();
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    const testCase = {};
    const stdout = Buffer.from([
      '[authenticated-binder-e2e] phase=test-flow-completed',
      '[authenticated-binder-e2e] phase=cleanup-started',
      '[authenticated-binder-e2e] phase=cleanup-not-confirmed',
    ].join('\n'));
    reporter.onTestEnd(testCase, { status: 'failed', attachments: [], stdout: [stdout] });
    reporter.onEnd({ status: 'failed' });
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.match(output, /"failurePhase":"cleanup-not-confirmed","errorCategory":"cleanup","cleanupStatus":"unconfirmed"/);
});

test('fallback report confirms a completed flow when its attachment is unavailable', () => {
  const reporter = new SanitizedAuthenticatedE2EReporter();
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    const testCase = {};
    const stdout = Buffer.from([
      '[authenticated-binder-e2e] phase=test-flow-completed',
      '[authenticated-binder-e2e] phase=cleanup-started',
      '[authenticated-binder-e2e] phase=cleanup-confirmed',
    ].join('\n'));
    reporter.onTestEnd(testCase, { status: 'passed', attachments: [], stdout: [stdout] });
    reporter.onEnd({ status: 'passed' });
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.match(output, /"outcome":"passed","failurePhase":null,"errorCategory":"none","cleanupStatus":"confirmed"/);
});

test('preflight annotations preserve only fixed metadata phases and enums', () => {
  const annotation = sanitizeSanitizedAuthAnnotation({
    phases: [
      { phase: 'synthetic-auth-preflight', status: 'failed' },
      { phase: 'account@example.test', status: 'failed' },
    ],
    outcome: 'failed',
    errorCategory: 'auth_relation_missing',
    cleanupStatus: 'not-run',
    url: 'https://secret.example',
  });

  assert.deepEqual(annotation, {
    phases: [{ phase: 'synthetic-auth-preflight', status: 'failed' }],
    outcome: 'failed',
    failurePhase: 'synthetic-auth-preflight',
    errorCategory: 'auth_relation_missing',
    cleanupStatus: 'not-run',
  });
  assert.equal(JSON.stringify(annotation).includes('@example.test'), false);
  assert.equal(JSON.stringify(annotation).includes('secret.example'), false);
});
