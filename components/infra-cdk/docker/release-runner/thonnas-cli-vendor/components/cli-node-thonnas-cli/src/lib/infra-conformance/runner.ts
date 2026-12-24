/**
 * FEAT-010 phase 3 (AC-12.1, AC-12.4): a tiny check runner for strategy conformance. Every check has a name; a check fails by throwing; the
 * runner runs ALL checks (one failure never hides another) and the report names each failed check and why.
 *
 * @usecase Project@1.0.0
 * @action run_conformance
 */

export interface Check<Ctx> {
  name: string;
  /** What the check proves, printed in the report. */
  describes: string;
  /** Returns `'skip'` when the check does not apply (shown as SKIP, counted as passed). */
  run: (ctx: Ctx) => Promise<void | 'skip'> | void | 'skip';
}

export interface CheckResult {
  name: string;
  describes: string;
  ok: boolean;
  skipped?: boolean;
  /** Why it failed. */
  reason?: string;
}

export class CheckFailure extends Error {}

// @intent Fail a check with a readable reason
export function fail(reason: string): never {
  throw new CheckFailure(reason);
}

// @intent Assert inside a check
export function expectThat(condition: unknown, reason: string): asserts condition {
  if (!condition) fail(reason);
}

// @intent Run every check, never stopping at the first failure
export async function runChecks<Ctx>(checks: Check<Ctx>[], ctx: Ctx, redact: string[] = []): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  // a failure reason may quote what the provider produced, which can include the very secret the suite planted: never print it
  const clean = (text: string) => redact.reduce((t, secret) => (secret ? t.split(secret).join('<secret>') : t), text);
  for (const check of checks) {
    try {
      const outcome = await check.run(ctx);
      results.push({ name: check.name, describes: check.describes, ok: true, ...(outcome === 'skip' ? { skipped: true } : {}) });
    } catch (error) {
      results.push({ name: check.name, describes: check.describes, ok: false, reason: clean(error instanceof Error ? error.message : String(error)) });
    }
  }
  return results;
}

export function allPassed(results: CheckResult[]): boolean {
  // a run in which every check was skipped proves nothing
  return results.length > 0 && results.every((r) => r.ok) && results.some((r) => !r.skipped);
}

// @intent Printable report: one line per check, failures with their reason; the last line says pass or fail
export function formatReport(title: string, results: CheckResult[]): string {
  const lines = [title];
  for (const r of results) {
    lines.push(`  ${r.skipped ? 'SKIP' : r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n        ${r.reason}`}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  lines.push(failed === 0 ? `All ${results.length} checks passed.` : `${failed} of ${results.length} checks failed.`);
  return lines.join('\n');
}

