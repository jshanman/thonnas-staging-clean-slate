import { promises as fs } from 'node:fs';
import path from 'node:path';

// @intent `.env.{env}` files are keyed by env only, so they hold the values of whichever deploy slug was resolved last.
// This values-free marker records that slug, so a command that names a deploy slug (db-migrate) can tell the files are
// for another deployment instead of acting on it. No marker means the files were resolved without a slug.

export const resolvedDeploySlugPath = (projectRoot: string, env: string): string =>
  path.join(projectRoot, 'project', 'generated', 'config', `deploy-slug.${env.replace(/[\\/]/g, '_')}`);

export async function recordResolvedDeploySlug(projectRoot: string, env: string, deploySlug?: string): Promise<void> {
  const file = resolvedDeploySlugPath(projectRoot, env);
  if (!deploySlug) {
    await fs.rm(file, { force: true });
    return;
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify({ env, deploySlug, writtenAt: new Date().toISOString() })}\n`, 'utf-8');
}

export async function readResolvedDeploySlug(projectRoot: string, env: string): Promise<string | undefined> {
  try {
    const parsed = JSON.parse(await fs.readFile(resolvedDeploySlugPath(projectRoot, env), 'utf-8')) as { deploySlug?: unknown };
    return typeof parsed.deploySlug === 'string' && parsed.deploySlug ? parsed.deploySlug : undefined;
  } catch {
    return undefined;
  }
}

/**
 * @intent Stop a command that names a deploy slug from using env files resolved for another deployment
 *
 * Throws when `deploySlug` is set and the files of `env` were last resolved for a different slug or for none.
 * Returns the recorded slug when the command names none, so the caller can say which deployment it acts on.
 */
export async function checkResolvedDeploySlug(projectRoot: string, env: string, deploySlug?: string): Promise<string | undefined> {
  const recorded = await readResolvedDeploySlug(projectRoot, env);
  if (!deploySlug) return recorded;
  if (recorded === deploySlug) return recorded;
  throw new Error(
    `The ${env} config files were last resolved for ${recorded ? `deploy slug "${recorded}"` : 'the unslugged deployment'}, not for deploy slug "${deploySlug}". ` +
      `Run \`thonnas config resolve --env ${env} --deploy-slug ${deploySlug}\` first. Nothing was run.`,
  );
}

