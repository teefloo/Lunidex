import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSanitizedAuthReport,
  classifySanitizedAuthFailure,
  classifyPlaywrightGlobalError,
  parseSanitizedAuthPhaseLine,
  sanitizeSanitizedAuthAnnotation,
} from './sanitized-auth-report.cjs';

test('classifies only static phases into a bounded category enum', () => {
  assert.equal(classifySanitizedAuthFailure('signup-ui-completed'), 'authentication');
  assert.equal(classifySanitizedAuthFailure('session-api-confirmation-timed-out'), 'timeout');
  assert.equal(classifySanitizedAuthFailure('transient-sync-failure-observed'), 'synchronization');
  assert.equal(classifySanitizedAuthFailure('binder-form-opened'), 'assertion');
  assert.equal(classifySanitizedAuthFailure('synthetic-credentials-create-started'), 'test_setup');
  assert.equal(classifySanitizedAuthFailure('browser-context-create-started'), 'browser_setup');
  assert.equal(classifySanitizedAuthFailure('telemetry-routing-install-started'), 'browser_setup');
  assert.equal(classifySanitizedAuthFailure('page-create-started'), 'browser_setup');
  assert.equal(classifySanitizedAuthFailure('test-body-started'), 'assertion');
  assert.equal(classifySanitizedAuthFailure('playwright-test-started'), 'test_setup');
  assert.equal(classifySanitizedAuthFailure('playwright-run-started'), 'test_setup');
  assert.equal(classifySanitizedAuthFailure('cleanup-not-confirmed'), 'cleanup');
  assert.equal(classifySanitizedAuthFailure('lunidex-e2e+0123456789abcdef0123456789abcdef@example.test'), 'unknown');
});

test('retry-save subphases are recognized as synchronization diagnostics', () => {
  const retryPhases = [
    'retry-save-button-wait-started',
    'retry-save-button-enabled',
    'retry-save-click-started',
    'retry-save-click-completed',
    'retry-user-state-put-started',
    'retry-user-state-put-succeeded',
    'retry-user-state-put-conflict',
    'retry-user-state-put-server-error',
    'retry-user-state-put-rejected',
    'retry-user-state-put-network-error',
    'retry-save-dialog-close-started',
    'retry-save-dialog-closed',
    'retry-remote-state-confirmation-started',
    'retry-remote-state-confirmed',
    'retry-binder-visibility-started',
    'retry-binder-visible',
  ];

  for (const phase of retryPhases) {
    assert.equal(parseSanitizedAuthPhaseLine('[authenticated-binder-e2e] phase=' + phase), phase);
    assert.equal(classifySanitizedAuthFailure(phase), 'synchronization');
  }
});

test('retry transport report exposes only fixed response categories', () => {
  const phase = 'retry-user-state-put-server-error';
  const report = buildSanitizedAuthReport(
    ['retry-user-state-put-started', phase],
    phase,
    'synchronization',
    'confirmed',
  );

  assert.deepEqual(report.phases, [
    { phase: 'retry-user-state-put-started', status: 'passed' },
    { phase, status: 'failed' },
  ]);
  assert.equal(report.lastFailedPhase, phase);
  assert.equal(parseSanitizedAuthPhaseLine('[authenticated-binder-e2e] phase=retry-user-state-put-status-503'), null);
  assert.equal(JSON.stringify(report).includes('503'), false);
});

test('classifies global Playwright errors into fixed categories without retaining messages', () => {
  assert.equal(classifyPlaywrightGlobalError('Error in playwright.config.ts'), 'playwright_config');
  assert.equal(classifyPlaywrightGlobalError('Unknown option in test configuration'), 'test_configuration');
  assert.equal(classifyPlaywrightGlobalError('Error: No tests found.'), 'test_discovery');
  assert.equal(classifyPlaywrightGlobalError('Process from config.webServer was not able to start'), 'web_server_startup');
  assert.equal(classifyPlaywrightGlobalError('Error [ERR_MODULE_NOT_FOUND]: Cannot find package'), 'module_resolution');
  assert.equal(classifyPlaywrightGlobalError('private@example.test token=secret-value'), 'test_setup');
  assert.equal(classifyPlaywrightGlobalError(null), 'test_setup');
});

test('setup phase markers are retained as fixed labels and arbitrary text is discarded', () => {
  const report = buildSanitizedAuthReport(
    [
      'test-setup-started',
      'synthetic-credentials-create-started',
      'synthetic-credentials-created',
      'browser-context-create-started',
      'email@example.test',
      'cleanup-confirmed',
    ],
    'browser-context-create-started',
    'browser_setup',
    'not-needed',
  );

  assert.deepEqual(report, {
    phases: [
      { phase: 'test-setup-started', status: 'passed' },
      { phase: 'synthetic-credentials-create-started', status: 'passed' },
      { phase: 'synthetic-credentials-created', status: 'passed' },
      { phase: 'browser-context-create-started', status: 'failed' },
    ],
    outcome: 'failed',
    lastFailedPhase: 'browser-context-create-started',
    errorCategory: 'browser_setup',
    cleanupStatus: 'not-needed',
    lastCleanupPhase: null,
  });
  assert.doesNotMatch(JSON.stringify(report), /email@example\.test/);
});

