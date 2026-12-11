const allowedPhases = new Set([
  'session-api-confirmation-started',
  'session-api-probe-retrying',
  'session-api-confirmed',
  'session-api-confirmation-timed-out',
  'cleanup-session-identity-check-started',
  'cleanup-session-identity-confirmed',
  'cleanup-session-identity-mismatch',
  'cleanup-signin-session-mismatch',
  'session-signin-trigger-wait-started',
  'session-signin-trigger-visible',
  'session-signin-dialog-wait-started',
  'session-signin-dialog-visible',
  'session-signin-form-visible',
  'session-signin-submit-started',
  'session-signin-dialog-close-wait-started',
  'session-signin-dialog-closed',
  'cleanup-dashboard-navigation-started',
  'cleanup-dashboard-navigation-complete',
  'cleanup-account-email-probe-started',
  'cleanup-account-email-visible',
  'cleanup-account-email-missing',
  'cleanup-signout-probe-started',
  'cleanup-signout-visible',
  'cleanup-signout-started',
  'cleanup-signout-complete',
  'cleanup-login-started',
  'cleanup-dashboard-reopen-started',
  'cleanup-dashboard-reopened',
  'cleanup-account-email-recheck-started',
  'cleanup-account-email-restored',
  'cleanup-account-email-still-missing',
  'cleanup-delete-button-wait-started',
  'cleanup-delete-button-visible',
  'cleanup-deletion-request-started',
  'cleanup-deletion-prompt-received',
  'cleanup-deletion-prompt-accept-failed',
  'cleanup-deletion-result-wait-started',
  'cleanup-delete-api-no-request',
  'cleanup-delete-api-204',
  'cleanup-delete-api-202',
  'cleanup-delete-api-503',
  'cleanup-delete-api-4xx',
  'cleanup-delete-api-5xx',
  'cleanup-delete-api-other',
  'cleanup-deletion-confirmed',
  'cleanup-deletion-incomplete',
  'playwright-run-started',
  'playwright-test-started',
  'test-setup-started',
  'synthetic-credentials-create-started',
  'synthetic-credentials-created',
  'browser-context-create-started',
  'browser-context-created',
  'telemetry-routing-install-started',
  'telemetry-routing-installed',
  'page-create-started',
  'page-created',
  'test-body-started',
  'binder-page-navigation-started',
  'guest-custom-view-ready',
  'binder-form-opened',
  'draft-entered',
  'sign-in-requested',
  'auth-dialog-wait-started',
  'auth-form-visible',
  'auth-dialog-opened',
  'signup-attempt-started',
  'signup-ui-completed',
  'account-session-check-started',
  'account-session-ready',
  'draft-resume-check-started',
  'draft-resumed',
  'failure-injection-installed',
  'first-save-started',
  'transient-sync-failure-observed',
  'sync-error-visible',
  'retry-save-started',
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
  'retry-save-confirmed',
  'remote-state-after-save-confirmed',
  'reload-started',
  'reload-persistence-confirmed',
  'sign-out-started',
  'signed-out',
  'sign-in-again-started',
  'session-restored',
  'reconnect-verification-started',
  'reconnect-persistence-confirmed',
  'telemetry-isolation-confirmed',
  'test-flow-completed',
  'test-body-failed',
  'synthetic-auth-preflight',
  'synthetic-auth-cleanup',
  'cleanup-started',
  'cleanup-account-removal-started',
  'cleanup-work-context-close-failed',
  'cleanup-context-close-failed',
  'cleanup-ui-operation-threw',
  'cleanup-confirmed',
  'cleanup-not-needed',
  'cleanup-not-confirmed',
]);

const authenticationPhases = new Set([
  'auth-dialog-wait-started',
  'auth-form-visible',
  'auth-dialog-opened',
  'signup-attempt-started',
  'signup-ui-completed',
  'account-session-check-started',
  'session-api-confirmation-started',
  'session-api-probe-retrying',
  'account-session-ready',
  'session-signin-trigger-wait-started',
  'session-signin-trigger-visible',
  'session-signin-dialog-wait-started',
  'session-signin-dialog-visible',
  'session-signin-form-visible',
  'session-signin-submit-started',
  'session-signin-dialog-close-wait-started',
  'session-signin-dialog-closed',
  'sign-out-started',
  'signed-out',
  'sign-in-again-started',
  'session-restored',
]);

const synchronizationPhases = new Set([
  'failure-injection-installed',
  'first-save-started',
  'transient-sync-failure-observed',
  'sync-error-visible',
  'retry-save-started',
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
  'retry-save-confirmed',
  'remote-state-after-save-confirmed',
  'reload-started',
  'reload-persistence-confirmed',
  'reconnect-verification-started',
  'reconnect-persistence-confirmed',
]);

