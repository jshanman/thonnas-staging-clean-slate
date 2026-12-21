/**
 * Quiet replay of the deployment outbox (FEAT-010 phase 2, AC-4.3): called after `thonnas install`, `thonnas infra apply` and by
 * `thonnas deployment report`. It does nothing (no call, no output) when the outbox is empty or nobody is logged in, never throws, and
 * stays inside a small time budget.
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import { AuthTokenResolver } from '../auth-token-resolver';
import { Logger } from '../logger';
import { Deadline } from './deadline';
import { DeploymentOutbox, ReplayResult } from './deployment-outbox';

/** Time the replay after an unrelated command may add (milliseconds). */
export const REPLAY_BUDGET_MS = 3000;

export async function replayDeploymentOutbox(
  root: string,
  opts: { silent?: boolean; deadline?: Deadline; fetchImpl?: typeof fetch; resolveToken?: () => Promise<string | null> } = {},
): Promise<ReplayResult | null> {
  try {
    const outbox = new DeploymentOutbox(root);
    if (outbox.size() === 0) return null;
    const token = await (opts.resolveToken ?? (() => AuthTokenResolver.resolveToken()))();
    if (!token) return null;
    const result = await outbox.replay({ token, deadline: opts.deadline ?? new Deadline(REPLAY_BUDGET_MS), fetchImpl: opts.fetchImpl });
    if (!opts.silent) {
      if (result.sent > 0) Logger.info(`Sent ${result.sent} earlier deployment${result.sent === 1 ? '' : 's'} that had been waiting.`);
      if (result.dropped > 0) Logger.warn(`${result.dropped} earlier deployment${result.dropped === 1 ? ' was' : 's were'} refused by the marketplace and dropped.`);
    }
    return result;
  } catch (error: unknown) {
    Logger.verbose(`Deployment outbox replay failed: ${(error as Error).message}`);
    return null;
  }
}

