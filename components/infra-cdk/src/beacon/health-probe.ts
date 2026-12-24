// @intent FEAT-010 (AC-2.6, review B3/M-1): three outcomes per stack. Only "every probed stack is gone" reports healthy:false;
// anything indeterminate (updates in progress, failed rollbacks, unknown states) makes the handler stay silent.

export interface StackDescription {
  StackStatus?: string;
}

export type DescribeStack = (stackName: string) => Promise<StackDescription | undefined>;

export class ProbeError extends Error {
  constructor(public readonly kind: string) {
    super(`probe failed: ${kind}`);
    this.name = 'ProbeError';
  }
}

export type StackVerdict = 'healthy' | 'gone' | 'indeterminate';

const GONE_STATUSES = new Set(['DELETE_COMPLETE', 'ROLLBACK_COMPLETE', 'CREATE_FAILED']);

export const classifyStatus = (status: string | undefined): StackVerdict => {
  if (!status) return 'indeterminate';
  if (GONE_STATUSES.has(status)) return 'gone';
  if (status.endsWith('_IN_PROGRESS') || status.endsWith('_FAILED')) return 'indeterminate';
  if (status.endsWith('_COMPLETE')) return 'healthy'; // CREATE_COMPLETE, UPDATE_COMPLETE, UPDATE_ROLLBACK_COMPLETE, IMPORT_*_COMPLETE
  return 'indeterminate';
};

export const isHealthyStatus = (status: string | undefined): boolean => classifyStatus(status) === 'healthy';

/** True for the CloudFormation "Stack with id X does not exist" ValidationError. */
export const isStackMissingError = (error: unknown): boolean => {
  const e = error as { name?: string; message?: string } | undefined;
  return e?.name === 'ValidationError' && /does not exist/i.test(e.message ?? '');
};

/** Resolves true (some stack healthy) or false (every stack gone); throws ProbeError when indeterminate or the probe failed. */
export async function probeStacks(stackNames: string[], describe: DescribeStack): Promise<boolean> {
  if (stackNames.length === 0) throw new ProbeError('no_stacks_configured');
  let healthy = false;
  let indeterminate = false;
  for (const name of stackNames) {
    try {
      const stack = await describe(name);
      if (!stack) continue;
      const verdict = classifyStatus(stack.StackStatus);
      if (verdict === 'healthy') healthy = true;
      else if (verdict === 'indeterminate') indeterminate = true;
    } catch (error) {
      if (isStackMissingError(error)) continue;
      const kind = (error as { name?: string } | undefined)?.name;
      throw new ProbeError(typeof kind === 'string' && kind ? kind : 'unknown');
    }
  }
  if (healthy) return true;
  if (indeterminate) throw new ProbeError('indeterminate_stack_state');
  return false;
}

