function safeTestStatus(status) {
  if (status === 'passed') return 'passed';
  if (status === 'skipped') return 'skipped';
  return 'failed';
}

/** Reports authenticated E2E statuses without inspecting titles, errors, or attachments. */
export default class SanitizedAuthenticatedE2EReporter {
  onBegin() {
    process.stdout.write('[authenticated-e2e] run=started\n');
  }

  onTestEnd(_test, result) {
    process.stdout.write(`[authenticated-e2e] test=${safeTestStatus(result.status)}\n`);
  }

  onEnd(result) {
    const status = result.status === 'passed' ? 'passed' : 'failed';
    process.stdout.write(`[authenticated-e2e] run=${status}\n`);
  }
}
