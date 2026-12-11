import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sanitizeSanitizedAuthAnnotation } from './sanitized-auth-report.cjs';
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

    reporter.onBegin({}, { allTests: () => [] });
    reporter.onTestEnd(testCase, testResult);
    reporter.onEnd(runResult);
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.equal(output, [
    '[authenticated-e2e] run=started',
    '[authenticated-e2e] tests-discovered=0',
    '[authenticated-e2e] test=failed',
    '[authenticated-e2e] run=failed',
    '::notice title=Sanitized authenticated E2E report::{"phases":[{"phase":"signup-ui-completed","status":"passed"},{"phase":"account-session-check-started","status":"failed"}],"outcome":"failed","testStatus":"failed","failurePhase":"account-session-check-started","errorCategory":"authentication","cleanupStatus":"unconfirmed","lastCleanupPhase":null,"discoveredTestCount":0}',
    '',
  ].join('\n'));
  assert.equal((output.match(/::notice/g) ?? []).length, 1);
  assert.doesNotMatch(output, /private-email|example\.test|secret text|lastFailedPhase|raw secret|password/i);
});

test('publishes only the sanitized report file after a failed E2E run', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'lunidex-auth-e2e-report-'));
  const reportPath = join(tempDir, 'sanitized-authenticated-e2e-report.json');
  const reporter = new SanitizedAuthenticatedE2EReporter({ reportPath });
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    const reportBody = Buffer.from(JSON.stringify({
      phases: [
        { phase: 'signup-ui-completed', status: 'passed' },
        { phase: 'account-session-check-started', status: 'failed' },
        { phase: 'private@example.test', status: 'failed' },
      ],
      outcome: 'failed',
      lastFailedPhase: 'account-session-check-started',
      errorCategory: 'authentication',
      cleanupStatus: 'confirmed',
      email: 'private@example.test',
      userId: 'synthetic-user-id',
      accessToken: 'secret-token-value',
      error: 'raw failure text',
    }));
    reporter.onBegin({}, { allTests: () => [{}] });
    reporter.onTestBegin({});
    reporter.onTestEnd({}, {
      status: 'failed',
      attachments: [{
        name: 'sanitized-authenticated-e2e-report.json',
        contentType: 'application/json',
        body: reportBody,
      }],
      stdout: [Buffer.from('private@example.test secret-token-value raw failure text')],
    });
    reporter.onEnd({ status: 'failed' });

    const published = JSON.parse(readFileSync(reportPath, 'utf8'));
    assert.deepEqual(published, {
      phases: [
        { phase: 'signup-ui-completed', status: 'passed' },
        { phase: 'account-session-check-started', status: 'failed' },
      ],
      outcome: 'failed',
      testStatus: 'failed',
      failurePhase: 'account-session-check-started',
      errorCategory: 'authentication',
      cleanupStatus: 'confirmed',
      lastCleanupPhase: null,
      discoveredTestCount: 1,
    });
    assert.doesNotMatch(JSON.stringify(published), /private@example\.test|synthetic-user-id|secret-token-value|raw failure text/i);
    assert.match(output, /::notice title=Sanitized authenticated E2E report::/);
    assert.doesNotMatch(output, /private@example\.test|synthetic-user-id|secret-token-value|raw failure text/i);
  } finally {
    process.stdout.write = originalWrite;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('emits only the number of discovered tests without reading test details', () => {
  const reporter = new SanitizedAuthenticatedE2EReporter();
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    const testCase = new Proxy({}, {
      get() {
        throw new Error('test titles and details must not be read');
      },
    });
    const config = new Proxy({}, {
      get() {
        throw new Error('configuration details must not be read');
      },
    });
    reporter.onBegin(config, { allTests: () => [testCase, testCase] });
    reporter.onEnd({ status: 'failed' });
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.match(output, /\[authenticated-e2e\] tests-discovered=2/);
  assert.match(output, /"discoveredTestCount":2/);
  assert.doesNotMatch(output, /test titles|configuration details/);
});

test('timedOut remains a fixed status and timeout category', () => {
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
    '[authenticated-e2e] test=timed_out',
    '[authenticated-e2e] run=failed',
    '::notice title=Sanitized authenticated E2E report::{"phases":[{"phase":"playwright-test-started","status":"failed"}],"outcome":"failed","testStatus":"timed_out","failurePhase":"playwright-test-started","errorCategory":"timeout","cleanupStatus":"unconfirmed","lastCleanupPhase":null,"discoveredTestCount":null}',
    '',
  ].join('\n'));
});

