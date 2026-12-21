/**
 * Service Runner
 * 
 * Executes arbitrary check commands (exit 0 = pass)
 */

import { AggregatedRequirement, CheckResult } from '../types';
import { Runner } from './types';
import { execWithTimeout } from '../utils/concurrent';

const DEFAULT_TIMEOUT_MS = 30000; // 30 seconds for service checks

export class ServiceRunner implements Runner {
  readonly type = 'service' as const;

  constructor(private readonly timeoutMs: number = DEFAULT_TIMEOUT_MS) {}

  async run(requirement: AggregatedRequirement): Promise<CheckResult> {
    const startTime = Date.now();

    if (!requirement.checkCmd) {
      return {
        type: 'service',
        name: requirement.name,
        status: 'fail',
        message: 'No check command defined',
        requiredBy: requirement.requiredBy,
        fix: requirement.fix,
        durationMs: Date.now() - startTime,
      };
    }

    try {
      await execWithTimeout(requirement.checkCmd, this.timeoutMs);

      // Command succeeded (exit code 0)
      return {
        type: 'service',
        name: requirement.name,
        status: 'pass',
        requiredBy: requirement.requiredBy,
        durationMs: Date.now() - startTime,
      };
    } catch (error) {
      const errorMessage = (error as Error).message;
      const isTimeout = errorMessage.includes('timeout');

      // Determine status based on optional flag
      const status = requirement.optional ? 'warning' : 'fail';

      return {
        type: 'service',
        name: requirement.name,
        status,
        message: isTimeout
          ? `Check timed out after ${this.timeoutMs}ms`
          : `Check failed: ${requirement.checkCmd}`,
        requiredBy: requirement.requiredBy,
        fix: status === 'fail' ? requirement.fix : undefined,
        durationMs: Date.now() - startTime,
      };
    }
  }
}

