/**
 * Shared unified-diff helpers for initial (create-all) and update (prev → current) patch sets.
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import { assertUnixScriptUsesLf, normalizeTextToLf } from './text-eol';

const execAsync = promisify(exec);

export type PatchDiffOperation = 'add' | 'diff' | 'delete';

export interface FileUpdatePatch {
  operation: PatchDiffOperation;
  patchContent: string;
}

// @intent Honor short temp env overrides for Windows path-limit sensitive git operations
async function createDiffTempDir(prefix: string): Promise<string> {
  const tempRoot = process.env.TMPDIR || process.env.TMP || process.env.TEMP || os.tmpdir();
  await fs.ensureDir(tempRoot);
  const tmpDir = path.join(
    tempRoot,
    `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  await fs.ensureDir(tmpDir);
  return tmpDir;
}

// @intent Rewrite git --no-index headers so install applies against the package target path
export function normalizeUnifiedPatchPath(patchContent: string, normalizedPath: string): string {
  const lines = patchContent.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('diff --git ')) {
      lines[i] = `diff --git a/${normalizedPath} b/${normalizedPath}`;
    } else if (lines[i].startsWith('--- ')) {
      lines[i] = lines[i].includes('/dev/null') ? '--- /dev/null' : `--- a/${normalizedPath}`;
    } else if (lines[i].startsWith('+++ ')) {
      lines[i] = lines[i].includes('/dev/null') ? '+++ /dev/null' : `+++ b/${normalizedPath}`;
    }
  }
  return lines.join('\n');
}

// @intent Create a whole-file add patch from /dev/null to current content
export function createAddFilePatch(targetPath: string, content: string): string {
  const normalizedContent = normalizeTextToLf(content);
  assertUnixScriptUsesLf(targetPath, normalizedContent);
  const lines = normalizedContent.split('\n');
  const normalizedPath = targetPath.replace(/\\/g, '/');
  let patch = `diff --git a/${normalizedPath} b/${normalizedPath}\n`;
  patch += `new file mode 100644\n`;
  patch += `index 0000000..fffffff\n`;
  patch += `--- /dev/null\n`;
  patch += `+++ b/${normalizedPath}\n`;
  patch += `@@ -0,0 +1,${lines.length} @@\n`;
  for (const line of lines) {
    patch += `+${line}\n`;
  }
  return patch;
}

// @intent Create a delete patch from previous content to /dev/null
export function createDeleteFilePatch(targetPath: string, previousContent: string): string {
  const normalizedContent = normalizeTextToLf(previousContent);
  const lines = normalizedContent.split('\n');
  const normalizedPath = targetPath.replace(/\\/g, '/');
  let patch = `diff --git a/${normalizedPath} b/${normalizedPath}\n`;
  patch += `deleted file mode 100644\n`;
  patch += `index fffffff..0000000\n`;
  patch += `--- a/${normalizedPath}\n`;
  patch += `+++ /dev/null\n`;
  patch += `@@ -1,${lines.length} +0,0 @@\n`;
  for (const line of lines) {
    patch += `-${line}\n`;
  }
  return patch;
}

// @intent Diff two text snapshots with git --no-index; return empty string when identical
export async function createDiffPatch(
  beforeContent: string,
  afterContent: string,
  relativePath: string,
): Promise<string> {
  const normalizedBefore = normalizeTextToLf(beforeContent);
  const normalizedAfter = normalizeTextToLf(afterContent);
  if (normalizedBefore === normalizedAfter) {
    return '';
  }

  const tmpDir = await createDiffTempDir('thonnas-build-diff');
  try {
    const beforeFile = path.join(tmpDir, 'before');
    const afterFile = path.join(tmpDir, 'after');
    await fs.writeFile(beforeFile, normalizedBefore);
    await fs.writeFile(afterFile, normalizedAfter);
    const normalized = relativePath.replace(/\\/g, '/');
    const { stdout } = await execAsync(`git diff --no-index --no-color "${beforeFile}" "${afterFile}"`, {
      cwd: tmpDir,
    }).catch((e: any) => {
      if (e.code === 1 && e.stdout) return { stdout: e.stdout as string };
      throw e;
    });
    return normalizeUnifiedPatchPath(stdout, normalized).trimEnd() + (stdout ? '\n' : '');
  } finally {
    await fs.remove(tmpDir).catch(() => {});
  }
}

// @intent Build the update-set patch for one file: add, diff, delete, or skip when unchanged
export async function buildFileUpdatePatch(args: {
  targetPath: string;
  currentContent: string | null;
  previousContent: string | null;
}): Promise<FileUpdatePatch | null> {
  const targetPath = args.targetPath.replace(/\\/g, '/');
  if (args.currentContent === null && args.previousContent === null) {
    return null;
  }
  if (args.currentContent === null && args.previousContent !== null) {
    return {
      operation: 'delete',
      patchContent: createDeleteFilePatch(targetPath, args.previousContent),
    };
  }
  if (args.previousContent === null && args.currentContent !== null) {
    return {
      operation: 'add',
      patchContent: createAddFilePatch(targetPath, args.currentContent),
    };
  }
  const patchContent = await createDiffPatch(args.previousContent!, args.currentContent!, targetPath);
  if (!patchContent.trim()) {
    return null;
  }
  return { operation: 'diff', patchContent };
}

// @intent Read thonnas-package.json version from a previous checkout root
export async function readThonnasPackageVersion(dir: string): Promise<string | undefined> {
  const pkgPath = path.join(dir, 'thonnas-package.json');
  if (!(await fs.pathExists(pkgPath))) {
    return undefined;
  }
  try {
    const pkg = await fs.readJson(pkgPath);
    return typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : undefined;
  } catch {
    return undefined;
  }
}

// @intent Resolve a previous component checkout whether it is a repo root or components/{name}
export async function resolvePrevComponentRoot(
  prevPath: string,
  componentName: string,
): Promise<string> {
  const resolved = path.resolve(prevPath);
  const nested = path.join(resolved, 'components', componentName);
  if (await fs.pathExists(path.join(nested, 'thonnas-package.json'))) {
    return nested;
  }
  if (await fs.pathExists(path.join(resolved, 'thonnas-package.json'))) {
    return resolved;
  }
  if (await fs.pathExists(nested)) {
    return nested;
  }
  return resolved;
}

