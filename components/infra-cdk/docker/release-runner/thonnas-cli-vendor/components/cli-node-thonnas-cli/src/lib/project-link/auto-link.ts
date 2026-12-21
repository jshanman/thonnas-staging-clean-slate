/**
 * `autoLinkForSignedInUser()`: find this checkout's marketplace project when a signed-in user installs a package.
 *
 * A signed-out user is never matched to a project: they search and install free packages with no login and no project. For a signed-in user
 * (free or subscribed) the project's name is resolved to the account's project, which the marketplace creates the first time, and the id is
 * sent with the install so the marketplace can account for it. Best effort: any failure (offline, a refusal) is swallowed so the install
 * itself is never held up or broken; it is tried once per process, root and registry.
 *
 * @usecase Project@1.0.0
 * @action link
 */

import * as fs from 'fs-extra';
import { ensureLinkedProject } from './ensure-linked';
import { ProjectLink, ProjectLinkStore } from './project-link-store';

export interface AutoLinkOptions {
  registryUrl: string;
  token: string;
  /** Project root; defaults to the one found from the working directory. */
  root?: string;
  ensure?: typeof ensureLinkedProject;
}

const tried = new Set<string>();

/** Forget which roots were tried (tests). */
export function resetAutoLinkAttempts(): void {
  tried.clear();
}

// @intent Returns the project when it is known or was just resolved; null when there is none to resolve (no manifest, failure)
export async function autoLinkForSignedInUser(options: AutoLinkOptions): Promise<ProjectLink | null> {
  try {
    const root = options.root ?? ProjectLinkStore.getRoot();
    const cached = ProjectLinkStore.readSync(root, options.registryUrl);
    if (cached) return cached;
    const key = `${root}|${options.registryUrl}`;
    // only inside a Thonnas project (a root manifest), and once per process
    if (tried.has(key) || !(await fs.pathExists(ProjectLinkStore.getFilePath(root)))) return null;
    tried.add(key);
    return await (options.ensure ?? ensureLinkedProject)({ root, registryUrl: options.registryUrl, token: options.token });
  } catch {
    return null;
  }
}

