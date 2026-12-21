/// <reference types="jest" />
/**
 * Regression (pb-buddy stacked wiring) — Phase 11, FEAT ai-provider-libs.
 *
 * Reproduces the multi-module stacked-wiring scenario that motivated the host AI merge:
 * several modules patch the SAME wiring file, so a later module's patch (authored against
 * an earlier baseline) no longer matches context and **fails mechanical `git apply`**.
 *
 * Provider-agnostic: drives `PatchApplier` fully offline and asserts
 *   (a) WITHOUT a host provider → the patch is NOT silently applied (`requires_ai` /
 *       `conflict`), the historical mechanical-only failure mode;
 *   (b) WITH the mock ai-provider lib + `ai-ready.json` → tier-3 host merge succeeds
 *       (`status: success`, `method: ai-merge`) and rewrites the wiring file.
 *
 * (P10d `@intent` anchor specifics are intentionally out of scope here.)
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
const MOCK_LIB = path.join(__dirname, 'fixtures', 'ai-provider-host', 'mock-lib');

// @intent Stacked baseline: tm-user + tm-mqtt already wired into the same file
const STACKED_BASELINE = `export const installedModules = [
  TmUserModule,
  TmMqttModule,
];
`;

// @intent tm-user-count patch authored against a tm-user-only baseline (no tm-mqtt yet),
// so its context (\` ];\` right after TmUserModule) no longer matches the stacked file.
const STACKED_PATCH = `diff --git a/installed-modules.ts b/installed-modules.ts
index 1111111..2222222 100644
--- a/installed-modules.ts
+++ b/installed-modules.ts
@@ -1,3 +1,4 @@
 export const installedModules = [
   TmUserModule,
+  TmUserCountModule,
 ];
`;

describe('pb-buddy stacked-wiring regression', () => {
  const workspaceRoot = path.join(__dirname, '..', '..', '..', '.thonnas', 'tmp', 'test-workspaces', 'pb-buddy-stacked');
  let testDir: string;
  let emptyGitTemplate: string;

  beforeAll(async () => {
    emptyGitTemplate = await fs.mkdtemp(path.join(os.tmpdir(), 'pb-buddy-template-'));
  });
  afterAll(async () => {
    if (await fs.pathExists(emptyGitTemplate)) await fs.remove(emptyGitTemplate);
    await fs.remove(workspaceRoot);
  });
  afterEach(async () => {
    if (testDir && (await fs.pathExists(testDir))) await fs.remove(testDir);
  });

  async function makeWorkspace(name: string): Promise<string> {
    const dir = path.join(workspaceRoot, `${name}-${Date.now()}`);
    await fs.ensureDir(dir);
    await execAsync('git init', { cwd: dir, env: { ...process.env, GIT_TEMPLATE_DIR: emptyGitTemplate } });
    await execAsync('git config user.name "Test User"', { cwd: dir });
    await execAsync('git config user.email "test@example.com"', { cwd: dir });
    // @intent Commit the stacked baseline so the mismatched patch hits a real working tree
    await fs.writeFile(path.join(dir, 'installed-modules.ts'), STACKED_BASELINE);
    await execAsync('git add .', { cwd: dir });
    await execAsync('git commit -m "stacked baseline (tm-user + tm-mqtt)"', { cwd: dir });
    return dir;
  }

  // @intent Install the mock provider lib + ai-ready sentinel so tier-3 routes to host
  async function installMockProvider(dir: string): Promise<void> {
    await fs.copy(MOCK_LIB, path.join(dir, '.thonnas', 'libs', 'ai-provider-mock'));
    await fs.writeJson(path.join(dir, '.thonnas', 'ai-ready.json'), {
      provider: 'ai-provider-mock',
      version: '0.1.0',
      ready_at: new Date().toISOString(),
    });
  }

  function stackedPatch(): { patchFiles: PatchFile[]; patchContents: Map<string, string> } {
    const patchFiles: PatchFile[] = [
      { patch_file: '001-tm-user-count.patch', target_path: 'installed-modules.ts', operation: 'modify' },
    ];
    const patchContents = new Map([['001-tm-user-count.patch', STACKED_PATCH]]);
    return { patchFiles, patchContents };
  }

  it('fails mechanically without a host provider (requires_ai / conflict)', async () => {
    testDir = await makeWorkspace('mechanical');
    const { patchFiles, patchContents } = stackedPatch();

    // @intent No provider/ai-ready + host merge disabled = mechanical-only (the old path)
    const applier = new PatchApplier(testDir, false, { disableHostMerge: true });
    const results = await applier.applyPatches(patchFiles, patchContents, 'stacked wiring (mechanical)');

    expect(results).toHaveLength(1);
    expect(['requires_ai', 'conflict']).toContain(results[0].status);
    expect(results[0].success).toBe(false);
    // @intent The new module's symbol was NOT mechanically applied
    const content = await fs.readFile(path.join(testDir, 'installed-modules.ts'), 'utf-8');
    expect(content).not.toContain('TmUserCountModule');
  });

  it('succeeds via the host AI merge when a provider is bootstrapped', async () => {
    testDir = await makeWorkspace('ai-merge');
    await installMockProvider(testDir);
    const { patchFiles, patchContents } = stackedPatch();

    const applier = new PatchApplier(testDir, false, { packageName: '@thonnas/tm-user-count' });
    const results = await applier.applyPatches(patchFiles, patchContents, 'stacked wiring (host merge)');

    expect(results).toHaveLength(1);
    expect(results[0].status).toBe('success');
    expect(results[0].method).toBe('ai-merge');
    expect(results[0].aiProvider).toBe('ai-provider-mock');
    // @intent Host merge rewrote the file (mock runtime marker proves the AI path ran)
    const content = await fs.readFile(path.join(testDir, 'installed-modules.ts'), 'utf-8');
    expect(content).toContain('<<<MOCK-MERGE');
  });
});

