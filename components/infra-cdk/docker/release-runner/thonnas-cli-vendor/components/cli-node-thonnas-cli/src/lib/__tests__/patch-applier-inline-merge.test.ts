/// <reference types="jest" />
/**
 * Integration: PatchApplier inline mode (`--ai-provider inline`).
 *
 * Drives the applier fully offline with NO ai-ready sentinel and NO provider lib.
 * A context-mismatched patch forces tier-3; inline mode must defer the merge to a
 * host-AI prompt under `.thonnas/tmp/install-inline/` (TASKS.md + per-file prompt)
 * instead of running a live merge, leave the file unchanged, and surface the
 * deferred state via `inlineMergeDeferred` / `inlineMergeTasksPath`.
 */

import { describe, it, expect, afterEach, beforeAll, afterAll, jest } from '@jest/globals';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs-extra';
import { exec } from 'child_process';
import { promisify } from 'util';
import { PatchApplier } from '../patch-applier';
import { PatchFile } from '../types/patch';
import { INLINE_INSTALL_MERGE_BUNDLE_DIR } from '../install-inline-merge';

const execAsync = promisify(exec);

const CONFLICT_PATCH = `diff --git a/conflict.txt b/conflict.txt
index 83db48f..f00c965 100644
--- a/conflict.txt
+++ b/conflict.txt
@@ -1,3 +1,4 @@
 line 1
-line 2
+line 2 patched
 line 3
`;

