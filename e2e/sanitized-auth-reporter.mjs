import { sanitizeSanitizedAuthAnnotation } from './sanitized-auth-report.mjs';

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
  const errorCategory = outcome === 'passed' ? 'none' : reportFailure ?? (cleanupStatus === 'unconfirmed' ? 'cleanup' : 'unknown');

  return {
    phases: reports.flatMap((report) => report.phases),
    outcome,
    errorCategory,
    cleanupStatus,
  };
}

/** Publishes only fixed status enums and the exact sanitized test attachment. */
export default class SanitizedAuthenticatedE2EReporter {
  constructor() {
    this.reports = [];
    this.testStatuses = [];
  }

  onBegin() {
    process.stdout.write('[authenticated-e2e] run=started\n');
  }

  onTestEnd(_test, result) {
    const status = safeTestStatus(result.status);
    this.testStatuses.push(status);
    process.stdout.write(`[authenticated-e2e] test=${status}\n`);

    const report = readSanitizedReport(result);
    if (report) this.reports.push(report);
  }

  onEnd(result) {
    const runStatus = result.status === 'passed' ? 'passed' : 'failed';
    process.stdout.write(`[authenticated-e2e] run=${runStatus}\n`);
    const annotation = aggregateSanitizedReports(this.reports, this.testStatuses, runStatus);
    process.stdout.write(`::notice title=Sanitized authenticated E2E report::${escapeWorkflowData(JSON.stringify(annotation))}\n`);
  }
}
