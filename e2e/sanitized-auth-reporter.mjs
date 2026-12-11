import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  buildSanitizedAuthReport,
  classifySanitizedAuthFailure,
  classifyPlaywrightGlobalError,
  extractSanitizedAuthPhases,
  sanitizeSanitizedAuthAnnotation,
} from './sanitized-auth-report.cjs';

const SANITIZED_REPORT_ATTACHMENT = 'sanitized-authenticated-e2e-report.json';
const DEFAULT_SANITIZED_REPORT_PATH = 'test-results/authenticated-e2e/sanitized-authenticated-e2e-report.json';

function safeTestStatus(status) {
  if (status === 'passed') return 'passed';
  if (status === 'skipped') return 'skipped';
  if (status === 'timedOut' || status === 'timedout') return 'timed_out';
  return 'failed';
}

function countDiscoveredTests(suite) {
  try {
    if (!suite || typeof suite !== 'object' || typeof suite.allTests !== 'function') return null;
    const tests = suite.allTests();
    return Array.isArray(tests) ? tests.length : null;
  } catch {
    return null;
  }
}

function readSanitizedReport(result) {
  const attachments = Array.isArray(result.attachments) ? result.attachments : [];
  const attachment = attachments.find((item) => item
    && item.name === SANITIZED_REPORT_ATTACHMENT
    && item.contentType === 'application/json'
    && Buffer.isBuffer(item.body));
  if (!attachment) return null;

  try {
    return sanitizeSanitizedAuthAnnotation(JSON.parse(attachment.body.toString('utf8')));
  } catch {
    return null;
  }
}

