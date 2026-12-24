/**
 * Timings and terminal checks shared by the paid-install gate and the production deploy gate (FEAT-003 Phase 4b). Both wait for a
 * saved-card charge to be confirmed and both may ask a person to approve over-budget spend.
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

// @intent Test and ops knobs for the automatic-charge wait (THONNAS_AUTO_CHARGE_WAIT_MS, THONNAS_AUTO_CHARGE_POLL_MS); unset means the defaults
export function autoChargeTimings(): { autoChargeWaitMs?: number; autoChargePollMs?: number } {
  const read = (name: string): number | undefined => {
    const n = Number(process.env[name]);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  return { autoChargeWaitMs: read('THONNAS_AUTO_CHARGE_WAIT_MS'), autoChargePollMs: read('THONNAS_AUTO_CHARGE_POLL_MS') };
}

// @intent Over-budget confirmation needs a person at a terminal: never under --json, --quiet or CI
export function isInteractiveTerminal(options: { json?: boolean; quiet?: boolean }): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY) && !options.json && !options.quiet && !process.env.CI;
}