describe('PatchApplier inline merge (--ai-provider inline)', () => {
  const testWorkspaceRoot = path.join(__dirname, '..', '..', '..', '.thonnas', 'tmp', 'test-workspaces', 'patch-applier-inline');
  let testDir: string;
  let emptyGitTemplate: string;

  beforeAll(async () => {
    emptyGitTemplate = await fs.mkdtemp(path.join(os.tmpdir(), 'patch-applier-inline-template-'));
  });
  afterAll(async () => {
    if (await fs.pathExists(emptyGitTemplate)) await fs.remove(emptyGitTemplate);
    await fs.remove(testWorkspaceRoot);
  });
  afterEach(async () => {
    if (testDir && (await fs.pathExists(testDir))) await fs.remove(testDir);
  });

  async function makeWorkspace(name: string): Promise<string> {
    const dir = path.join(testWorkspaceRoot, `inline-${name}-${Date.now()}`);
    await fs.ensureDir(dir);
    await execAsync('git init', { cwd: dir, env: { ...process.env, GIT_TEMPLATE_DIR: emptyGitTemplate } });
    await execAsync('git config user.name "Test User"', { cwd: dir });
    await execAsync('git config user.email "test@example.com"', { cwd: dir });
    await fs.writeFile(path.join(dir, '.gitkeep'), '');
    await execAsync('git add .', { cwd: dir });
    await execAsync('git commit -m "init"', { cwd: dir });
    return dir;
  }

  // @intent Stage a file + context-mismatched patch that forces tier-3
  async function stageConflict(dir: string): Promise<{ patchFiles: PatchFile[]; patchContents: Map<string, string> }> {
    await fs.writeFile(path.join(dir, 'conflict.txt'), 'line 1\nline 2\nline 3\n');
    await execAsync('git add .', { cwd: dir });
    await execAsync('git commit -m "add conflict"', { cwd: dir });
    await fs.writeFile(path.join(dir, 'conflict.txt'), 'line 1\nline TWO (custom)\nline 3\n');

    const patchFiles: PatchFile[] = [
      { patch_file: '001-conflict.patch', target_path: 'conflict.txt', operation: 'modify' },
    ];
    const patchContents = new Map([['001-conflict.patch', CONFLICT_PATCH]]);
    return { patchFiles, patchContents };
  }

  it('defers tier-3 to an inline prompt and leaves the file unchanged (no ai-ready needed)', async () => {
    testDir = await makeWorkspace('defer');
    const { patchFiles, patchContents } = await stageConflict(testDir);

    const applier = new PatchApplier(testDir, false, { packageName: '@thonnas/test', inline: true });
    const results = await applier.applyPatches(patchFiles, patchContents, 'inline merge test');

    expect(results).toHaveLength(1);
    expect(results[0].status).toBe('requires_ai');
    expect(results[0].success).toBe(false);
    expect(results[0].method).toBe('manual');

    expect(applier.inlineMergeDeferred).toBe(1);
    expect(applier.inlineMergeTasksPath).toBeDefined();

    const bundleDir = path.join(testDir, INLINE_INSTALL_MERGE_BUNDLE_DIR);
    const tasksPath = path.join(bundleDir, 'TASKS.md');
    expect(await fs.pathExists(tasksPath)).toBe(true);
    const tasks = await fs.readFile(tasksPath, 'utf-8');
    expect(tasks).toContain('conflict.txt');
    expect(tasks).toContain('@thonnas/test');

    const promptsDir = path.join(bundleDir, 'prompts');
    const prompts = await fs.readdir(promptsDir);
    expect(prompts.length).toBe(1);
    const promptBody = await fs.readFile(path.join(promptsDir, prompts[0]), 'utf-8');
    expect(promptBody).toContain('line 2 patched');
    expect(promptBody).toContain('line TWO (custom)');

    // @intent The working-tree file must remain untouched (AI session merges it later)
    const content = await fs.readFile(path.join(testDir, 'conflict.txt'), 'utf-8');
    expect(content).toContain('line TWO (custom)');
    expect(content).not.toContain('line 2 patched');
  });

  it('does not defer when the patch applies cleanly', async () => {
    testDir = await makeWorkspace('clean');
    await fs.writeFile(path.join(testDir, 'conflict.txt'), 'line 1\nline 2\nline 3\n');
    await execAsync('git add .', { cwd: testDir });
    await execAsync('git commit -m "add"', { cwd: testDir });

    const cleanPatch = `diff --git a/conflict.txt b/conflict.txt
--- a/conflict.txt
+++ b/conflict.txt
@@ -1,3 +1,3 @@
 line 1
-line 2
+line 2 patched
 line 3
`;
    const patchFiles: PatchFile[] = [
      { patch_file: '001-conflict.patch', target_path: 'conflict.txt', operation: 'modify' },
    ];
    const patchContents = new Map([['001-conflict.patch', cleanPatch]]);

    const applier = new PatchApplier(testDir, false, { packageName: '@thonnas/test', inline: true });
    const results = await applier.applyPatches(patchFiles, patchContents, 'inline clean test');

    expect(results[0].status).toBe('success');
    expect(applier.inlineMergeDeferred).toBe(0);
    expect(applier.inlineMergeTasksPath).toBeUndefined();
    expect(await fs.pathExists(path.join(testDir, INLINE_INSTALL_MERGE_BUNDLE_DIR))).toBe(false);
  });

  it('reverts 3-way conflict markers then defers the original patch to inline AI', async () => {
    testDir = await makeWorkspace('3way-markers');
    const targetRel = 'src/modules/tm-ecommerce/package.json';
    const hostJson = `{
  "name": "tm-ecommerce",
  "version": "0.1.0",
  "main": "dist/index.js"
}
`;
    const createPatch = `diff --git a/${targetRel} b/${targetRel}
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/${targetRel}
@@ -0,0 +1,5 @@
+{
+  "name": "@thonnas/tm-ecommerce",
+  "version": "0.1.0"
+}
`;
    await fs.ensureDir(path.dirname(path.join(testDir, targetRel)));
    await fs.writeFile(path.join(testDir, targetRel), hostJson);

    const proto = PatchApplier.prototype as unknown as {
      tryGitApply: (...args: unknown[]) => Promise<unknown>;
      tryGitApply3Way: (...args: unknown[]) => Promise<unknown>;
    };
    const applySpy = jest.spyOn(proto, 'tryGitApply').mockResolvedValue({
      success: false,
      method: 'git-apply',
      hasConflicts: false,
      error: 'already exists in working directory',
      errorType: 'context',
    });
    const threeWaySpy = jest.spyOn(proto, 'tryGitApply3Way').mockImplementation(async () => {
      await fs.writeFile(
        path.join(testDir, targetRel),
        `<<<<<<< HEAD\n${hostJson}=======\n{\n  "name": "@thonnas/tm-ecommerce"\n}\n>>>>>>> patch\n`,
      );
      return { success: true, method: 'git-apply-3way', hasConflicts: false };
    });

    try {
      const applier = new PatchApplier(testDir, false, {
        packageName: '@thonnas/tm-ecommerce',
        inline: true,
      });
      const results = await applier.applyPatches(
        [{ patch_file: '001-create.patch', target_path: targetRel, operation: 'create' }],
        new Map([['001-create.patch', createPatch]]),
        'inline 3way markers',
      );

      expect(results[0].status).toBe('requires_ai');
      expect(results[0].success).toBe(false);
      expect(applier.inlineMergeDeferred).toBe(1);

      const onDisk = await fs.readFile(path.join(testDir, targetRel), 'utf-8');
      expect(onDisk).toBe(hostJson);
      expect(onDisk).not.toContain('<<<<<<<');

      const promptsDir = path.join(testDir, INLINE_INSTALL_MERGE_BUNDLE_DIR, 'prompts');
      const prompts = await fs.readdir(promptsDir);
      const promptBody = await fs.readFile(path.join(promptsDir, prompts[0]), 'utf-8');
      const preimageSection = promptBody.split('## Current file (merge preimage)')[1] ?? '';
      expect(preimageSection).toContain('"name": "tm-ecommerce"');
      expect(preimageSection).not.toContain('<<<<<<< HEAD');
      expect(promptBody).toContain('@thonnas/tm-ecommerce');
    } finally {
      applySpy.mockRestore();
      threeWaySpy.mockRestore();
    }
  });
});

