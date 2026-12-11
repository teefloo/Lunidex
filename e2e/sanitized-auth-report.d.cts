export type SanitizedCleanupStatus = 'not-needed' | 'not-run' | 'confirmed' | 'unconfirmed';
export type SanitizedAuthTestStatus = 'passed' | 'failed' | 'skipped' | 'timed_out';

export type SanitizedErrorCategory =
  | 'none'
  | 'authentication'
  | 'synchronization'
  | 'test_setup'
  | 'browser_setup'
  | 'playwright_config'
  | 'test_configuration'
  | 'test_discovery'
  | 'web_server_startup'
  | 'module_resolution'
  | 'timeout'
  | 'tls'
  | 'connection'
  | 'sql_error'
  | 'permissions'
  | 'parsing'
  | 'assertion'
  | 'cleanup'
  | 'auth_contract_unverified'
  | 'auth_relation_missing'
  | 'auth_relation_kind_mismatch'
  | 'auth_id_column_missing'
  | 'auth_id_column_contract_mismatch'
  | 'auth_email_column_missing'
  | 'auth_email_column_type_mismatch'
  | 'auth_primary_key_mismatch'
  | 'auth_cascade_contract_mismatch'
  | 'residual_synthetic_accounts'
  | 'unknown';

export interface SanitizedAuthReport {
  phases: Array<{ phase: string; status: 'passed' | 'failed' }>;
  outcome: 'passed' | 'failed';
  lastFailedPhase?: string | null;
  errorCategory: SanitizedErrorCategory;
  cleanupStatus: SanitizedCleanupStatus;
  lastCleanupPhase?: string | null;
}

export interface SanitizedAuthAnnotation {
  phases: Array<{ phase: string; status: 'passed' | 'failed' }>;
  outcome: 'passed' | 'failed';
  testStatus?: SanitizedAuthTestStatus;
  failurePhase?: string | null;
  errorCategory: SanitizedErrorCategory;
  cleanupStatus: SanitizedCleanupStatus;
  lastCleanupPhase?: string | null;
}

export interface SanitizedAuthenticatedE2EReport extends SanitizedAuthAnnotation {
  testStatus: SanitizedAuthTestStatus;
  discoveredTestCount: number | null;
}

export function classifySanitizedAuthFailure(lastCompletedPhase: string | null | undefined): SanitizedErrorCategory;
export function classifyPlaywrightGlobalError(message: string | null | undefined): SanitizedErrorCategory;
export function parseSanitizedAuthPhaseLine(line: string): string | null;
export function extractSanitizedAuthPhases(stdout: readonly unknown[]): string[];
export function buildSanitizedAuthReport(
  phases: readonly string[],
  failedPhase: string | null,
  failureCategory: SanitizedErrorCategory | null,
  cleanupStatus: SanitizedCleanupStatus,
): SanitizedAuthReport;
export function sanitizeSanitizedAuthAnnotation(value: unknown): SanitizedAuthAnnotation;
