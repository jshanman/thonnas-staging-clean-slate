/**
 * JSON Output Formatter for Doctor Command
 * 
 * Outputs structured JSON for CI/CD integration and machine parsing.
 */

import { DoctorResult } from '../types';
import { DoctorFormatter } from './index';

export class JsonFormatter implements DoctorFormatter {
  /**
   * Output the doctor result as formatted JSON
   */
  format(result: DoctorResult): void {
    // Ensure all fields are included with consistent structure
    const output: DoctorResult = {
      timestamp: result.timestamp,
      version: result.version,
      summary: {
        passed: result.summary.passed,
        failed: result.summary.failed,
        warnings: result.summary.warnings,
        skipped: result.summary.skipped,
        status: result.summary.status,
      },
      excluded: result.excluded,
      checks: result.checks.map(check => ({
        type: check.type,
        name: check.name,
        status: check.status,
        current: check.current,
        required: check.required,
        requiredBy: check.requiredBy,
        message: check.message,
        fix: check.fix,
        durationMs: check.durationMs,
      })),
      ...(result.global ? { global: result.global } : {}),
    };

    console.log(JSON.stringify(output, null, 2));
  }
}