test('timeout remains the root failure while unconfirmed cleanup reports only its safe phase', () => {
  const reporter = new SanitizedAuthenticatedE2EReporter();
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    reporter.onTestBegin({});
    reporter.onTestEnd({}, {
      status: 'timedOut',
      attachments: [{
        name: 'sanitized-authenticated-e2e-report.json',
        contentType: 'application/json',
        body: Buffer.from(JSON.stringify({
          phases: [{ phase: 'test-flow-completed', status: 'passed' }],
          outcome: 'failed',
          lastFailedPhase: 'cleanup-started',
          errorCategory: 'cleanup',
          cleanupStatus: 'unconfirmed',
          lastCleanupPhase: 'cleanup-deletion-incomplete',
          email: 'private@example.test',
          error: 'raw failure details',
        })),
      }],
    });
    reporter.onEnd({ status: 'failed' });
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.match(output, /"testStatus":"timed_out"/);
  assert.match(output, /"failurePhase":"test-flow-completed"/);
  assert.match(output, /"errorCategory":"timeout"/);
  assert.match(output, /"cleanupStatus":"unconfirmed"/);
  assert.match(output, /"lastCleanupPhase":"cleanup-deletion-incomplete"/);
  assert.doesNotMatch(output, /"failurePhase":"cleanup-started"/);
  assert.doesNotMatch(output, /private@example\.test|raw failure details/);
});

test('failed test with no phase data gets only the fixed Playwright start fallback', () => {
  const reporter = new SanitizedAuthenticatedE2EReporter();
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    reporter.onTestBegin({});
    reporter.onTestEnd({}, {
      status: 'failed',
      attachments: [{
        name: 'sanitized-authenticated-e2e-report.json',
        contentType: 'application/json',
        body: Buffer.from(JSON.stringify({ phases: [], outcome: 'failed', errorCategory: 'unknown', cleanupStatus: 'unconfirmed' })),
      }],
      stdout: [Buffer.from('raw private@example.test failure detail')],
    });
    reporter.onEnd({ status: 'failed' });
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.match(output, /\[authenticated-e2e\] test=started/);
  assert.match(output, /"phases":\[\{"phase":"playwright-test-started","status":"failed"\}\]/);
  assert.match(output, /"failurePhase":"playwright-test-started","errorCategory":"test_setup","cleanupStatus":"unconfirmed","lastCleanupPhase":null/);
  assert.doesNotMatch(output, /private@example\.test|failure detail/);
});

test('Playwright start fallback is not added when a failed result already has test phases', () => {
  const reporter = new SanitizedAuthenticatedE2EReporter();
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    const testCase = {};
    reporter.onTestBegin(testCase);
    reporter.onTestEnd(testCase, {
      status: 'failed',
      attachments: [{
        name: 'sanitized-authenticated-e2e-report.json',
        contentType: 'application/json',
        body: Buffer.from(JSON.stringify({
          phases: [{ phase: 'telemetry-routing-install-started', status: 'failed' }],
          outcome: 'failed',
          lastFailedPhase: 'telemetry-routing-install-started',
          errorCategory: 'browser_setup',
          cleanupStatus: 'not-needed',
        })),
      }],
      stdout: [],
    });
    reporter.onEnd({ status: 'failed' });
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.match(output, /"phases":\[\{"phase":"telemetry-routing-install-started","status":"failed"\}\]/);
  assert.doesNotMatch(output, /playwright-test-started/);
  assert.match(output, /"failurePhase":"telemetry-routing-install-started","errorCategory":"browser_setup"/);
});

