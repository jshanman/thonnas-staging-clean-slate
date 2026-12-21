/**
 * Format absolute paths for copy-paste into Git Bash on Windows (MSYS path style).
 * Example: C:\\code\\foo → /c/code/foo
 */

import * as path from 'path';

/** Convert a resolved Windows path to Git Bash–style; safe to call only with Windows-shaped paths. */
export function windowsPathToGitBashPath(resolvedWindowsPath: string): string {
  const normalized = resolvedWindowsPath.replace(/\\/g, '/');
  const driveMatch = /^([a-zA-Z]):(\/.*)$/i.exec(normalized);
  if (driveMatch) {
    return `/${driveMatch[1].toLowerCase()}${driveMatch[2]}`;
  }
  if (normalized.startsWith('//')) {
    return normalized;
  }
  return normalized;
}

/** Human-facing path for terminal hints (Git Bash on win32); otherwise unchanged. */
export function formatPathForShellCopyPaste(filePath: string): string {
  if (process.platform !== 'win32') {
    return filePath;
  }
  return windowsPathToGitBashPath(path.resolve(filePath));
}

