/**
 * Read and write the thonnas dev-links managed section in project-root .gitignore.
 * Only the block between the begin/end comments is modified.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import {
  GITIGNORE_DEV_LINKS_BEGIN,
  GITIGNORE_DEV_LINKS_END,
} from './dev-links-constants';

export interface GitignoreDevLinksSections {
  beforeSection: string;
  managedLines: string[];
  afterSection: string;
}

/**
 * Parse .gitignore into beforeSection, managed lines (between markers), and afterSection.
 * If the section is missing, managedLines is [] and beforeSection/afterSection are the full content split at end.
 */
export async function readGitignoreDevLinksSection(gitignorePath: string): Promise<GitignoreDevLinksSections> {
  let content = '';
  if (await fs.pathExists(gitignorePath)) {
    content = await fs.readFile(gitignorePath, 'utf-8');
  }
  const beginIdx = content.indexOf(GITIGNORE_DEV_LINKS_BEGIN);
  const endIdx = content.indexOf(GITIGNORE_DEV_LINKS_END);

  if (beginIdx === -1 || endIdx === -1 || endIdx <= beginIdx) {
    return {
      beforeSection: content,
      managedLines: [],
      afterSection: '',
    };
  }

  const beforeSection = content.slice(0, beginIdx);
  const afterStart = endIdx + GITIGNORE_DEV_LINKS_END.length;
  const afterSection = content.slice(afterStart);
  const block = content.slice(beginIdx + GITIGNORE_DEV_LINKS_BEGIN.length, endIdx);
  const managedLines = block
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  return {
    beforeSection: beforeSection.replace(/\n+$/, ''),
    managedLines,
    afterSection: afterSection.replace(/^\n+/, ''),
  };
}

/**
 * Write .gitignore with the given managed paths. Rebuilds the section with begin/end comments.
 * Paths should be relative to repo root (e.g. components/foo), one per line, no trailing slash.
 */
export async function writeGitignoreDevLinksSection(
  gitignorePath: string,
  pathsToIgnore: string[],
): Promise<void> {
  const { beforeSection, afterSection } = await readGitignoreDevLinksSection(gitignorePath);
  const normalized = pathsToIgnore
    .map((p) => p.replace(/\\/g, '/').replace(/\/+$/, ''))
    .filter(Boolean)
    .sort();
  const unique = [...new Set(normalized)];
  const managedBlock = [
    '',
    GITIGNORE_DEV_LINKS_BEGIN,
    ...unique,
    GITIGNORE_DEV_LINKS_END,
    '',
  ].join('\n');
  const out = [beforeSection, managedBlock, afterSection].filter(Boolean).join('\n') + '\n';
  await fs.ensureDir(path.dirname(gitignorePath));
  await fs.writeFile(gitignorePath, out, 'utf-8');
}

