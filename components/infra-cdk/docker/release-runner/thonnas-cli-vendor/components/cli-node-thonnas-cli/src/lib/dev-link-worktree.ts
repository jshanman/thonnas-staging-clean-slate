/**
 * Git worktree helpers for dev-link (Option B: one worktree per component + target project).
 * Worktree is created in targetProjectRoot/../worktrees/<component>-<targetSlug>, branch worktree/<component>-<targetSlug>.
 * Supports legacy branch names dev-link/ and feature/dev-link-.
 */

import { execFileSync, execSync } from 'child_process';
import * as path from 'path';
import * as fs from 'fs-extra';

const WORKTREES_DIR = 'worktrees';
/** Default prefix for new worktrees (git concept). Legacy: dev-link/, feature/dev-link-. */
const WORKTREE_BRANCH_PREFIX = 'worktree/';

/** Derive target project slug from repo root (e.g. thonnas-cli). */
export function getTargetProjectSlug(repoRoot: string): string {
  const base = path.basename(path.resolve(repoRoot));
  return base || 'project';
}

/** Worktree directory name: <component>-<targetSlug>. */
export function getWorktreeName(component: string, targetSlug: string): string {
  return `${component}-${targetSlug}`;
}

/** Branch name for the worktree (worktree/<component>-<targetSlug>). */
export function getWorktreeBranchName(component: string, targetSlug: string): string {
  return `${WORKTREE_BRANCH_PREFIX}${component}-${targetSlug}`;
}

/** @intent Worktree name for module dev-link: <targetSlug>-<tmName> (e.g. thonnas-cli-tm-example). */
export function getModuleWorktreeName(targetSlug: string, tmName: string): string {
  return `${targetSlug}-${tmName}`;
}

/** @intent Branch name for module dev-link worktree: worktrees/<targetSlug>-<tmName>. */
export function getModuleWorktreeBranchName(targetSlug: string, tmName: string): string {
  return `${WORKTREES_DIR}/${targetSlug}-${tmName}`;
}