const testSetupPhases = new Set([
  'playwright-run-started',
  'playwright-test-started',
  'test-setup-started',
  'synthetic-credentials-create-started',
  'synthetic-credentials-created',
]);

const browserSetupPhases = new Set([
  'browser-context-create-started',
  'browser-context-created',
  'telemetry-routing-install-started',
  'telemetry-routing-installed',
  'page-create-started',
  'page-created',
]);

const errorCategories = new Set([
  'none',
  'authentication',
  'synchronization',
  'test_setup',
  'browser_setup',
  'playwright_config',
  'test_configuration',
  'test_discovery',
  'web_server_startup',
  'module_resolution',
  'timeout',
  'tls',
  'connection',
  'sql_error',
  'authentication',
  'permissions',
  'parsing',
  'assertion',
  'cleanup',
  'auth_contract_unverified',
  'auth_relation_missing',
  'auth_relation_kind_mismatch',
  'auth_id_column_missing',
  'auth_id_column_contract_mismatch',
  'auth_email_column_missing',
  'auth_email_column_type_mismatch',
  'auth_primary_key_mismatch',
  'auth_cascade_contract_mismatch',
  'residual_synthetic_accounts',
  'unknown',
]);
const cleanupStatuses = new Set(['not-needed', 'not-run', 'confirmed', 'unconfirmed']);
const phaseStatuses = new Set(['passed', 'failed']);

function classifySanitizedAuthFailure(lastCompletedPhase) {
  if (!lastCompletedPhase || !allowedPhases.has(lastCompletedPhase)) return 'unknown';
  if (lastCompletedPhase === 'session-api-confirmation-timed-out') return 'timeout';
  if (lastCompletedPhase.startsWith('cleanup-') || lastCompletedPhase === 'cleanup-not-confirmed') return 'cleanup';
  if (authenticationPhases.has(lastCompletedPhase)) return 'authentication';
  if (synchronizationPhases.has(lastCompletedPhase)) return 'synchronization';
  if (testSetupPhases.has(lastCompletedPhase)) return 'test_setup';
  if (browserSetupPhases.has(lastCompletedPhase)) return 'browser_setup';
  return 'assertion';
}

function classifyPlaywrightGlobalError(message) {
  if (typeof message !== 'string') return 'test_setup';
  if (/\b(?:err_module_not_found|module_not_found)\b|cannot find (?:the )?(?:module|package)|cannot resolve (?:the )?(?:module|package)|failed to resolve (?:the )?(?:module|package)/i.test(message)) {
    return 'module_resolution';
  }
  if (/\bweb server\b|\bwebserver\b|server (?:was )?(?:not able|unable|failed) to start|timed out waiting (?:for )?(?:the )?(?:web server|server|port)/i.test(message)) {
    return 'web_server_startup';
  }
  if (/no tests? found|no tests? to run|did not find any tests?|could not find any tests?/i.test(message)) {
    return 'test_discovery';
  }
  if (/unknown (?:test )?option|unsupported (?:test )?option|test configuration|invalid (?:playwright )?test config(?:uration)?|testDir.{0,80}(?:must|does not|not valid)|testMatch.{0,80}(?:invalid|not valid)/i.test(message)) {
    return 'test_configuration';
  }
  if (/playwright\.config|failed to load.*config(?:uration)?|error in config(?:uration)? file|config(?:uration)? file.*(?:failed|invalid|error)/i.test(message)) {
    return 'playwright_config';
  }
  return 'test_setup';
}

function parseSanitizedAuthPhaseLine(line) {
  if (typeof line !== 'string') return null;
  const match = /^\[authenticated-binder-e2e\] phase=([a-z0-9-]+)$/.exec(line);
  return match && allowedPhases.has(match[1]) ? match[1] : null;
}

const PHASE_LOG_PREFIX = '[authenticated-binder-e2e] phase=';

function isPossibleSanitizedPhasePrefix(line) {
  if (!line) return false;
  if (PHASE_LOG_PREFIX.startsWith(line)) return true;
  const candidate = line.startsWith(PHASE_LOG_PREFIX)
    ? line.slice(PHASE_LOG_PREFIX.length).replace(/\r$/, '')
    : null;
  return candidate !== null
    && candidate.length <= 64
    && [...allowedPhases].some((phase) => phase.startsWith(candidate));
}

/** Reads only fixed phase markers from Playwright's completed TestResult.stdout. */
function extractSanitizedAuthPhases(stdout) {
  if (!Array.isArray(stdout)) return [];

  const phases = [];
  let pending = '';
  for (const chunk of stdout) {
    const text = typeof chunk === 'string'
      ? chunk
      : Buffer.isBuffer(chunk) ? chunk.toString('utf8') : '';
    const lines = (pending + text).split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      const phase = parseSanitizedAuthPhaseLine(line.replace(/\r$/, ''));
      if (phase) phases.push(phase);
    }
    if (!isPossibleSanitizedPhasePrefix(pending)) pending = '';
  }

  const finalPhase = parseSanitizedAuthPhaseLine(pending.replace(/\r$/, ''));
  if (finalPhase) phases.push(finalPhase);
  return phases;
}

