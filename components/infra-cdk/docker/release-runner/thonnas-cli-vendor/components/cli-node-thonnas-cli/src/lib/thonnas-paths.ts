/**
 * Shared default Thonnas project paths.
 */
import * as path from 'path';

export const DEFAULT_COMPONENTS_DIR = 'components';
export const DEFAULT_LIBS_DIR = path.join('.thonnas', 'libs');

// @intent Resolve default component install root from a project root
export function getComponentsDir(projectRoot: string): string {
  return path.join(projectRoot, DEFAULT_COMPONENTS_DIR);
}

// @intent Resolve default lib install root from a project root
export function getLibsDir(projectRoot: string): string {
  return path.join(projectRoot, DEFAULT_LIBS_DIR);
}

