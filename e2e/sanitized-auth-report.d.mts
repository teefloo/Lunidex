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
  | 'residual_synthetic_accounts'
  | 'unknown';

export type SanitizedCleanupStatus = 'not-needed' | 'not-run' | 'confirmed' | 'unconfirmed';

export interface SanitizedAuthReport {
  phases: Array<{ phase: string; status: 'passed' | 'failed' }>;
  outcome: 'passed' | 'failed';
  lastFailedPhase: string | null;
  errorCategory: SanitizedErrorCategory;
  cleanupStatus: SanitizedCleanupStatus;
}

export interface SanitizedAuthAnnotation {
  phases: Array<{ phase: string; status: 'passed' | 'failed' }>;
  outcome: 'passed' | 'failed';
  failurePhase: string | null;
  errorCategory: SanitizedErrorCategory;
  cleanupStatus: SanitizedCleanupStatus;
  discoveredTestCount?: number | null;
}

export function classifySanitizedAuthFailure(lastCompletedPhase: string | null): SanitizedErrorCategory;

export function classifyPlaywrightGlobalError(message: unknown): SanitizedErrorCategory;

export function parseSanitizedAuthPhaseLine(line: string): string | null;

export function extractSanitizedAuthPhases(stdout: unknown): string[];

export function buildSanitizedAuthReport(
  phases: unknown,
  failedPhase: string | null,
  failureCategory: SanitizedErrorCategory | null,
  cleanupStatus: SanitizedCleanupStatus,
): SanitizedAuthReport;

export function sanitizeSanitizedAuthAnnotation(value: unknown): SanitizedAuthAnnotation;
