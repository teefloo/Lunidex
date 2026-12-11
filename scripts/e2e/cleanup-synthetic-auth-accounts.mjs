import { appendFileSync } from 'node:fs';
import {
  classifyPsqlErrorCategory,
  classifySyntheticAuthCascadeContract,
  classifySyntheticAuthUserContract,
  isSyntheticAuthContractStatus,
  isSyntheticAuthErrorCategory,
  parseAndValidateTestTargets,
  READ_ONLY_SYNTHETIC_AUTH_CASCADE_CONTRACT_SQL,
  READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL,
  runPsql,
  SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL,
} from './lunidex-test-neon.mjs';
import { sanitizeSanitizedAuthAnnotation } from '../../e2e/sanitized-auth-report.cjs';

const workflowCommandEscape = (value) => value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');

function publishCleanupStatus(cleanupStatus, errorCategory, contractStatus) {
  const safeCleanupStatus = cleanupStatus === 'confirmed' ? 'confirmed' : 'unconfirmed';
  const safeErrorCategory = isSyntheticAuthErrorCategory(errorCategory) ? errorCategory : 'unknown';
  const safeContractStatus = isSyntheticAuthContractStatus(contractStatus) ? contractStatus : 'not-run';
  let outputWritten = false;
  let summaryWritten = false;

  if (process.env.GITHUB_OUTPUT) {
    try {
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `cleanup_status=${safeCleanupStatus}\nerror_category=${safeErrorCategory}\ncontract_status=${safeContractStatus}\n`,
        { mode: 0o600 },
      );
      outputWritten = true;
    } catch {
      // The workflow gate fails if these fields cannot be published.
    }
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `### Synthetic Auth cleanup\n\nstatus: \`${safeCleanupStatus}\`\nerror category: \`${safeErrorCategory}\`\ncontract status: \`${safeContractStatus}\`\n\n`,
        { mode: 0o600 },
      );
      summaryWritten = true;
    } catch {
      // Never publish filesystem or driver errors.
    }
  }

  const report = sanitizeSanitizedAuthAnnotation({
    phases: [{ phase: 'synthetic-auth-cleanup', status: safeCleanupStatus === 'confirmed' ? 'passed' : 'failed' }],
    outcome: safeCleanupStatus === 'confirmed' ? 'passed' : 'failed',
    errorCategory: safeErrorCategory,
    cleanupStatus: safeCleanupStatus,
  });
  process.stdout.write(
    `::notice title=Sanitized synthetic Auth cleanup::${workflowCommandEscape(JSON.stringify(report))}\n`,
  );

  if (safeCleanupStatus !== 'confirmed'
    || (process.env.GITHUB_ACTIONS === 'true' && (!outputWritten || !summaryWritten))) {
    process.exitCode = 1;
  }
}

try {
  const connection = parseAndValidateTestTargets(
    process.env.E2E_AUTH_TEST_NEON_DATABASE_URL ?? '',
    process.env.E2E_AUTH_TEST_NEON_AUTH_BASE_URL ?? '',
    process.env.E2E_AUTH_TEST_NEON_AUTH_JWKS_URL ?? '',
  );

  const userContractResult = runPsql(connection, READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL);
  const userContract = classifySyntheticAuthUserContract(userContractResult);
  if (userContract.contractStatus !== 'ready') {
    publishCleanupStatus('unconfirmed', userContract.errorCategory, userContract.contractStatus);
  } else {
    const cascadeContractResult = runPsql(connection, READ_ONLY_SYNTHETIC_AUTH_CASCADE_CONTRACT_SQL);
    const cascadeContract = classifySyntheticAuthCascadeContract(cascadeContractResult);
    if (cascadeContract.contractStatus !== 'ready') {
      publishCleanupStatus('unconfirmed', cascadeContract.errorCategory, cascadeContract.contractStatus);
    } else {
      const cleanupResult = runPsql(connection, SYNTHETIC_AUTH_ACCOUNT_CLEANUP_SQL);
      if (!cleanupResult.ok) {
        publishCleanupStatus('unconfirmed', cleanupResult.errorCategory, cascadeContract.contractStatus);
      } else if (!/^(?:0|[1-9]\d*)$/.test(cleanupResult.output)) {
        publishCleanupStatus('unconfirmed', 'parsing', cascadeContract.contractStatus);
      } else {
        // The aggregate is validated internally and deliberately never published.
        publishCleanupStatus('confirmed', 'none', cascadeContract.contractStatus);
      }
    }
  }
} catch (error) {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  const category = /test target metadata is invalid|test endpoint identity check failed|test database metadata is invalid/.test(message)
    ? 'parsing'
    : classifyPsqlErrorCategory(message);
  publishCleanupStatus('unconfirmed', category, 'not-run');
}

