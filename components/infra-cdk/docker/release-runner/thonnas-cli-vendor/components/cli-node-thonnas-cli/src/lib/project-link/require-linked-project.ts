/**
 * `requireLinkedProject()`: stops an install or deploy of a paid package when this checkout's
 * marketplace project is not known, and tells the user what to do (AC-35.4).
 *
 * @usecase Project@1.0.0
 * @action link
 */

import { ProjectLink, ProjectLinkStore } from './project-link-store';

export const LINK_GUIDANCE =
  'Sign in with `thonnas login` and run the command again from the project folder: the marketplace finds the project by the name in thonnas-package.json (`thonnas project link` looks it up and shows it).';

// @intent Distinct error so callers can stop the install and print guidance without a stack trace
export class ProjectNotLinkedError extends Error {
  constructor(public readonly packageName?: string) {
    super(
      `${packageName ? `${packageName} is a paid package, and this` : 'This'} project has not been matched to a marketplace project yet. ${LINK_GUIDANCE}`,
    );
    this.name = 'ProjectNotLinkedError';
  }
}

export interface RequireLinkedProjectOptions {
  /** Package being installed/deployed, used in the message. */
  packageName?: string;
  /** Project root (defaults to the current Thonnas project). */
  root?: string;
  /** The registry the project is needed for. */
  registryUrl?: string;
}

// @intent Return the cached project, or throw ProjectNotLinkedError with guidance
export function requireLinkedProject(options: RequireLinkedProjectOptions = {}): ProjectLink {
  const link = ProjectLinkStore.readSync(options.root, options.registryUrl);
  if (!link) throw new ProjectNotLinkedError(options.packageName);
  return link;
}