test('failed runner with no test results gets only the fixed run-start fallback', () => {
  const reporter = new SanitizedAuthenticatedE2EReporter();
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    const runResult = new Proxy({ status: 'failed' }, {
      get(target, key) {
        if (key === 'status') return target.status;
        throw new Error('runner details must not be read');
      },
    });
    reporter.onEnd(runResult);
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.match(output, /"phases":\[\{"phase":"playwright-run-started","status":"failed"\}\]/);
  assert.match(output, /"failurePhase":"playwright-run-started","errorCategory":"test_setup","cleanupStatus":"unconfirmed","lastCleanupPhase":null,"discoveredTestCount":null/);
  assert.doesNotMatch(output, /arbitrary|secret-value|example\.test/i);
});

test('global Playwright errors contribute only a classified enum to fallback reports', () => {
  const reporter = new SanitizedAuthenticatedE2EReporter();
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    reporter.onBegin({}, { allTests: () => [] });
    const globalError = new Proxy({}, {
      get(_target, key) {
        if (key === 'message') return 'Failed to load playwright.config.ts for private@example.test token=secret-value';
        throw new Error('only the message may be inspected');
      },
    });
    reporter.onError(globalError);
    const runResult = new Proxy({ status: 'failed' }, {
      get(target, key) {
        if (key === 'status') return target.status;
        throw new Error('runner details must not be read');
      },
    });
    reporter.onEnd(runResult);
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.match(output, /"phase":"playwright-run-started","status":"failed"/);
  assert.match(output, /"errorCategory":"playwright_config","cleanupStatus":"unconfirmed","lastCleanupPhase":null,"discoveredTestCount":0/);
  assert.doesNotMatch(output, /private@example\.test|secret-value|Failed to load/);
});

test('failed run with a test result but no phase report gets a test-start fallback', () => {
  const reporter = new SanitizedAuthenticatedE2EReporter();
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    reporter.onTestEnd({}, { status: 'failed', attachments: [], stdout: [] });
    reporter.onEnd({ status: 'failed' });
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.match(output, /"phases":\[\{"phase":"playwright-test-started","status":"failed"\}\]/);
  assert.match(output, /"failurePhase":"playwright-test-started","errorCategory":"test_setup","cleanupStatus":"unconfirmed"/);
  assert.doesNotMatch(output, /unknown|example\.test|secret/);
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
  assert.match(output, /"lastCleanupPhase":"cleanup-not-confirmed"/);
  assert.doesNotMatch(output, /arbitrary output|test-body-failed/);
});

test('fallback report identifies browser setup failure and actual no-account cleanup status', () => {
  const reporter = new SanitizedAuthenticatedE2EReporter();
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    reporter.onTestEnd({}, {
      status: 'failed',
      attachments: [],
      stdout: [Buffer.from([
        '[authenticated-binder-e2e] phase=test-setup-started',
        '[authenticated-binder-e2e] phase=synthetic-credentials-create-started',
        '[authenticated-binder-e2e] phase=synthetic-credentials-created',
        '[authenticated-binder-e2e] phase=browser-context-create-started',
        'private@example.test token=do-not-retain',
        '[authenticated-binder-e2e] phase=test-body-failed',
        '[authenticated-binder-e2e] phase=cleanup-started',
        '[authenticated-binder-e2e] phase=cleanup-not-needed',
      ].join('\n'))],
    });
    reporter.onEnd({ status: 'failed' });
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.match(output, /"phases":\[\{"phase":"test-setup-started","status":"passed"\},\{"phase":"synthetic-credentials-create-started","status":"passed"\},\{"phase":"synthetic-credentials-created","status":"passed"\},\{"phase":"browser-context-create-started","status":"failed"\}\]/);
  assert.match(output, /"failurePhase":"browser-context-create-started","errorCategory":"browser_setup","cleanupStatus":"not-needed"/);
  assert.doesNotMatch(output, /private@example\.test|do-not-retain/);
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

  assert.match(output, /"outcome":"passed","testStatus":"passed","failurePhase":null,"errorCategory":"none","cleanupStatus":"confirmed","lastCleanupPhase":null/);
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
    lastCleanupPhase: null,
  });
  assert.equal(JSON.stringify(annotation).includes('@example.test'), false);
  assert.equal(JSON.stringify(annotation).includes('secret.example'), false);
});
