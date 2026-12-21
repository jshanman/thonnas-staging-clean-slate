/**
 * Check Executor
 * 
 * Executes checks using the appropriate runners with concurrency control.
 */

import { AggregatedRequirement, CheckResult } from '../types';
import { Runner } from './types';
import { EngineRunner } from './engine-runner';
import { ServiceRunner } from './service-runner';
import { EnvRunner } from './env-runner';
import { runConcurrent } from '../utils/concurrent';

export class CheckExecutor {
  private readonly runners: Map<string, Runner>;

  constructor() {
    this.runners = new Map<string, Runner>();
    this.runners.set('engine', new EngineRunner());
    this.runners.set('service', new ServiceRunner());
    this.runners.set('env', new EnvRunner());
  }

  /**
   * Execute all checks with concurrency limit
   */
  async executeAll(
    requirements: AggregatedRequirement[],
    concurrency: number,
  ): Promise<CheckResult[]> {
    return runConcurrent(
      requirements,
      req => this.execute(req),
      concurrency,
    );
  }

  /**
   * Execute a single check
   */
  async execute(requirement: AggregatedRequirement): Promise<CheckResult> {
    const runner = this.runners.get(requirement.type);

    if (!runner) {
      return {
        type: requirement.type,
        name: requirement.name,
        status: 'skip',
        message: `No runner for check type: ${requirement.type}`,
        requiredBy: requirement.requiredBy,
        durationMs: 0,
      };
    }

    return runner.run(requirement);
  }
}