test('phase output parser accepts only known phase labels and never retains other text', () => {
  assert.equal(
    parseSanitizedAuthPhaseLine('[authenticated-binder-e2e] phase=account-session-check-started'),
    'account-session-check-started',
  );
  assert.equal(parseSanitizedAuthPhaseLine('[authenticated-binder-e2e] phase=account@example.test'), null);
  assert.equal(parseSanitizedAuthPhaseLine('arbitrary output that may contain private values'), null);
});

test('sanitized report retains known phases and exposes only enum status fields', () => {
  const report = buildSanitizedAuthReport(
    [
      'signup-ui-completed',
      'session-api-confirmation-started',
      'user@example.test',
      'https://secret.example/path',
      'test-body-failed',
      'cleanup-not-confirmed',
    ],
    'session-api-confirmation-started',
    'authentication',
    'unconfirmed',
  );

  assert.deepEqual(report, {
    phases: [
      { phase: 'signup-ui-completed', status: 'passed' },
      { phase: 'session-api-confirmation-started', status: 'failed' },
    ],
    outcome: 'failed',
    lastFailedPhase: 'session-api-confirmation-started',
    errorCategory: 'authentication',
    cleanupStatus: 'unconfirmed',
    lastCleanupPhase: 'cleanup-not-confirmed',
  });
  assert.equal(JSON.stringify(report).includes('@example.test'), false);
  assert.deepEqual(Object.keys(report), [
    'phases',
    'outcome',
    'lastFailedPhase',
    'errorCategory',
    'cleanupStatus',
    'lastCleanupPhase',
  ]);
  assert.deepEqual(Object.keys(report.phases[0]), ['phase', 'status']);
});

test('defaults invalid categories and cleanup statuses without retaining caller text', () => {
  const report = buildSanitizedAuthReport(
    ['secret-email-value'],
    null,
    'raw database error text',
    'email@example.test',
  );

  assert.deepEqual(report, {
    phases: [],
    outcome: 'failed',
    lastFailedPhase: null,
    errorCategory: 'cleanup',
    cleanupStatus: 'unconfirmed',
    lastCleanupPhase: null,
  });
});

test('marks a completed test with confirmed cleanup as no error', () => {
  assert.deepEqual(
    buildSanitizedAuthReport(['test-flow-completed', 'cleanup-confirmed'], null, null, 'confirmed'),
    {
      phases: [{ phase: 'test-flow-completed', status: 'passed' }],
      outcome: 'passed',
      lastFailedPhase: null,
      errorCategory: 'none',
      cleanupStatus: 'confirmed',
      lastCleanupPhase: null,
    },
  );
});

test('unconfirmed cleanup exposes only its last allowlisted phase', () => {
  const report = buildSanitizedAuthReport(
    [
      'test-flow-completed',
      'cleanup-started',
      'cleanup-account-removal-started',
      'cleanup-deletion-incomplete',
      'cleanup-secret-user-value',
    ],
    'cleanup-started',
    'cleanup',
    'unconfirmed',
  );

  assert.equal(report.lastCleanupPhase, 'cleanup-deletion-incomplete');
  assert.deepEqual(report.phases, [{ phase: 'test-flow-completed', status: 'passed' }]);

  const annotation = sanitizeSanitizedAuthAnnotation({
    ...report,
    lastCleanupPhase: 'cleanup-secret-user-value',
  });
  assert.equal(annotation.lastCleanupPhase, null);
  assert.doesNotMatch(JSON.stringify({ report, annotation }), /secret-user-value/);
});

test('bounded cleanup-delete-api phases classify as cleanup and surface in lastCleanupPhase without leaks', () => {
  const deleteApiPhases = [
    'cleanup-delete-api-no-request',
    'cleanup-delete-api-204',
    'cleanup-delete-api-202',
    'cleanup-delete-api-503',
    'cleanup-delete-api-4xx',
    'cleanup-delete-api-5xx',
    'cleanup-delete-api-other',
  ];

  for (const phase of deleteApiPhases) {
    assert.equal(parseSanitizedAuthPhaseLine('[authenticated-binder-e2e] phase=' + phase), phase);
    assert.equal(classifySanitizedAuthFailure(phase), 'cleanup');
  }

  for (const phase of ['cleanup-delete-api-202', 'cleanup-delete-api-204', 'cleanup-delete-api-no-request']) {
    const report = buildSanitizedAuthReport(
      [
        'test-flow-completed',
        'cleanup-started',
        'cleanup-deletion-result-wait-started',
        phase,
        'cleanup-delete-api-raw-body-secret@example.test',
      ],
      null,
      null,
      'unconfirmed',
    );

    assert.equal(report.errorCategory, 'cleanup');
    assert.equal(report.cleanupStatus, 'unconfirmed');
    assert.equal(report.lastCleanupPhase, phase);
    assert.deepEqual(report.phases, [{ phase: 'test-flow-completed', status: 'passed' }]);
    assert.equal(parseSanitizedAuthPhaseLine('[authenticated-binder-e2e] phase=cleanup-delete-api-401-secret'), null);
    assert.doesNotMatch(JSON.stringify(report), /raw-body-secret|@example\.test/);
  }
});
