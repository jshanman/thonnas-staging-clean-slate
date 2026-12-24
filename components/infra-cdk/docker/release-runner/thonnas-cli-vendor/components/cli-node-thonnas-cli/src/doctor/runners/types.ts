/**
 * Runner Types and Interface
 */

import { AggregatedRequirement, CheckResult } from '../types';

/**
 * Interface for check runners
 */
export interface Runner {
  /** Check type this runner handles */
  readonly type: 'engine' | 'service' | 'env';

  /**
   * Execute a check and return the result
   */
  run(requirement: AggregatedRequirement): Promise<CheckResult>;
}

