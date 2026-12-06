import assert from 'node:assert/strict';
import test from 'node:test';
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
    const testResult = new Proxy({ status: 'failed' }, {
      get(target, key) {
        if (key === 'status') return target.status;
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
    '',
  ].join('\n'));
  assert.doesNotMatch(output, /title|secret|email|password|attachment|error text/i);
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
    '',
  ].join('\n'));
});
