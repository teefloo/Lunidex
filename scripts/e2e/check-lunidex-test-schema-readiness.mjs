import { parseAndValidateTestTargets, READ_ONLY_READINESS_SQL, runPsql, writeSchemaReadyMarker } from './lunidex-test-neon.mjs';

const databaseUrl = process.env.E2E_AUTH_TEST_NEON_DATABASE_URL ?? '';
const authBaseUrl = process.env.E2E_AUTH_TEST_NEON_AUTH_BASE_URL ?? '';
const authJwksUrl = process.env.E2E_AUTH_TEST_NEON_AUTH_JWKS_URL ?? '';

try {
  const connection = parseAndValidateTestTargets(databaseUrl, authBaseUrl, authJwksUrl);
  const result = runPsql(connection, READ_ONLY_READINESS_SQL);
  if (!result.ok || result.output !== 'ready') {
    process.stderr.write('Isolated test schema readiness check failed; database output was suppressed. No migration was run.\n');
    process.exit(1);
  }
  writeSchemaReadyMarker();
  process.stdout.write('Isolated test endpoint identity and application schema metadata are ready.\n');
} catch (error) {
  const message = error instanceof Error ? error.message : 'test schema readiness preflight failed';
  process.stderr.write(message + '. No connection details or database output were printed.\n');
  process.exit(1);
}
