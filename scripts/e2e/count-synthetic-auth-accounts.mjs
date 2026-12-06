import {
  classifySyntheticAuthAccountCount,
  parseAndValidateTestTargets,
  READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL,
  READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL,
  runPsql,
  syntheticAuthCountIsZero,
} from './lunidex-test-neon.mjs';

const mode = process.argv[2];

function reportUnverified() {
  const suffix = mode === 'before' || mode === 'after' ? mode : 'unverified';
  process.stdout.write(`synthetic_auth_account_count_${suffix}=unverified\n`);
  process.exitCode = 1;
}

try {
  if (mode !== 'before' && mode !== 'after') {
    reportUnverified();
  } else {
    const connection = parseAndValidateTestTargets(
      process.env.E2E_AUTH_TEST_NEON_DATABASE_URL ?? '',
      process.env.E2E_AUTH_TEST_NEON_AUTH_BASE_URL ?? '',
      process.env.E2E_AUTH_TEST_NEON_AUTH_JWKS_URL ?? '',
    );
    const contract = runPsql(connection, READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL);
    if (!contract.ok || contract.output !== 'ready') {
      reportUnverified();
    } else {
      const count = runPsql(connection, READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL);
      const result = classifySyntheticAuthAccountCount(contract, count);
      if (result.status === 'verified') {
        process.stdout.write(`synthetic_auth_account_count_${mode}=${result.count}\n`);
        if (!syntheticAuthCountIsZero(result)) process.exitCode = 1;
      } else {
        reportUnverified();
      }
    }
  }
} catch {
  reportUnverified();
}
