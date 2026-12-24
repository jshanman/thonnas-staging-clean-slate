import type { ClearableReceiptStore } from './receipt-store';

// @intent After a slugged deployment is fully destroyed, remove its release receipts. They name generations that no
// longer exist, and a later deployment that reuses the slug (a reopened branch) would list them and offer them for rollback.
// Never for the unslugged env (its receipts are the env's history), a filtered destroy (the deployment still exists)
// or a dry run. A failure only warns: the infrastructure is already gone and an older deploy role may not hold the permission.

export interface ReceiptCleanupInput {
  /** Sanitized deploy slug of the destroyed deployment (releaseSlug); empty or undefined for the unslugged env. */
  deploySlug?: string;
  fullDestroy: boolean;
  dryRun?: boolean;
}

export type ReceiptCleanupOutcome = 'skipped' | 'deleted' | 'failed';

export async function removeReceiptsOfDestroyedDeployment(
  input: ReceiptCleanupInput,
  openStore: () => Promise<ClearableReceiptStore>,
  log: (message: string) => void,
): Promise<ReceiptCleanupOutcome> {
  if (!input.deploySlug || !input.fullDestroy || input.dryRun) return 'skipped';
  try {
    const count = await (await openStore()).deleteAll();
    log(`[destroy] Removed ${count} release receipt(s) of deploy slug "${input.deploySlug}".`);
    return 'deleted';
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    log(
      `[destroy] Warning: could not remove the release receipts of deploy slug "${input.deploySlug}" (${reason}). ` +
        'The deployment is destroyed; the receipts stay in SSM. A deploy role created before this version gets ssm:DeleteParameters from the next `thonnas infra apply` of the env.',
    );
    return 'failed';
  }
}

