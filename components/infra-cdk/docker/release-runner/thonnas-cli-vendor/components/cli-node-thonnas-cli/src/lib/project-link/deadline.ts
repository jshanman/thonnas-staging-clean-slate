/**
 * A shared time budget for the marketplace calls that follow a release (FEAT-010 phase 2, AC-4.1, AC-4.5). The deployment post, the outbox
 * replay and the heartbeat all draw from the same budget, so a slow or dead marketplace adds at most this much time to a release.
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

/** Default total time the post-release marketplace calls may add (milliseconds). */
export const DEFAULT_REPORT_BUDGET_MS = 7000;
/** Default time one attempt may take (milliseconds). */
export const DEFAULT_ATTEMPT_TIMEOUT_MS = 3000;

function positiveNumber(raw: string | undefined): number | undefined {
  const n = Number(raw);
  return raw !== undefined && Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Total budget from `THONNAS_DEPLOY_REPORT_BUDGET_MS`, else the default. */
export function reportBudgetMs(env: NodeJS.ProcessEnv = process.env): number {
  return positiveNumber(env.THONNAS_DEPLOY_REPORT_BUDGET_MS) ?? DEFAULT_REPORT_BUDGET_MS;
}

/** One attempt's limit from `THONNAS_DEPLOY_REPORT_TIMEOUT_MS`, else the default. */
export function attemptTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  return positiveNumber(env.THONNAS_DEPLOY_REPORT_TIMEOUT_MS) ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
}

export class Deadline {
  private readonly endsAt: number;

  constructor(
    totalMs: number = reportBudgetMs(),
    private readonly now: () => number = Date.now,
  ) {
    this.endsAt = now() + totalMs;
  }

  // @intent Milliseconds left, never negative
  remaining(): number {
    return Math.max(0, this.endsAt - this.now());
  }

  expired(): boolean {
    return this.remaining() <= 0;
  }
}

