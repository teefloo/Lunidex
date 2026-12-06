export type SanitizedErrorCategory =
  | 'none'
  | 'authentication'
  | 'synchronization'
  | 'timeout'
  | 'assertion'
  | 'cleanup'
  | 'unknown';

export type SanitizedCleanupStatus = 'not-needed' | 'confirmed' | 'unconfirmed';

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
  errorCategory: SanitizedErrorCategory;
  cleanupStatus: SanitizedCleanupStatus;
}

export function classifySanitizedAuthFailure(lastCompletedPhase: string | null): SanitizedErrorCategory;

export function buildSanitizedAuthReport(
  phases: unknown,
  failedPhase: string | null,
  failureCategory: SanitizedErrorCategory | null,
  cleanupStatus: SanitizedCleanupStatus,
): SanitizedAuthReport;

export function sanitizeSanitizedAuthAnnotation(value: unknown): SanitizedAuthAnnotation;
