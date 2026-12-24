import { deployNameKey, sanitizeDeploySlug, sanitizeProjectName, taskFamilyPrefix } from '../cdk/env-profiles';
// @intent Shared release hook inputs; never infer the package from cwd

export interface ReleaseContext {
  projectRoot: string;
  env: string;
  /** Sanitized deploy slug this release targets; names resolve as `{env}-{slug}-…` when set. */
  deploySlug?: string;
  packageDir?: string;
  component?: string;
  lib?: string;
  module?: string;
  strategyKey?: string;
  imageTag?: string;
  extras?: Record<string, unknown>;
  /** When set, rollback restores this generation instead of guessing previous. */
  restoreGenerationId?: string;
}



// @intent Same per-deployment name prefix apply used (EnvProfile.nameKey), so release finds a slugged
// deployment's own service/function/task family instead of the unslugged env's.
export function releaseSlug(ctx: Pick<ReleaseContext, 'deploySlug'>): string | undefined {
  return sanitizeDeploySlug(ctx.deploySlug ?? process.env.THONNAS_DEPLOY_SLUG) || undefined;
}

export function releaseNameKey(ctx: Pick<ReleaseContext, 'env' | 'deploySlug'>): string {
  return deployNameKey(ctx.env, releaseSlug(ctx));
}

// @intent Same project resolution apply uses for stack names (ctx.extras.projectName, else the raw
// THONNAS_PROJECT_NAME), so release computes the account-wide names (task families, Lambda functions) apply created.
export function releaseAccountNameKey(ctx: Pick<ReleaseContext, 'env' | 'deploySlug' | 'extras'>): string {
  const project =
    (typeof ctx.extras?.projectName === 'string' && ctx.extras.projectName.trim()) || process.env.THONNAS_PROJECT_NAME?.trim();
  return taskFamilyPrefix(releaseNameKey(ctx), sanitizeProjectName(project || undefined));
}

