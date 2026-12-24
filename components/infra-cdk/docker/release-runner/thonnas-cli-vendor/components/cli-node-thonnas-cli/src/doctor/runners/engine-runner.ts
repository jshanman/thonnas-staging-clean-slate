/**
 * Engine Runner
 * 
 * Executes version checks for tools/engines (node, docker, git, etc.)
 */

import { AggregatedRequirement, CheckResult } from '../types';
import { Runner } from './types';
import { execWithTimeout } from '../utils/concurrent';
import { extractVersion, satisfiesVersion } from '../utils/version';

const DEFAULT_TIMEOUT_MS = 10000; // 10 seconds

export class EngineRunner implements Runner {
  readonly type = 'engine' as const;

  constructor(private readonly timeoutMs: number = DEFAULT_TIMEOUT_MS) {}

  async run(requirement: AggregatedRequirement): Promise<CheckResult> {
    const startTime = Date.now();

    try {
      const { stdout, stderr } = await execWithTimeout(
        requirement.versionCmd || `${requirement.name} --version`,
        this.timeoutMs,
      );

      const output = stdout || stderr;
      const current = extractVersion(output);

      if (!current) {
        return {
          type: 'engine',
          name: requirement.name,
          status: 'fail',
          message: `Could not parse version from output: ${output.slice(0, 100)}`,
          requiredBy: requirement.requiredBy,
          fix: requirement.fix,
          durationMs: Date.now() - startTime,
        };
      }

      // Check if version satisfies requirement
      const required = requirement.version || '>=0.0.0';
      const passes = satisfiesVersion(current, required);

      return {
        type: 'engine',
        name: requirement.name,
        status: passes ? 'pass' : 'fail',
        current,
        required,
        requiredBy: requirement.requiredBy,
        message: passes
          ? undefined
          : `Version ${current} does not satisfy ${required}`,
        fix: passes ? undefined : requirement.fix,
        durationMs: Date.now() - startTime,
      };
    } catch (error) {
      const errorMessage = (error as Error).message;

      // Check for "command not found" type errors
      const isNotFound =
        errorMessage.includes('not found') ||
        errorMessage.includes('not recognized') ||
        errorMessage.includes('ENOENT');

      return {
        type: 'engine',
        name: requirement.name,
        status: 'fail',
        message: isNotFound
          ? `${requirement.name} is not installed`
          : `Failed to check version: ${errorMessage}`,
        requiredBy: requirement.requiredBy,
        fix: requirement.fix,
        durationMs: Date.now() - startTime,
      };
    }
  }
}