/** @intent Get the current branch name of an existing worktree. Supports worktree/, dev-link/, feature/dev-link- prefixes. */
export function getWorktreeCurrentBranch(worktreeRoot: string): string {
  return execSync('git rev-parse --abbrev-ref HEAD', {
    encoding: 'utf-8',
    cwd: worktreeRoot,
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

/** @intent Get the current branch name of the source repo (for base_branch). */
export function getSourceCurrentBranch(sourceRepoRoot: string): string {
  return execSync('git rev-parse --abbrev-ref HEAD', {
    encoding: 'utf-8',
    cwd: sourceRepoRoot,
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

/** Absolute path for the worktree (sibling of target repo: targetRoot/../worktrees/<name>). */
export function getWorktreePathAbsolute(targetRepoRoot: string, worktreeName: string): string {
  return path.resolve(targetRepoRoot, '..', WORKTREES_DIR, worktreeName);
}

/** Relative path from target repo root to worktree (for storing in dev-links.json). */
export function getWorktreePathRelative(worktreeName: string): string {
  return path.join('..', WORKTREES_DIR, worktreeName).replace(/\\/g, '/');
}

/**
 * Get git repository root for a path (may be subfolder). Returns null if not in a git repo.
 * @intent Resolve repo root from component subpath so dev-link can use worktree when user passes .../components/<name>
 */
export function getGitRoot(dirPath: string): string | null {
  try {
    const root = execSync('git rev-parse --show-toplevel', {
      encoding: 'utf-8',
      cwd: path.resolve(dirPath),
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
    return root || null;
  } catch {
    return null;
  }
}

/**
 * Check if path is a git repo root and contains components/<component>.
 * Used to decide if dev-link can create a worktree (required; no direct symlink fallback).
 */
export async function isSourceRepoRoot(sourcePath: string, component: string): Promise<boolean> {
  const resolved = path.resolve(sourcePath);
  const gitPath = path.join(resolved, '.git');
  const componentPath = path.join(resolved, 'components', component);
  if (!(await fs.pathExists(gitPath))) return false;
  if (!(await fs.pathExists(componentPath))) return false;
  const componentStat = await fs.stat(componentPath);
  return componentStat.isDirectory();
}

/** Throw if source repo has uncommitted or untracked changes. */
export function ensureSourceRepoClean(sourceRepoRoot: string): void {
  const out = execSync('git status --porcelain', {
    encoding: 'utf-8',
    cwd: sourceRepoRoot,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const trimmed = out.trim();
  if (trimmed.length > 0) {
    throw new Error(
      `Source repo is not clean. Commit or stash changes before creating a dev-link worktree.\n${trimmed}`,
    );
  }
}

/**
 * Create a new git worktree from source repo at worktreePathAbs on new branch.
 * Branch is created from source repo's current HEAD.
 */
export function createWorktree(
  sourceRepoRoot: string,
  worktreePathAbs: string,
  branch: string,
): void {
  execSync(`git worktree add -b "${branch}" "${worktreePathAbs}"`, {
    encoding: 'utf-8',
    cwd: sourceRepoRoot,
    stdio: 'inherit',
  });
}

/** Return true if path exists and is a git worktree (has .git file or is main worktree). */
export async function isExistingWorktree(dirPath: string): Promise<boolean> {
  if (!(await fs.pathExists(dirPath))) return false;
  const stat = await fs.stat(dirPath);
  if (!stat.isDirectory()) return false;
  const gitPath = path.join(dirPath, '.git');
  if (!(await fs.pathExists(gitPath))) return false;
  const gitStat = await fs.stat(gitPath);
  return gitStat.isFile() || gitStat.isDirectory();
}

/** Throw if worktree has uncommitted or untracked changes. */
export function ensureWorktreeClean(worktreeRoot: string): void {
  const out = execSync('git status --porcelain', {
    encoding: 'utf-8',
    cwd: worktreeRoot,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const trimmed = out.trim();
  if (trimmed.length > 0) {
    throw new Error(
      `Worktree has uncommitted changes. Commit and push (or stash) before dev-unlink.\n${trimmed}`,
    );
  }
}

/** @intent Return git status of worktree: clean or unclean with summary. */
export function getWorktreeStatus(worktreeRoot: string): { clean: boolean; detail?: string } {
  const out = execSync('git status --porcelain --short', {
    encoding: 'utf-8',
    cwd: worktreeRoot,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const lines = out.trim().split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) {
    return { clean: true };
  }
  let modified = 0;
  let untracked = 0;
  for (const line of lines) {
    const code = line.slice(0, 2).trim();
    if (code === '??') untracked++;
    else modified++;
  }
  const parts: string[] = [];
  if (modified > 0) parts.push(`${modified} modified`);
  if (untracked > 0) parts.push(`${untracked} untracked`);
  return { clean: false, detail: parts.join(', ') };
}

/** @intent Return number of commits worktree branch is ahead of base branch. Uses source repo for rev-list. */
export function getWorktreeCommitsAhead(sourceRepoRoot: string, worktreeBranch: string, baseBranch: string): number {
  try {
    const out = execSync(`git rev-list --count "${baseBranch}..${worktreeBranch}"`, {
      encoding: 'utf-8',
      cwd: sourceRepoRoot,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return parseInt(out.trim(), 10) || 0;
  } catch {
    return -1;
  }
}

/** @intent Resolve effective base branch: entry.base_branch, else main if exists, else dev. */
export function resolveBaseBranch(sourceRepoRoot: string, entryBaseBranch?: string): string {
  if (entryBaseBranch) return entryBaseBranch;
  try {
    execSync('git rev-parse -q --verify main', { cwd: sourceRepoRoot, stdio: 'pipe' });
    return 'main';
  } catch {
    try {
      execSync('git rev-parse -q --verify dev', { cwd: sourceRepoRoot, stdio: 'pipe' });
      return 'dev';
    } catch {
      return 'main';
    }
  }
}

/** Parsed row from `git worktree list --porcelain` (one worktree checkout). */
export interface GitWorktreePorcelainRecord {
  path: string;
  branch: string | null;
  prunable: boolean;
  detached: boolean;
}

/** Counts derived from `git status --porcelain` (short format, two status columns). */
export interface PorcelainChangeCounts {
  modified: number;
  added: number;
  deleted: number;
  renamed: number;
  untracked: number;
  unmerged: number;
  other: number;
  total_entries: number;
}

/** Dirty dev-link-style worktree when running from the owning source repo. */
export interface SourceRepoWorktreeDirtyRow {
  path: string;
  branch: string;
  counts: PorcelainChangeCounts;
}

/** Result of scanning the current git repo for worktree/* and worktrees/* checkouts. */
export interface SourceRepoDevLinkWorktreeScanResult {
  matching_count: number;
  dirty: SourceRepoWorktreeDirtyRow[];
}

// @intent Match component dev-link branches (worktree/) and module dev-link branches (worktrees/).
const DEV_LINK_BRANCH_PREFIXES = ['worktree/', 'worktrees/'] as const;

/** @intent True if branch name is used for Thonnas dev-link worktrees. */
export function isDevLinkStyleWorktreeBranch(branch: string): boolean {
  return DEV_LINK_BRANCH_PREFIXES.some((p) => branch.startsWith(p));
}

/**
 * @intent Parse `git worktree list --porcelain` into records (skip assembling prunable rows for callers).
 */
export function parseGitWorktreeListPorcelain(output: string): GitWorktreePorcelainRecord[] {
  const lines = output.split(/\r?\n/);
  const records: GitWorktreePorcelainRecord[] = [];
  let block: string[] = [];

  const flush = (): void => {
    if (block.length === 0) return;
    records.push(parseGitWorktreePorcelainBlock(block));
    block = [];
  };

  for (const line of lines) {
    if (line === '') {
      flush();
    } else {
      block.push(line);
    }
  }
  flush();
  return records;
}

function parseGitWorktreePorcelainBlock(lines: string[]): GitWorktreePorcelainRecord {
  let wtPath = '';
  let branch: string | null = null;
  let prunable = false;
  let detached = false;

  for (const line of lines) {
    if (line === 'detached') {
      detached = true;
      continue;
    }
    if (line === 'prunable') {
      prunable = true;
      continue;
    }
    const sp = line.indexOf(' ');
    const key = sp === -1 ? line : line.slice(0, sp);
    const val = sp === -1 ? '' : line.slice(sp + 1);
    if (key === 'worktree') {
      wtPath = val;
    } else if (key === 'branch') {
      const ref = val;
      if (ref.startsWith('refs/heads/')) {
        branch = ref.slice('refs/heads/'.length);
      } else {
        branch = ref || null;
      }
    } else if (key === 'prunable') {
      prunable = true;
    }
  }

  return { path: wtPath, branch, prunable, detached };
}

/** @intent Classify porcelain lines into change buckets for dev-link-status reporting. */
export function getPorcelainChangeCounts(porcelainOutput: string): PorcelainChangeCounts {
  const counts: PorcelainChangeCounts = {
    modified: 0,
    added: 0,
    deleted: 0,
    renamed: 0,
    untracked: 0,
    unmerged: 0,
    other: 0,
    total_entries: 0,
  };

  const lines = porcelainOutput.trim().split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    if (line.startsWith('!!')) {
      continue;
    }
    if (line.startsWith('??')) {
      counts.untracked++;
      counts.total_entries++;
      continue;
    }
    if (line.length < 2) {
      continue;
    }
    const x = line[0];
    const y = line[1];
    if (x === ' ' && y === ' ') {
      continue;
    }
    counts.total_entries++;
    if (x === 'U' && y === 'U') {
      counts.unmerged++;
      continue;
    }
    if (x === 'R' || y === 'R') {
      counts.renamed++;
      continue;
    }
    if (x === 'D' || y === 'D') {
      counts.deleted++;
      continue;
    }
    if (x === 'A' || y === 'A') {
      counts.added++;
      continue;
    }
    if (x === 'M' || y === 'M') {
      counts.modified++;
      continue;
    }
    if (x === 'C' || y === 'C') {
      counts.other++;
      continue;
    }
    counts.other++;
  }

  return counts;
}

/** @intent Build a short human-readable summary from porcelain counts. */
export function formatPorcelainCountsSummary(c: PorcelainChangeCounts): string {
  const parts: string[] = [];
  if (c.modified > 0) parts.push(`${c.modified} modified`);
  if (c.added > 0) parts.push(`${c.added} added`);
  if (c.deleted > 0) parts.push(`${c.deleted} deleted`);
  if (c.renamed > 0) parts.push(`${c.renamed} renamed`);
  if (c.untracked > 0) parts.push(`${c.untracked} untracked`);
  if (c.unmerged > 0) parts.push(`${c.unmerged} unmerged`);
  if (c.other > 0) parts.push(`${c.other} other`);
  return parts.join(', ');
}

function readPorcelainAtWorktree(worktreePath: string): PorcelainChangeCounts {
  try {
    const out = execFileSync('git', ['-C', worktreePath, 'status', '--porcelain'], {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 10 * 1024 * 1024,
    });
    return getPorcelainChangeCounts(out);
  } catch {
    return {
      modified: 0,
      added: 0,
      deleted: 0,
      renamed: 0,
      untracked: 0,
      unmerged: 0,
      other: 0,
      total_entries: 0,
    };
  }
}

/**
 * @intent From the owning source repo, list non-prunable worktrees on dev-link branches and report dirty trees.
 */
export function scanSourceRepoDevLinkWorktrees(
  gitRepoRoot: string,
  componentFilter?: string,
): SourceRepoDevLinkWorktreeScanResult {
  let porcelain: string;
  try {
    porcelain = execSync('git worktree list --porcelain', {
      encoding: 'utf-8',
      cwd: gitRepoRoot,
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch {
    return { matching_count: 0, dirty: [] };
  }

  const records = parseGitWorktreeListPorcelain(porcelain);
  const dirty: SourceRepoWorktreeDirtyRow[] = [];
  let matching_count = 0;

  for (const rec of records) {
    if (rec.prunable || !rec.branch || rec.detached) {
      continue;
    }
    if (!isDevLinkStyleWorktreeBranch(rec.branch)) {
      continue;
    }
    if (componentFilter && !rec.branch.startsWith(`worktree/${componentFilter}-`)) {
      continue;
    }
    matching_count++;
    const counts = readPorcelainAtWorktree(rec.path);
    if (counts.total_entries > 0) {
      dirty.push({ path: rec.path, branch: rec.branch, counts });
    }
  }

  dirty.sort((a, b) => a.path.localeCompare(b.path));
  return { matching_count, dirty };
}

