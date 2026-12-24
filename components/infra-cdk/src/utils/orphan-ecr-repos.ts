// @intent Detect ECR repositories left behind by a destroyed or rolled-back stack so re-apply adopts them.
// Repositories are RETAIN'd with a fixed name: a first create that fails and rolls back (or a destroy
// without --purge) leaves the repository, and the next create fails with "already exists".
import { defaultAwsCliRunner, owningStackName, type AwsCliRunner } from './cfn-ownership';

/** CDK context key; stacks import the named repository instead of creating it when this is 'true'. */
export const ECR_REPO_ORPHAN_CONTEXT_PREFIX = 'ThonnasEcrRepoOrphan:';

/**
 * @intent Of the repositories this plan would create, those that already exist with no live owning stack.
 * Only a definite "exists" plus a definite "no owner" counts; anything unknown leaves the stack creating it.
 */
export async function findOrphanEcrRepositories(
  region: string,
  repositoryNames: string[],
  run: AwsCliRunner = defaultAwsCliRunner,
): Promise<string[]> {
  const orphans: string[] = [];
  for (const name of [...new Set(repositoryNames.filter(Boolean))]) {
    try {
      const stdout = await run([
        'ecr',
        'describe-repositories',
        '--region',
        region,
        '--repository-names',
        name,
        '--query',
        'repositories[0].repositoryName',
        '--output',
        'json',
      ]);
      if (JSON.parse(stdout || 'null') !== name) continue;
    } catch {
      continue; // not found, or unknown
    }
    if ((await owningStackName(name, region, run)) === null) orphans.push(name);
  }
  return orphans;
}

/** Map orphaned repository names to CDK context entries. */
export function orphanEcrRepoContext(orphans: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const name of orphans) map[`${ECR_REPO_ORPHAN_CONTEXT_PREFIX}${name}`] = 'true';
  return map;
}

