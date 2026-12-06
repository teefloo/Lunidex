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
    '::notice title=Sanitized authenticated E2E report::{"phases":[{"phase":"signup-ui-completed","status":"passed"},{"phase":"account-session-check-started","status":"failed"}],"outcome":"failed","errorCategory":"authentication","cleanupStatus":"unconfirmed"}',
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
    '::notice title=Sanitized authenticated E2E report::{"phases":[],"outcome":"failed","errorCategory":"cleanup","cleanupStatus":"unconfirmed"}',
    '',
  ].join('\n'));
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
    errorCategory: 'auth_relation_missing',
    cleanupStatus: 'not-run',
  });
  assert.equal(JSON.stringify(annotation).includes('@example.test'), false);
  assert.equal(JSON.stringify(annotation).includes('secret.example'), false);
});
