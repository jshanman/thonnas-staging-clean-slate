// @intent Result model for `thonnas config doctor`; nothing here may ever hold a secret value

export type VerifyStatus = 'pass' | 'fail' | 'unverified' | 'missing' | 'skipped' | 'untrusted';

export type DoctorEntryKind = 'config' | 'secret';

export interface DoctorResult {
  name: string;
  /** Component, or component/module. */
  scope: string;
  kind: DoctorEntryKind;
  required: boolean;
  status: VerifyStatus;
  message?: string;
  /** Guide path relative to the project root (forward slashes). */
  guide?: string;
  /** Verify script path relative to the project root (forward slashes). */
  verifyScript?: string;
  durationMs?: number;
}

export interface DoctorReport {
  schemaVersion: 1;
  env: string;
  /** True when doctor ran without any prompting (flag, CI or no TTY). */
  nonInteractive: boolean;
  results: DoctorResult[];
  summary: Record<VerifyStatus, number>;
}

export interface DoctorOptions {
  projectRoot: string;
  env: string;
  component?: string;
  module?: string;
  /** Overrides every script's declared timeout. */
  timeoutSeconds?: number;
  strict?: boolean;
  yes?: boolean;
  nonInteractive?: boolean;
  prompt?: (message: string) => Promise<string>;
  /** Test hook: milliseconds timeout override passed to the runner. */
  timeoutMs?: number;
}

// @intent Exit codes from the design: 0 ok, 1 failed or missing; usage (2) and no provider (3) are raised by the command
export class DoctorError extends Error {
  constructor(
    message: string,
    readonly exitCode: 2 | 3,
  ) {
    super(message);
    this.name = 'DoctorError';
  }
}

export function emptySummary(): Record<VerifyStatus, number> {
  return { pass: 0, fail: 0, unverified: 0, missing: 0, skipped: 0, untrusted: 0 };
}

// @intent A present value that fails verification always fails the run; a missing value fails only when required; --strict also fails unverified/untrusted
export function exitCodeForReport(report: DoctorReport, strict: boolean): number {
  for (const r of report.results) {
    if (r.status === 'fail') return 1;
    if (r.status === 'missing' && r.required) return 1;
    if (strict && (r.status === 'unverified' || r.status === 'untrusted')) return 1;
  }
  return 0;
}

