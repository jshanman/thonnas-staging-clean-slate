import { isProductionEnv } from './names';

// @intent FEAT-010: a FULL production destroy also removes the beacon. Partial destroys, dry runs and other envs never do.
export interface DestroyHookInput {
  env: string;
  strategies?: string[];
  targetComponents?: string[];
  dryRun?: boolean;
}

export const shouldDeprovisionOnDestroy = (input: DestroyHookInput): boolean =>
  isProductionEnv(input.env) && !input.strategies?.length && !input.targetComponents?.length && !input.dryRun;

/** Runs `deprovision` when appropriate; a failure only warns (never fails the destroy). Returns whether it ran. */
export async function deprovisionAfterDestroy(
  input: DestroyHookInput,
  deprovision: () => Promise<void>,
  warn: (message: string) => void,
): Promise<boolean> {
  if (!shouldDeprovisionOnDestroy(input)) return false;
  try {
    await deprovision();
  } catch (error) {
    warn(`[beacon] could not remove the beacon: ${(error as Error).message}`);
  }
  return true;
}