function buildSanitizedAuthReport(phases, failedPhase, failureCategory, cleanupStatus) {
  const safePhaseNames = Array.isArray(phases)
    ? phases.filter((phase) => typeof phase === 'string'
      && allowedPhases.has(phase)
      && !phase.startsWith('cleanup-')
      && phase !== 'test-body-failed')
    : [];
  const safeCleanupStatus = cleanupStatuses.has(cleanupStatus) ? cleanupStatus : 'unconfirmed';
  const safeLastCleanupPhase = safeCleanupStatus === 'unconfirmed' && Array.isArray(phases)
    ? phases.filter((phase) => typeof phase === 'string'
      && allowedPhases.has(phase)
      && phase.startsWith('cleanup-')).at(-1) ?? null
    : null;
  const safeFailedPhase = typeof failedPhase === 'string'
    && allowedPhases.has(failedPhase)
    && failedPhase !== 'test-body-failed'
    ? failedPhase
    : null;
  const failedPhaseIndex = safeFailedPhase ? safePhaseNames.lastIndexOf(safeFailedPhase) : -1;
  const safePhases = safePhaseNames.map((phase, index) => ({
    phase,
    status: index === failedPhaseIndex ? 'failed' : 'passed',
  }));
  const safeFailureCategory = errorCategories.has(failureCategory)
    ? failureCategory
    : (safeCleanupStatus === 'unconfirmed'
      ? 'cleanup'
      : (safePhaseNames.includes('test-flow-completed') ? 'none' : 'unknown'));
  const outcome = safePhaseNames.includes('test-flow-completed')
    && safeCleanupStatus !== 'unconfirmed'
    && (safeFailureCategory === 'none')
    ? 'passed'
    : 'failed';

  return {
    phases: safePhases,
    outcome,
    lastFailedPhase: safeFailedPhase,
    errorCategory: safeFailureCategory,
    cleanupStatus: safeCleanupStatus,
    lastCleanupPhase: safeLastCleanupPhase,
  };
}

function sanitizeSanitizedAuthAnnotation(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {
      phases: [],
      outcome: 'failed',
      errorCategory: 'unknown',
      cleanupStatus: 'unconfirmed',
      lastCleanupPhase: null,
    };
  }

  const candidate = value;
  const phases = Array.isArray(candidate.phases)
    ? candidate.phases.flatMap((event) => {
      if (!event || typeof event !== 'object' || Array.isArray(event)) return [];
      if (typeof event.phase !== 'string'
        || !allowedPhases.has(event.phase)
        || event.phase.startsWith('cleanup-')
        || event.phase === 'test-body-failed'
        || !phaseStatuses.has(event.status)) return [];
      return [{ phase: event.phase, status: event.status }];
    })
    : [];
  const errorCategory = errorCategories.has(candidate.errorCategory)
    ? candidate.errorCategory
    : 'unknown';
  const cleanupStatus = cleanupStatuses.has(candidate.cleanupStatus)
    ? candidate.cleanupStatus
    : 'unconfirmed';
  const lastCleanupPhase = cleanupStatus === 'unconfirmed'
    && typeof candidate.lastCleanupPhase === 'string'
    && allowedPhases.has(candidate.lastCleanupPhase)
    && candidate.lastCleanupPhase.startsWith('cleanup-')
    ? candidate.lastCleanupPhase
    : null;
  const reportedFailurePhase = typeof candidate.lastFailedPhase === 'string'
    && allowedPhases.has(candidate.lastFailedPhase)
    && candidate.lastFailedPhase !== 'test-body-failed'
    ? candidate.lastFailedPhase
    : null;
  const failurePhase = reportedFailurePhase
    ?? phases.find((event) => event.status === 'failed')?.phase
    ?? null;
  const outcome = candidate.outcome === 'passed'
    && errorCategory === 'none'
    && cleanupStatus !== 'unconfirmed'
    ? 'passed'
    : 'failed';

  return { phases, outcome, failurePhase, errorCategory, cleanupStatus, lastCleanupPhase };
}

exports.classifySanitizedAuthFailure = classifySanitizedAuthFailure;
exports.classifyPlaywrightGlobalError = classifyPlaywrightGlobalError;
exports.parseSanitizedAuthPhaseLine = parseSanitizedAuthPhaseLine;
exports.extractSanitizedAuthPhases = extractSanitizedAuthPhases;
exports.buildSanitizedAuthReport = buildSanitizedAuthReport;
exports.sanitizeSanitizedAuthAnnotation = sanitizeSanitizedAuthAnnotation;
