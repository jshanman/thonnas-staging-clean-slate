/**
 * Git Diff Ranges — parse `git diff --unified=0` into per-file changed-line ranges
 *
 * Maps the diff's actual changed-line set (not hunk text content) against the current file,
 * so impact lookup can intersect it with the cached declaration-range index (AC-8.2).
 */

import { exec } from 'child_process';
import { promisify } from 'util';
import * as path from 'path';

const execAsync = promisify(exec);

export interface LineRange {
  start: number;
  end: number;
}

export interface ChangedFileRanges {
  /** Absolute path of the current (working-tree) file; omitted for deleted files */
  filePath: string;
  ranges: LineRange[];
}

const HUNK_HEADER_RE = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

// @intent Run `git diff --unified=0` against the working tree, not `base...HEAD`. A triple-dot
// range diffs commit-to-commit only and silently excludes uncommitted changes — confirmed via
// a real end-to-end `thonnas test impacted` run: with an auto-detected merge-base always
// supplied, every invocation took the "has a base" branch, so *every* run (not just explicit
// --base ones) lost visibility into the exact uncommitted local work this command exists to
// catch. `git diff <base>` (base vs. current working tree) is a strict superset — it still
// shows every commit since base, plus uncommitted changes on top.
async function runGitDiff(projectRoot: string, base?: string): Promise<string> {
  const range = base ?? '';
  const { stdout } = await execAsync(`git diff --unified=0 ${range}`.trim(), {
    cwd: projectRoot,
    maxBuffer: 1024 * 1024 * 64,
  });
  return stdout;
}

// @intent Parse unified-diff output into per-file changed-line ranges in the NEW (current) file
export function parseUnifiedDiff(diffText: string, projectRoot: string): ChangedFileRanges[] {
  const results: ChangedFileRanges[] = [];
  const lines = diffText.split('\n');
  let current: ChangedFileRanges | null = null;
  let isDeletedFile = false;

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      if (current && !isDeletedFile) results.push(current);
      current = null;
      isDeletedFile = false;
      continue;
    }
    if (line.startsWith('+++ ')) {
      if (line.includes('/dev/null')) {
        isDeletedFile = true;
        continue;
      }
      const rel = line.slice(4).replace(/^b\//, '');
      current = { filePath: path.join(projectRoot, rel), ranges: [] };
      continue;
    }
    const hunkMatch = HUNK_HEADER_RE.exec(line);
    if (hunkMatch && current) {
      const newStart = parseInt(hunkMatch[1], 10);
      const newLines = hunkMatch[2] !== undefined ? parseInt(hunkMatch[2], 10) : 1;
      if (newLines === 0) {
        // @intent Pure deletion hunk — no lines exist in the new file; still worth checking the
        // insertion point itself, since a declaration spanning it may have lost body content
        current.ranges.push({ start: newStart, end: newStart });
      } else {
        current.ranges.push({ start: newStart, end: newStart + newLines - 1 });
      }
    }
  }
  if (current && !isDeletedFile) results.push(current);
  return results;
}

// @intent Public entrypoint: run git diff and return parsed changed-line ranges per file
export async function getChangedLineRanges(
  projectRoot: string,
  base?: string,
): Promise<ChangedFileRanges[]> {
  const diffText = await runGitDiff(projectRoot, base);
  return parseUnifiedDiff(diffText, projectRoot);
}

