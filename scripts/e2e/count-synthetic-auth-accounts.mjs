import { appendFileSync } from 'node:fs';
import {
  classifySyntheticAuthAccountCount,
  classifyPsqlErrorCategory,
  classifySyntheticAuthUserContract,
  isSyntheticAuthErrorCategory,
  isSyntheticAuthContractStatus,
  parseAndValidateTestTargets,
  READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL,
  READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL,
  runPsql,
  syntheticAuthCountIsZero,
  syntheticAuthAccountCountStatus,
} from './lunidex-test-neon.mjs';
import { sanitizeSanitizedAuthAnnotation } from '../../e2e/sanitized-auth-report.cjs';

const mode = process.argv[2];
const validStatuses = new Set(['verified_zero', 'residual_synthetic_accounts', 'verification_unavailable']);
const workflowCommandEscape = (value) => value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');

function publishStatus(status, count = 'unverified', errorCategory = 'unknown', contractStatus = 'not-run') {
  const safeStatus = validStatuses.has(status) ? status : 'verification_unavailable';
  const safeCount = /^(?:0|[1-9]\d*)$/.test(count) ? count : 'unverified';
  const safeErrorCategory = isSyntheticAuthErrorCategory(errorCategory) ? errorCategory : 'unknown';
  const safeContractStatus = isSyntheticAuthContractStatus(contractStatus) ? contractStatus : 'not-run';
  const safeMode = mode === 'before' || mode === 'after' ? mode : 'unavailable';
  let outputWritten = false;

  if (process.env.GITHUB_OUTPUT) {
    try {
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `status=${safeStatus}\ncount=${safeCount}\nerror_category=${safeErrorCategory}\ncontract_status=${safeContractStatus}\n`,
        { mode: 0o600 },
      );
      outputWritten = true;
    } catch {
      // The workflow gate also fails if this output is missing.
    }
  }

  let summaryWritten = false;
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `### Synthetic Auth account check (${safeMode})\n\nstatus: \`${safeStatus}\`\nerror category: \`${safeErrorCategory}\`\ncontract status: \`${safeContractStatus}\`\n\n`,
        { mode: 0o600 },
      );
      summaryWritten = true;
    } catch {
      // Do not expose filesystem details or runner errors.
    }
  }

  process.stdout.write(`synthetic_auth_account_count_status=${safeStatus}\n`);
  if (safeStatus !== 'verified_zero') {
    const annotationErrorCategory = safeStatus === 'residual_synthetic_accounts'
      ? 'residual_synthetic_accounts'
      : safeErrorCategory;
    const isBeforeCheck = mode === 'before';
    const annotation = sanitizeSanitizedAuthAnnotation({
      phases: [{ phase: isBeforeCheck ? 'synthetic-auth-preflight' : 'synthetic-auth-cleanup', status: 'failed' }],
      outcome: 'failed',
      errorCategory: annotationErrorCategory,
      cleanupStatus: isBeforeCheck ? 'not-run' : 'unconfirmed',
    });
    const annotationTitle = isBeforeCheck ? 'Sanitized synthetic account preflight' : 'Sanitized synthetic account cleanup';
    process.stdout.write(`::notice title=${annotationTitle}::${workflowCommandEscape(JSON.stringify(annotation))}\n`);
  }
  if (safeStatus !== 'verified_zero'
    || (process.env.GITHUB_ACTIONS === 'true' && (!outputWritten || !summaryWritten))) {
    process.exitCode = 1;
  }
}

try {
  if (mode !== 'before' && mode !== 'after') {
    publishStatus('verification_unavailable', 'unverified', 'parsing', 'not-run');
  } else {
    const connection = parseAndValidateTestTargets(
      process.env.E2E_AUTH_TEST_NEON_DATABASE_URL ?? '',
      process.env.E2E_AUTH_TEST_NEON_AUTH_BASE_URL ?? '',
      process.env.E2E_AUTH_TEST_NEON_AUTH_JWKS_URL ?? '',
    );
    const contract = runPsql(connection, READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL);
    const contractResult = classifySyntheticAuthUserContract(contract);
    if (contractResult.contractStatus !== 'ready') {
      publishStatus(
        'verification_unavailable',
        'unverified',
        contractResult.errorCategory,
        contractResult.contractStatus,
      );
    } else {
      const count = runPsql(connection, READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL);
      const result = classifySyntheticAuthAccountCount(contract, count);
      const status = syntheticAuthAccountCountStatus(result);
      const errorCategory = status === 'residual_synthetic_accounts'
        ? 'residual_synthetic_accounts'
        : result.status === 'verified'
          ? 'none'
          : count.ok ? 'parsing' : count.errorCategory ?? 'unknown';
      publishStatus(status, result.status === 'verified' ? result.count : 'unverified', errorCategory, contractResult.contractStatus);
      if (!syntheticAuthCountIsZero(result)) process.exitCode = 1;
    }
  }
} catch (error) {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  const category = /test target metadata is invalid|test endpoint identity check failed|test database metadata is invalid/.test(message)
    ? 'parsing'
    : classifyPsqlErrorCategory(message);
  publishStatus('verification_unavailable', 'unverified', category, 'not-run');
}
