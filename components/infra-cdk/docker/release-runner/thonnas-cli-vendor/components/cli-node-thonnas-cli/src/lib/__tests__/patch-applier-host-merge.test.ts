/// <reference types="jest" />
/**
 * Integration: PatchApplier prefers the host AI runtime when the project is AI-ready.
 *
 * Drives the applier fully offline: a mock ai-provider lib is installed under
 * `.thonnas/libs/` and an `.thonnas/ai-ready.json` sentinel is written, so the
 * tier-3 merge routes through `HostPatchMerger` → `loadAiProviderRuntime().merge`
 * (the legacy `AIPatchMerger` is never constructed). Asserts success applies the
 * merged content and a `{ ok:false }` runtime rolls back (file unchanged).
 */

import { describe, it, expect, afterEach, beforeAll, afterAll } from '@jest/globals';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs-extra';
import { exec } from 'child_process';
import { promisify } from 'util';
import { PatchApplier } from '../patch-applier';
import { PatchFile } from '../types/patch';

const execAsync = promisify(exec);
const FIXTURES = path.join(__dirname, 'fixtures', 'ai-provider-host');
const MOCK_LIB = path.join(FIXTURES, 'mock-lib');

const FAILING_RUNTIME = `'use strict';
function createFailingRuntime(opts) {
  return {
    defaultModel: (opts && opts.model) || 'mock-default',
    async isAvailable() { return true; },
    async merge() { return { ok: false, error: 'host merge declined' }; },
  };
}
module.exports = createFailingRuntime;
module.exports.default = createFailingRuntime;
`;

const FAILING_MANIFEST = {
  name: '@thonnas/ai-provider-failing',
  version: '0.1.0',
  thonnas: {
    package_type: 'lib',
    lib_type: 'ai-provider',
    ai_provider: {
      display_name: 'Failing Provider',
      default_model: 'mock-default',
      rules_format: 'agentsmd',
      runtime_entry: 'runtime.js',
    },
  },
};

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

describe('PatchApplier host-runtime merge (AI-ready)', () => {
  const testWorkspaceRoot = path.join(__dirname, '..', '..', '..', '.thonnas', 'tmp', 'test-workspaces', 'patch-applier-host');
  let testDir: string;
  let emptyGitTemplate: string;

  beforeAll(async () => {
    emptyGitTemplate = await fs.mkdtemp(path.join(os.tmpdir(), 'patch-applier-host-template-'));
  });
  afterAll(async () => {
    if (await fs.pathExists(emptyGitTemplate)) await fs.remove(emptyGitTemplate);
    await fs.remove(testWorkspaceRoot);
  });
  afterEach(async () => {
    if (testDir && (await fs.pathExists(testDir))) await fs.remove(testDir);
  });

  async function makeWorkspace(name: string): Promise<string> {
    const dir = path.join(testWorkspaceRoot, `host-${name}-${Date.now()}`);
    await fs.ensureDir(dir);
    await execAsync('git init', { cwd: dir, env: { ...process.env, GIT_TEMPLATE_DIR: emptyGitTemplate } });
    await execAsync('git config user.name "Test User"', { cwd: dir });
    await execAsync('git config user.email "test@example.com"', { cwd: dir });
    await fs.writeFile(path.join(dir, '.gitkeep'), '');
    await execAsync('git add .', { cwd: dir });
    await execAsync('git commit -m "init"', { cwd: dir });
    return dir;
  }

  // @intent Install a provider lib + ai-ready sentinel so the host path is selected
  async function installProvider(dir: string, key: string, source?: string): Promise<void> {
    const libRoot = path.join(dir, '.thonnas', 'libs', key);
    if (source) {
      await fs.copy(source, libRoot);
    }
    await fs.ensureDir(path.join(dir, '.thonnas'));
    await fs.writeJson(path.join(dir, '.thonnas', 'ai-ready.json'), {
      provider: key,
      version: '0.1.0',
      ready_at: new Date().toISOString(),
    });
  }

  // @intent Stage a file + context-mismatched patch that forces tier-3 (AI merge)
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

  it('routes tier-3 through the host runtime and applies the merged content', async () => {
    testDir = await makeWorkspace('merge-success');
    await installProvider(testDir, 'ai-provider-mock', MOCK_LIB);
    const { patchFiles, patchContents } = await stageConflict(testDir);

    const applier = new PatchApplier(testDir, false, { packageName: '@thonnas/test' });
    const results = await applier.applyPatches(patchFiles, patchContents, 'host merge test');

    expect(results).toHaveLength(1);
    expect(results[0].status).toBe('success');
    expect(results[0].method).toBe('ai-merge');
    expect(results[0].aiProvider).toBe('ai-provider-mock');

    const content = await fs.readFile(path.join(testDir, 'conflict.txt'), 'utf-8');
    expect(content).toContain('<<<MOCK-MERGE');
  });

  it('records ai_merge_failed and leaves the file unchanged when the runtime declines', async () => {
    testDir = await makeWorkspace('merge-failed');
    await installProvider(testDir, 'ai-provider-failing');
    const libRoot = path.join(testDir, '.thonnas', 'libs', 'ai-provider-failing');
    await fs.ensureDir(libRoot);
    await fs.writeJson(path.join(libRoot, 'thonnas-package.json'), FAILING_MANIFEST);
    await fs.writeFile(path.join(libRoot, 'runtime.js'), FAILING_RUNTIME);

    const { patchFiles, patchContents } = await stageConflict(testDir);

    const applier = new PatchApplier(testDir, false, { packageName: '@thonnas/test' });
    const results = await applier.applyPatches(patchFiles, patchContents, 'host merge failure');

    expect(results[0].status).toBe('ai_merge_failed');
    expect(results[0].method).toBe('ai-merge');
    expect(results[0].success).toBe(false);

    const content = await fs.readFile(path.join(testDir, 'conflict.txt'), 'utf-8');
    expect(content).toContain('line TWO (custom)');
    expect(content).not.toContain('line 2 patched');
  });
});

