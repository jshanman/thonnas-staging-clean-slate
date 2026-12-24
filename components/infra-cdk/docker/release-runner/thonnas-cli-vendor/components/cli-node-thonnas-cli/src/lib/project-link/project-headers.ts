/**
 * `X-Thonnas-Project`: the project id attached to registry/install requests (and later
 * deploy calls) so the marketplace can resolve entitlements per project (AC-35.2).
 *
 * The id is the one the marketplace answered for this project's name, remembered in the project's
 * uncommitted cache; the marketplace answers only for projects of the signed-in account.
 *
 * @usecase Project@1.0.0
 * @action link
 */

import { ProjectLinkStore } from './project-link-store';

export const PROJECT_HEADER = 'X-Thonnas-Project';

// @intent Headers to merge into a request to the registry; empty when the project has not been resolved for this registry yet
export function getProjectHeaders(registryUrl: string, root?: string): Record<string, string> {
  const link = ProjectLinkStore.readSync(root, registryUrl);
  if (!link) return {};
  return { [PROJECT_HEADER]: link.projectId };
}