function escapeWorkflowData(value) {
  return value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

function aggregateSanitizedReports(reports, testStatuses, runStatus, discoveredTestCount) {
  const hasCompleteReports = reports.length > 0 && reports.length === testStatuses.length;
  const allReportsPassed = hasCompleteReports && reports.every((report) => report.outcome === 'passed');
  const outcome = runStatus === 'passed' && allReportsPassed && testStatuses.every((status) => status !== 'failed')
    ? 'passed'
    : 'failed';
  const cleanupStatus = !hasCompleteReports || reports.some((report) => report.cleanupStatus === 'unconfirmed')
    ? 'unconfirmed'
    : reports.some((report) => report.cleanupStatus === 'confirmed') ? 'confirmed' : 'not-needed';
  const reportFailure = reports.find((report) => report.errorCategory !== 'none')?.errorCategory;
  const timedOut = testStatuses.includes('timed_out');
  const errorCategory = outcome === 'passed' ? 'none' : timedOut ? 'timeout' : reportFailure ?? 'unknown';
  const testStatus = timedOut
    ? 'timed_out'
    : outcome === 'passed' ? 'passed'
      : testStatuses.length > 0 && testStatuses.every((status) => status === 'skipped') ? 'skipped' : 'failed';
  const failurePhase = timedOut
    ? reports.flatMap((report) => report.phases).at(-1)?.phase ?? 'playwright-test-started'
    : reports.find((report) => report.failurePhase)?.failurePhase ?? null;

  return {
    phases: reports.flatMap((report) => report.phases),
    outcome,
    testStatus,
    failurePhase,
    errorCategory,
    cleanupStatus,
    lastCleanupPhase: reports.find((report) => report.cleanupStatus === 'unconfirmed' && report.lastCleanupPhase)?.lastCleanupPhase ?? null,
    discoveredTestCount,
  };
}

function safeCleanupStatus(phases) {
  if (phases.includes('cleanup-not-confirmed')
    || phases.includes('cleanup-ui-operation-threw')
    || phases.includes('cleanup-deletion-incomplete')) return 'unconfirmed';
  if (phases.includes('cleanup-confirmed') || phases.includes('cleanup-deletion-confirmed')) return 'confirmed';
  if (phases.includes('cleanup-not-needed')) return 'not-needed';
  return 'not-run';
}

function fallbackReport(stdout, testStatus) {
  const phases = extractSanitizedAuthPhases(stdout);
  if (phases.length === 0) return null;
  const bodyFailureIndex = phases.lastIndexOf('test-body-failed');
  const cleanupFailed = phases.includes('cleanup-not-confirmed')
    || phases.includes('cleanup-ui-operation-threw')
    || phases.includes('cleanup-deletion-incomplete');
  const cleanupStatus = safeCleanupStatus(phases);
  const operationPhases = phases.filter((phase) => !phase.startsWith('cleanup-')
    && phase !== 'test-body-failed');
  const failedPhase = bodyFailureIndex >= 0
    ? phases[bodyFailureIndex - 1] ?? null
    : cleanupFailed ? phases.findLast((phase) => phase.startsWith('cleanup-')) ?? null
      : testStatus === 'failed' ? operationPhases.at(-1) ?? null : null;
  const errorCategory = testStatus === 'timed_out'
    ? 'timeout'
    : testStatus === 'passed' && !cleanupFailed
    ? 'none'
    : cleanupFailed && bodyFailureIndex < 0
      ? 'cleanup'
      : classifySanitizedAuthFailure(failedPhase);

  return sanitizeSanitizedAuthAnnotation(buildSanitizedAuthReport(
    phases,
    failedPhase,
    errorCategory,
    cleanupStatus,
  ));
}

/** Publishes only fixed status enums and the exact sanitized test attachment. */
export default class SanitizedAuthenticatedE2EReporter {
  constructor(options = {}) {
    const configuredReportPath = options?.reportPath;
    this.reportPath = resolve(typeof configuredReportPath === 'string'
      ? configuredReportPath
      : DEFAULT_SANITIZED_REPORT_PATH);
    this.reports = [];
    this.testStatuses = [];
    this.startedTestCount = 0;
    this.globalErrorCategory = null;
    this.discoveredTestCount = null;
  }

  onBegin(_config, suite) {
    this.discoveredTestCount = countDiscoveredTests(suite);
    process.stdout.write('[authenticated-e2e] run=started\n');
    process.stdout.write(`[authenticated-e2e] tests-discovered=${this.discoveredTestCount}\n`);
  }

  onTestBegin() {
    this.startedTestCount += 1;
    process.stdout.write('[authenticated-e2e] test=started\n');
  }

  onTestEnd(_test, result) {
    const status = safeTestStatus(result.status);
    this.testStatuses.push(status);
    process.stdout.write(`[authenticated-e2e] test=${status}\n`);

    const report = readSanitizedReport(result);
    if (report?.phases.length) {
      this.reports.push(report);
      return;
    }

    const fallback = fallbackReport(result.stdout, status);
    if (fallback?.phases.length) {
      this.reports.push(fallback);
      return;
    }

    if ((status === 'failed' || status === 'timed_out') && this.startedTestCount > 0) {
      this.reports.push(sanitizeSanitizedAuthAnnotation(buildSanitizedAuthReport(
        ['playwright-test-started'],
        'playwright-test-started',
        status === 'timed_out' ? 'timeout' : 'test_setup',
        'unconfirmed',
      )));
      return;
    }

    if (report) this.reports.push(report);
  }

  onError(error) {
    let message = '';
    try {
      if (error && typeof error === 'object' && typeof error.message === 'string') {
        message = error.message;
      }
    } catch {
      // Ignore inaccessible error data; only a fixed fallback category may be published.
    }

    const category = classifyPlaywrightGlobalError(message);
    if (this.globalErrorCategory === null || category !== 'test_setup') {
      this.globalErrorCategory = category;
    }
  }

  onEnd(result) {
    const runStatus = result.status === 'passed' ? 'passed' : 'failed';
    process.stdout.write(`[authenticated-e2e] run=${runStatus}\n`);
    const reports = runStatus === 'failed' && this.reports.length === 0
      ? [sanitizeSanitizedAuthAnnotation(buildSanitizedAuthReport(
        [this.testStatuses.length > 0 ? 'playwright-test-started' : 'playwright-run-started'],
        this.testStatuses.length > 0 ? 'playwright-test-started' : 'playwright-run-started',
        this.globalErrorCategory ?? 'test_setup',
        'unconfirmed',
      ))]
      : this.reports;
    const annotation = aggregateSanitizedReports(
      reports,
      this.testStatuses,
      runStatus,
      this.discoveredTestCount,
    );
    try {
      mkdirSync(dirname(this.reportPath), { recursive: true, mode: 0o700 });
      writeFileSync(this.reportPath, `${JSON.stringify(annotation)}\n`, { mode: 0o600 });
    } catch {
      throw new Error('Sanitized authenticated E2E report publication failed');
    }
    process.stdout.write(`::notice title=Sanitized authenticated E2E report::${escapeWorkflowData(JSON.stringify(annotation))}\n`);
  }
}
