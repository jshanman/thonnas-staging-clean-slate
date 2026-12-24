import type { ReleaseReceipt } from './receipt';
import { sanitizeDeploySlug } from '../cdk/env-profiles';

// @intent Port for receipt persist; SSM is SoR, memory is for unit tests

export class ReceiptAlreadyExistsError extends Error {
  readonly name = 'ParameterAlreadyExists';

  constructor(releaseId: string) {
    super(`Release receipt ${releaseId} already exists`);
  }
}

export interface ReceiptStore {
  put(receipt: ReleaseReceipt, overwrite?: boolean): Promise<ReleaseReceipt>;
  get(releaseId: string): Promise<ReleaseReceipt | undefined>;
  list(): Promise<ReleaseReceipt[]>;
  supersede(releaseId: string): Promise<void>;
}

/** A store that can clear itself: every receipt it holds (one deploy slug's), returning how many were deleted. */
export interface ClearableReceiptStore {
  deleteAll(): Promise<number>;
}

// @intent Keep each deploy slug's receipts under its own SSM path, so history and rollback of one
// deployment never see another's. No slug (empty, blank, all-separator) keeps the original path exactly.
// The list call is not recursive, so the unslugged env does not see `releases/{slug}/...` either.
export function receiptParameterPrefix(project: string, env: string, deploySlug?: string): string {
  const slug = sanitizeDeploySlug(deploySlug);
  return slug ? `/thonnas/${project}/${env}/releases/${slug}/` : `/thonnas/${project}/${env}/releases/`;
}

export function receiptParameterPath(project: string, env: string, releaseId: string, deploySlug?: string): string {
  return `${receiptParameterPrefix(project, env, deploySlug)}${releaseId}`;
}



