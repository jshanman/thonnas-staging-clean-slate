/**
 * Env Runner
 * 
 * Checks environment variable existence and optional value matching
 */

import { AggregatedRequirement, CheckResult } from '../types';
import { Runner } from './types';

export class EnvRunner implements Runner {
  readonly type = 'env' as const;

  async run(requirement: AggregatedRequirement): Promise<CheckResult> {
    const startTime = Date.now();

    const value = process.env[requirement.name];

    // Check existence
    if (value === undefined) {
      return {
        type: 'env',
        name: requirement.name,
        status: requirement.optional ? 'warning' : 'fail',
        message: `Environment variable ${requirement.name} is not set`,
        requiredBy: requirement.requiredBy,
        fix: requirement.fix,
        durationMs: Date.now() - startTime,
      };
    }

    // If a specific value is expected, check it
    if (requirement.expectedValue !== undefined) {
      if (value !== requirement.expectedValue) {
        return {
          type: 'env',
          name: requirement.name,
          status: requirement.optional ? 'warning' : 'fail',
          current: value,
          required: requirement.expectedValue,
          message: `Expected "${requirement.expectedValue}", got "${value}"`,
          requiredBy: requirement.requiredBy,
          fix: requirement.fix,
          durationMs: Date.now() - startTime,
        };
      }
    }

    // Success
    return {
      type: 'env',
      name: requirement.name,
      status: 'pass',
      current: value,
      required: requirement.expectedValue,
      requiredBy: requirement.requiredBy,
      durationMs: Date.now() - startTime,
    };
  }
}

