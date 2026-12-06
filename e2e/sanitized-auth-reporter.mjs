import {
  buildSanitizedAuthReport,
  classifySanitizedAuthFailure,
  parseSanitizedAuthPhaseLine,
  sanitizeSanitizedAuthAnnotation,
} from './sanitized-auth-report.mjs';

const SANITIZED_REPORT_ATTACHMENT = 'sanitized-authenticated-e2e-report.json';

function safeTestStatus(status) {
  if (status === 'passed') return 'passed';
  if (status === 'skipped') return 'skipped';
  return 'failed';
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

function aggregateSanitizedReports(reports, testStatuses, runStatus) {
  const hasCompleteReports = reports.length > 0 && reports.length === testStatuses.length;
  const allReportsPassed = hasCompleteReports && reports.every((report) => report.outcome === 'passed');
  const outcome = runStatus === 'passed' && allReportsPassed && testStatuses.every((status) => status !== 'failed')
    ? 'passed'
    : 'failed';
  const cleanupStatus = !hasCompleteReports || reports.some((report) => report.cleanupStatus === 'unconfirmed')
    ? 'unconfirmed'
    : reports.some((report) => report.cleanupStatus === 'confirmed') ? 'confirmed' : 'not-needed';
  const reportFailure = reports.find((report) => report.errorCategory !== 'none')?.errorCategory;
  const errorCategory = outcome === 'passed' ? 'none' : reportFailure ?? 'unknown';

  return {
    phases: reports.flatMap((report) => report.phases),
    outcome,
    failurePhase: reports.find((report) => report.failurePhase)?.failurePhase ?? null,
    errorCategory,
    cleanupStatus,
  };
}

const PHASE_LOG_PREFIX = '[authenticated-binder-e2e] phase=';

function safeCleanupStatus(phases) {
  if (phases.includes('cleanup-not-confirmed')
    || phases.includes('cleanup-ui-operation-threw')
    || phases.includes('cleanup-deletion-incomplete')) return 'unconfirmed';
  if (phases.includes('cleanup-confirmed') || phases.includes('cleanup-deletion-confirmed')) return 'confirmed';
  if (phases.includes('cleanup-not-needed')) return 'not-needed';
  return 'not-run';
}

function fallbackReport(phases, testStatus) {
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
  const errorCategory = testStatus === 'passed' && !cleanupFailed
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

function appendOutputChunk(state, chunk) {
  const text = typeof chunk === 'string' ? chunk : Buffer.isBuffer(chunk) ? chunk.toString('utf8') : '';
  const combined = state.pending + text;
  const lines = combined.split(/\r?\n/);
  state.pending = lines.pop() ?? '';
  for (const line of lines) {
    const phase = parseSanitizedAuthPhaseLine(line);
    if (phase) state.phases.push(phase);
  }

  if (state.pending.startsWith(PHASE_LOG_PREFIX) && state.pending.length <= 96) return;
  if (PHASE_LOG_PREFIX.startsWith(state.pending) && state.pending.length <= PHASE_LOG_PREFIX.length) return;
  state.pending = '';
}

/** Publishes only fixed status enums and the exact sanitized test attachment. */
export default class SanitizedAuthenticatedE2EReporter {
  constructor() {
    this.reports = [];
    this.testStatuses = [];
    this.outputByTest = new Map();
  }

  onBegin() {
    process.stdout.write('[authenticated-e2e] run=started\n');
  }

  onStdOut(chunk, test) {
    if (!test || typeof test !== 'object') return;
    const state = this.outputByTest.get(test) ?? { pending: '', phases: [] };
    appendOutputChunk(state, chunk);
    this.outputByTest.set(test, state);
  }

  onTestEnd(test, result) {
    const status = safeTestStatus(result.status);
    this.testStatuses.push(status);
    process.stdout.write(`[authenticated-e2e] test=${status}\n`);

    const report = readSanitizedReport(result);
    if (report) {
      this.reports.push(report);
    } else {
      const state = this.outputByTest.get(test) ?? { pending: '', phases: [] };
      if (state.pending.startsWith(PHASE_LOG_PREFIX)) {
        const phase = parseSanitizedAuthPhaseLine(state.pending);
        if (phase) state.phases.push(phase);
      }
      const fallback = fallbackReport(state.phases, status);
      if (state.phases.length > 0) this.reports.push(fallback);
    }
    this.outputByTest.delete(test);
  }

  onEnd(result) {
    const runStatus = result.status === 'passed' ? 'passed' : 'failed';
    process.stdout.write(`[authenticated-e2e] run=${runStatus}\n`);
    const annotation = aggregateSanitizedReports(this.reports, this.testStatuses, runStatus);
    process.stdout.write(`::notice title=Sanitized authenticated E2E report::${escapeWorkflowData(JSON.stringify(annotation))}\n`);
  }
}
