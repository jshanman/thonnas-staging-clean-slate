/**
 * `ensureLinkedProject()`: the marketplace project of this checkout, asked for when it is not cached yet.
 *
 * The marketplace keys a project by its name within the signed-in account. This sends the project's name (the root
 * manifest's `name`, else the folder name) and gets back the account's project of that name, which the marketplace
 * creates the first time. Nothing is written to `thonnas-package.json`: the id is only remembered in the uncommitted
 * cache, per registry, so the same checkout works against every marketplace instance and on every machine.
 *
 * @usecase Project@1.0.0
 * @action link
 */

import { Logger } from '../logger';
import { ProjectLinkError, ProjectLinkResult, requestProjectLink } from './project-link-client';
import { ProjectLink, ProjectLinkStore } from './project-link-store';

export interface EnsureLinkedProjectOptions {
  root: string;
  registryUrl: string;
  token: string;
  /** Replaceable in tests. */
  request?: (req: { registryUrl: string; token: string; name: string }) => Promise<ProjectLinkResult>;
  store?: Pick<typeof ProjectLinkStore, 'readSync' | 'write' | 'projectName'>;
}

// @intent Return the cached project for this registry, or resolve it by name once and cache it; throws ProjectLinkError when the marketplace refuses
export async function ensureLinkedProject(options: EnsureLinkedProjectOptions): Promise<ProjectLink> {
  const store = options.store ?? ProjectLinkStore;
  const cached = store.readSync(options.root, options.registryUrl);
  if (cached) return cached;
  const name = store.projectName(options.root);
  const result = await (options.request ?? requestProjectLink)({ registryUrl: options.registryUrl, token: options.token, name });
  const link: ProjectLink = { projectId: result.project.id, projectName: result.project.name, forName: name };
  try {
    await store.write(link, options.root, options.registryUrl);
  } catch (error: unknown) {
    // @intent The cache is a convenience: a read-only checkout or a full disk must not fail the command, the next one just asks again
    Logger.debug(`Could not cache the marketplace project: ${(error as Error).message}`);
  }
  return link;
}

export interface FindLinkedProjectOptions {
  root: string;
  registryUrl: string;
  /** The signed-in token, or how to get it; without one only the cache can answer. */
  token?: string | null;
  resolveToken?: () => Promise<string | null>;
  request?: EnsureLinkedProjectOptions['request'];
}

// @intent For the steps that must never fail a release (heartbeat, deployment report, beacon): the project, or null when it cannot be
// known right now (signed out with nothing cached, marketplace unreachable). A fresh checkout such as a CI run has no cache and resolves here.
export async function findLinkedProject(options: FindLinkedProjectOptions): Promise<ProjectLink | null> {
  const cached = ProjectLinkStore.readSync(options.root, options.registryUrl);
  if (cached) return cached;
  try {
    const token = options.token ?? (options.resolveToken ? await options.resolveToken() : null);
    if (!token) return null;
    return await ensureLinkedProject({ root: options.root, registryUrl: options.registryUrl, token, request: options.request });
  } catch (error: unknown) {
    Logger.debug(`Could not resolve the marketplace project: ${(error as Error).message}`);
    return null;
  }
}

export { ProjectLinkError };

