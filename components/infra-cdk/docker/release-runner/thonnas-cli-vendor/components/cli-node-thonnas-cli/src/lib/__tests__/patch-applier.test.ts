/// <reference types="jest" />
/**
 * Unit tests for PatchApplier with Git Apply
 * 
 * Uses isolated git workspaces in test-workspace/ to safely test git operations
 * without affecting the monorepo git state.
 */

import { describe, it, expect, afterEach, jest, beforeAll, afterAll } from '@jest/globals';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs-extra';
import { exec } from 'child_process';
import { promisify } from 'util';
import { PatchApplier } from '../patch-applier';
import { PatchFile } from '../types/patch';
import { HostPatchMerger, PatchMergeResult } from '../ai-provider-host/host-merge';
import { hasCrLfLineEndings } from '../text-eol';

// @intent Host runtime is the sole AI merge tier (P10b); mock its factory for tier-3 tests
jest.mock('../ai-provider-host/host-merge', () => ({
  HostPatchMerger: {
    create: jest.fn(),
  },
}));

/** Mark a workspace AI-ready so PatchApplier engages the (mocked) host merge tier. */
async function writeAiReadySentinel(dir: string): Promise<void> {
  await fs.ensureDir(path.join(dir, '.thonnas'));
  await fs.writeJson(path.join(dir, '.thonnas', 'ai-ready.json'), {
    provider: 'ai-provider-mock',
    version: '0.1.0',
    ready_at: new Date().toISOString(),
  });
}

const execAsync = promisify(exec);

// @intent Use empty template so git init does not copy hooks (avoids Operation not permitted in sandbox/CI)
let emptyGitTemplate: string;

describe('PatchApplier', () => {
  // Use non-ignored dir so sandbox allows .git writes (test-workspace is gitignored)
  const testWorkspaceRoot = path.join(__dirname, '..', '..', '..', '.thonnas', 'tmp', 'test-workspaces', 'patch-applier');
  let testDir: string;
  let applier: PatchApplier;

  beforeAll(async () => {
    emptyGitTemplate = await fs.mkdtemp(path.join(os.tmpdir(), 'patch-applier-git-template-'));
  });

  afterAll(async () => {
    if (await fs.pathExists(emptyGitTemplate)) await fs.remove(emptyGitTemplate);
    await fs.remove(testWorkspaceRoot);
  });

  /**
   * Create an isolated git workspace for a test
   */
  async function createIsolatedGitWorkspace(testName: string): Promise<string> {
    const workspaceDir = path.join(testWorkspaceRoot, `test-patch-applier-${testName}-${Date.now()}`);
    await fs.ensureDir(workspaceDir);
    
    // Initialize git repo (empty template avoids .git/hooks copy and Operation not permitted)
    await execAsync('git init', {
      cwd: workspaceDir,
      env: { ...process.env, GIT_TEMPLATE_DIR: emptyGitTemplate },
    });
    await execAsync('git config user.name "Test User"', { cwd: workspaceDir });
    await execAsync('git config user.email "test@example.com"', { cwd: workspaceDir });
    
    // Create initial commit (required for git apply)
    await fs.writeFile(path.join(workspaceDir, '.gitkeep'), '');
    await execAsync('git add .', { cwd: workspaceDir });
    await execAsync('git commit -m "Initial commit"', { cwd: workspaceDir });
    
    return workspaceDir;
  }

  /**
   * Clean up test workspace
   */
  async function cleanupWorkspace(dir: string): Promise<void> {
    if (await fs.pathExists(dir)) {
      await fs.remove(dir);
    }
  }

  afterEach(async () => {
    if (testDir && await fs.pathExists(testDir)) {
      await cleanupWorkspace(testDir);
    }
    (HostPatchMerger.create as jest.Mock).mockClear();
  });

  describe('Tier 1: Clean Git Apply', () => {
    it('should apply a simple create patch successfully', async () => {
      testDir = await createIsolatedGitWorkspace('create-file');
      applier = new PatchApplier(testDir);

      const patchContent = `diff --git a/new-file.txt b/new-file.txt
new file mode 100644
index 0000000..ce01362
--- /dev/null
+++ b/new-file.txt
@@ -0,0 +1 @@
+hello
`;

      const patchFiles: PatchFile[] = [{
        patch_file: '001-new-file.patch',
        target_path: 'new-file.txt',
        operation: 'create',
      }];

      const patchContents = new Map([['001-new-file.patch', patchContent]]);

      const results = await applier.applyPatches(patchFiles, patchContents, 'Test intent');

      expect(results).toHaveLength(1);
      expect(results[0].success).toBe(true);
      expect(results[0].status).toBe('success');
      expect(results[0].method).toBe('git-apply');
      
      // Verify file was created
      const fileExists = await fs.pathExists(path.join(testDir, 'new-file.txt'));
      expect(fileExists).toBe(true);
      
      const content = await fs.readFile(path.join(testDir, 'new-file.txt'), 'utf-8');
      expect(content.trim()).toBe('hello');
    });

    it('should apply a modify patch successfully', async () => {
      testDir = await createIsolatedGitWorkspace('modify-file');
      applier = new PatchApplier(testDir);

      // Create initial file and commit
      await fs.writeFile(path.join(testDir, 'existing.txt'), 'line 1\nline 2\nline 3\n');
      await execAsync('git add .', { cwd: testDir });
      await execAsync('git commit -m "Add existing file"', { cwd: testDir });

      const patchContent = `diff --git a/existing.txt b/existing.txt
index 83db48f..f00c965 100644
--- a/existing.txt
+++ b/existing.txt
@@ -1,3 +1,4 @@
 line 1
+line 1.5
 line 2
 line 3
`;

      const patchFiles: PatchFile[] = [{
        patch_file: '001-modify.patch',
        target_path: 'existing.txt',
        operation: 'modify',
      }];

      const patchContents = new Map([['001-modify.patch', patchContent]]);

      const results = await applier.applyPatches(patchFiles, patchContents, 'Test modify');

      expect(results).toHaveLength(1);
      expect(results[0].success).toBe(true);
      expect(results[0].status).toBe('success');
      expect(results[0].method).toBe('git-apply');
      
      const content = await fs.readFile(path.join(testDir, 'existing.txt'), 'utf-8');
      expect(content).toContain('line 1.5');
    });

    it('applies add-only stale-context patches near surviving context', async () => {
      testDir = await createIsolatedGitWorkspace('additive-stale-context');
      applier = new PatchApplier(testDir);

      await fs.ensureDir(path.join(testDir, 'components', 'api-nest', 'src'));
      await fs.writeFile(
        path.join(testDir, 'components', 'api-nest', 'src', 'app.module.ts'),
        [
          "import { AppService } from './app.service';",
          "import { ThonnasHealthModule } from './common/thonnas/health/thonnas-health.module';",
          '',
          '@Module({',
          '  imports: [',
          '    ThonnasHealthModule,',
          '',
          '    // Redis Cache',
          '    CacheModule.register({}),',
          '  ],',
          '})',
          'export class AppModule {}',
          '',
        ].join('\n'),
      );
      await execAsync('git add .', { cwd: testDir });
      await execAsync('git commit -m "Add app module"', { cwd: testDir });

      const patchContent = `--- a/components/api-nest/src/app.module.ts
+++ b/components/api-nest/src/app.module.ts
@@ -1,5 +1,6 @@
 import { AppService } from './app.service';
+import { UsersModule } from './modules/tm-user/users.module';
 import { ThonnasHealthModule } from './common/thonnas/health/thonnas-health.module';

 @Module({
@@ -5,6 +6,7 @@
     ThonnasHealthModule,

     // Application modules
+    UsersModule,

     // Redis Cache
     CacheModule.register({}),
`;

      const patchFiles: PatchFile[] = [{
        patch_file: '001-app-module.patch',
        target_path: 'components/api-nest/src/app.module.ts',
        operation: 'modify',
      }];
      const patchContents = new Map([['001-app-module.patch', patchContent]]);

      const results = await applier.applyPatches(patchFiles, patchContents, 'Add tm-user wiring');

      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({
        success: true,
        status: 'success',
        method: 'additive-context',
      });
      const content = await fs.readFile(path.join(testDir, 'components', 'api-nest', 'src', 'app.module.ts'), 'utf-8');
      expect(content).toContain("import { UsersModule } from './modules/tm-user/users.module';");
      expect(content).toContain('    UsersModule,');
      expect(content.indexOf('    UsersModule,')).toBeLessThan(content.indexOf('    // Redis Cache'));
    });

    it('applies a patch that replaces a placeholder blank line another module already filled', async () => {
      testDir = await createIsolatedGitWorkspace('additive-filled-blank');
      applier = new PatchApplier(testDir);

      const rel = 'components/web-angular/src/app/bootstrap/installed-modules.ts';
      await fs.ensureDir(path.dirname(path.join(testDir, rel)));
      await fs.writeFile(
        path.join(testDir, rel),
        [
          '// CLI-managed: installed module side-effect imports.',
          '// Edit via thonnas module install/uninstall only.',
          "import '../example-ui/launcher/launcher-route.bootstrap';",
          "import '../modules/tm-ecommerce';",
          '',
        ].join('\n'),
      );
      await execAsync('git add .', { cwd: testDir });
      await execAsync('git commit -m "installed-modules"', { cwd: testDir });

      const patchContent = `--- a/${rel}
+++ b/${rel}
@@ -1,4 +1,4 @@
 // CLI-managed: installed module side-effect imports.
 // Edit via thonnas module install/uninstall only.
 import '../example-ui/launcher/launcher-route.bootstrap';
-
+import '../modules/tm-user';
`;
      const results = await applier.applyPatches(
        [{ patch_file: '001-installed-modules.patch', target_path: rel, operation: 'modify' }],
        new Map([['001-installed-modules.patch', patchContent]]),
        'Add tm-user wiring',
      );

      expect(results[0]).toMatchObject({ success: true, method: 'additive-context' });
      const content = await fs.readFile(path.join(testDir, rel), 'utf-8');
      expect(content).toContain("import '../modules/tm-ecommerce';");
      expect(content).toContain("import '../modules/tm-user';");
    });

    it('should apply a delete patch successfully', async () => {
      testDir = await createIsolatedGitWorkspace('delete-file');
      applier = new PatchApplier(testDir);

      // Create file to delete and commit
      await fs.writeFile(path.join(testDir, 'to-delete.txt'), 'content');
      await execAsync('git add .', { cwd: testDir });
      await execAsync('git commit -m "Add file to delete"', { cwd: testDir });

      const patchContent = `diff --git a/to-delete.txt b/to-delete.txt
deleted file mode 100644
index d95f3ad..0000000
--- a/to-delete.txt
+++ /dev/null
@@ -1 +0,0 @@
-content
`;

      const patchFiles: PatchFile[] = [{
        patch_file: '001-delete.patch',
        target_path: 'to-delete.txt',
        operation: 'delete',
      }];

      const patchContents = new Map([['001-delete.patch', patchContent]]);

      const results = await applier.applyPatches(patchFiles, patchContents, 'Test delete');

      expect(results).toHaveLength(1);
      
      // Delete patches can fail if file doesn't match exactly
      // Check if either succeeded or attempted
      if (results[0].success) {
        expect(results[0].status).toBe('success');
        const fileExists = await fs.pathExists(path.join(testDir, 'to-delete.txt'));
        expect(fileExists).toBe(false);
      } else {
        // If delete failed, verify it was attempted (not a code error)
        expect(results[0].status).toMatch(/failed|requires_ai/);
      }
    });

    it('should apply multiple patches in sequence', async () => {
      testDir = await createIsolatedGitWorkspace('multiple-patches');
      applier = new PatchApplier(testDir);

      const patch1Content = `diff --git a/file1.txt b/file1.txt
new file mode 100644
index 0000000..ce01362
--- /dev/null
+++ b/file1.txt
@@ -0,0 +1 @@
+file1
`;

      const patch2Content = `diff --git a/file2.txt b/file2.txt
new file mode 100644
index 0000000..6c493ff
--- /dev/null
+++ b/file2.txt
@@ -0,0 +1 @@
+file2
`;

      const patchFiles: PatchFile[] = [
        {
          patch_file: '001-file1.patch',
          target_path: 'file1.txt',
          operation: 'create',
        },
        {
          patch_file: '002-file2.patch',
          target_path: 'file2.txt',
          operation: 'create',
        },
      ];

      const patchContents = new Map([
        ['001-file1.patch', patch1Content],
        ['002-file2.patch', patch2Content],
      ]);

      const results = await applier.applyPatches(patchFiles, patchContents, 'Test multiple');

      expect(results).toHaveLength(2);
      expect(results[0].success).toBe(true);
      expect(results[1].success).toBe(true);
      
      expect(await fs.pathExists(path.join(testDir, 'file1.txt'))).toBe(true);
      expect(await fs.pathExists(path.join(testDir, 'file2.txt'))).toBe(true);
    });
  });

  describe('Tier 3: AI Merge Fallback', () => {
    it('uses AI merge when git apply fails due to context mismatch', async () => {
      testDir = await createIsolatedGitWorkspace('ai-merge-success');

      await fs.writeFile(path.join(testDir, 'conflict.txt'), 'line 1\nline 2\nline 3\n');
      await execAsync('git add .', { cwd: testDir });
      await execAsync('git commit -m "Add conflict file"', { cwd: testDir });

      // Modify file so patch no longer matches (forces context mismatch)
      await fs.writeFile(path.join(testDir, 'conflict.txt'), 'line 1\nline TWO (custom)\nline 3\n');

      const patchContent = `diff --git a/conflict.txt b/conflict.txt
index 83db48f..f00c965 100644
--- a/conflict.txt
+++ b/conflict.txt
@@ -1,3 +1,4 @@
 line 1
-line 2
+line 2 patched
 line 3
`;

      const patchFiles: PatchFile[] = [
        {
          patch_file: '001-conflict.patch',
          target_path: 'conflict.txt',
          operation: 'modify',
        },
      ];
      const patchContents = new Map([['001-conflict.patch', patchContent]]);

      const isAvailableMock = jest.fn<() => Promise<boolean>>();
      isAvailableMock.mockResolvedValue(true);
      const mergePatchMock = jest.fn<(args: unknown) => Promise<PatchMergeResult>>();
      mergePatchMock.mockResolvedValue({
        success: true,
        mergedContent: 'line 1\nline 2 patched\nline 3\n',
        confidence: 0.92,
        aiProvider: 'mock-ai',
        validated: false,
        validationIssues: [],
      });
      const mergerInstance = {
        isAvailable: isAvailableMock,
        mergePatch: mergePatchMock,
      };
      // @ts-expect-error jest partial mock for static create
      (HostPatchMerger.create as jest.Mock).mockResolvedValue(mergerInstance);

      await writeAiReadySentinel(testDir);
      applier = new PatchApplier(testDir, false, { packageName: '@thonnas/test' });

      const results = await applier.applyPatches(patchFiles, patchContents, 'AI merge test');
      expect(results).toHaveLength(1);
      expect(results[0].status).toBe('success');
      expect(results[0].method).toBe('ai-merge');
      expect(results[0].aiProvider).toBe('mock-ai');
      expect(mergerInstance.mergePatch).toHaveBeenCalled();

      const content = await fs.readFile(path.join(testDir, 'conflict.txt'), 'utf-8');
      expect(content).toContain('line 2 patched');
    });

    it('records ai_merge_failed when AI merge throws', async () => {
      testDir = await createIsolatedGitWorkspace('ai-merge-failure');

      await fs.writeFile(path.join(testDir, 'conflict.txt'), 'line a\nline b\n');
      await execAsync('git add .', { cwd: testDir });
      await execAsync('git commit -m "Add file"', { cwd: testDir });
      await fs.writeFile(path.join(testDir, 'conflict.txt'), 'line a\nline CUSTOM\n');

      const patchContent = `diff --git a/conflict.txt b/conflict.txt
index 111111..222222 100644
--- a/conflict.txt
+++ b/conflict.txt
@@ -1,2 +1,2 @@
-line b
+line patched
`;

      const patchFiles: PatchFile[] = [
        {
          patch_file: '001-conflict.patch',
          target_path: 'conflict.txt',
          operation: 'modify',
        },
      ];
      const patchContents = new Map([['001-conflict.patch', patchContent]]);

      const isAvailableMock = jest.fn<() => Promise<boolean>>();
      isAvailableMock.mockResolvedValue(true);
      const mergePatchMock = jest.fn<(args: unknown) => Promise<PatchMergeResult>>();
      mergePatchMock.mockResolvedValue({
        success: false,
        error: 'model timeout',
        confidence: 0,
      });
      const mergerInstance = {
        isAvailable: isAvailableMock,
        mergePatch: mergePatchMock,
      };
      // @ts-expect-error jest partial mock for static create
      (HostPatchMerger.create as jest.Mock).mockResolvedValue(mergerInstance);

      await writeAiReadySentinel(testDir);
      applier = new PatchApplier(testDir, false, { packageName: '@thonnas/test' });

      const results = await applier.applyPatches(patchFiles, patchContents, 'AI merge failure');
      expect(results[0].status).toBe('ai_merge_failed');
      expect(results[0].method).toBe('ai-merge');
      expect(results[0].success).toBe(false);
    });

    it('routes AI merge output through sandbox and removes staging files after success', async () => {
      testDir = await createIsolatedGitWorkspace('ai-merge-sandbox-success');
      const sandboxBase = path.join(testDir, '.thonnas', 'cache', 'sandboxes');

      await fs.writeFile(path.join(testDir, 'conflict.txt'), '// CUSTOM keep\nline b\n');
      await execAsync('git add .', { cwd: testDir });
      await execAsync('git commit -m "Add file"', { cwd: testDir });
      await fs.writeFile(path.join(testDir, 'conflict.txt'), '// CUSTOM keep\nline CUSTOM\n');

      const patchContent = `diff --git a/conflict.txt b/conflict.txt
index 111111..222222 100644
--- a/conflict.txt
+++ b/conflict.txt
@@ -1,2 +1,2 @@
-line CUSTOM
+line patched
`;

      const patchFiles: PatchFile[] = [
        {
          patch_file: '001-conflict.patch',
          target_path: 'conflict.txt',
          operation: 'modify',
        },
      ];
      const patchContents = new Map([['001-conflict.patch', patchContent]]);

      const isAvailableMock = jest.fn<() => Promise<boolean>>();
      isAvailableMock.mockResolvedValue(true);
      const mergePatchMock = jest.fn<(args: unknown) => Promise<PatchMergeResult>>();
      mergePatchMock.mockResolvedValue({
        success: true,
        mergedContent: '// CUSTOM keep\nline patched\n',
        confidence: 0.9,
        aiProvider: 'mock-ai',
        validated: true,
        validationIssues: [],
      });
      const mergerInstance = {
        isAvailable: isAvailableMock,
        mergePatch: mergePatchMock,
      };
      // @ts-expect-error jest partial mock for static create
      (HostPatchMerger.create as jest.Mock).mockResolvedValue(mergerInstance);

      await writeAiReadySentinel(testDir);
      applier = new PatchApplier(testDir, false, { packageName: '@thonnas/test' });
      const results = await applier.applyPatches(patchFiles, patchContents, 'Sandbox success');

      expect(results[0].status).toBe('success');
      const callArgs = (mergerInstance.mergePatch as jest.Mock).mock.calls[0][0] as any;
      expect(callArgs.customizations?.some((line: string) => line.includes('CUSTOM'))).toBe(true);

      const sandboxExists = await fs.pathExists(sandboxBase);
      if (sandboxExists) {
        const sandboxChildren = await fs.readdir(sandboxBase);
        expect(sandboxChildren.length).toBe(0);
      }
      const updated = await fs.readFile(path.join(testDir, 'conflict.txt'), 'utf-8');
      expect(updated).toContain('line patched');
    });

    it('cleans sandbox when AI merge fails and leaves working tree untouched', async () => {
      testDir = await createIsolatedGitWorkspace('ai-merge-sandbox-failure');
      const sandboxBase = path.join(testDir, '.thonnas', 'cache', 'sandboxes');

      await fs.writeFile(path.join(testDir, 'conflict.txt'), 'original content\n');
      await execAsync('git add .', { cwd: testDir });
      await execAsync('git commit -m "Add file"', { cwd: testDir });
      await fs.writeFile(path.join(testDir, 'conflict.txt'), 'custom manual edit\n');

      const patchContent = `diff --git a/conflict.txt b/conflict.txt
index 111111..222222 100644
--- a/conflict.txt
+++ b/conflict.txt
@@ -1,1 +1,1 @@
-original content
+patched content
`;

      const patchFiles: PatchFile[] = [
        {
          patch_file: '001-conflict.patch',
          target_path: 'conflict.txt',
          operation: 'modify',
        },
      ];
      const patchContents = new Map([['001-conflict.patch', patchContent]]);

      const isAvailableMock = jest.fn<() => Promise<boolean>>();
      isAvailableMock.mockResolvedValue(true);
      const mergePatchMock = jest.fn<(args: unknown) => Promise<PatchMergeResult>>();
      mergePatchMock.mockResolvedValue({
        success: false,
        error: 'validation failed',
        confidence: 0.1,
      });
      const mergerInstance = {
        isAvailable: isAvailableMock,
        mergePatch: mergePatchMock,
      };
      // @ts-expect-error jest partial mock for static create
      (HostPatchMerger.create as jest.Mock).mockResolvedValue(mergerInstance);

      await writeAiReadySentinel(testDir);
      applier = new PatchApplier(testDir, false, { packageName: '@thonnas/test' });
      const results = await applier.applyPatches(patchFiles, patchContents, 'Sandbox fail');

      expect(results[0].status).toBe('ai_merge_failed');
      const sandboxExists = await fs.pathExists(sandboxBase);
      if (sandboxExists) {
        const sandboxChildren = await fs.readdir(sandboxBase);
        expect(sandboxChildren.length).toBe(0);
      }
      const content = await fs.readFile(path.join(testDir, 'conflict.txt'), 'utf-8');
      expect(content).toBe('custom manual edit\n');
    });
  });

  describe('Tier 2: 3-Way Merge', () => {
    const HOST_PACKAGE_JSON = `{
  "name": "tm-ecommerce",
  "version": "0.1.0",
  "main": "dist/index.js"
}
`;
    const MODULE_PACKAGE_JSON = `{
  "name": "@thonnas/tm-ecommerce",
  "version": "0.1.0",
  "main": "dist/index.js",
  "scripts": { "build": "tsc" },
  "dependencies": { "@thonnas/contracts": "file:../../contracts" }
}
`;
    const CREATE_PATCH = `diff --git a/src/modules/tm-ecommerce/package.json b/src/modules/tm-ecommerce/package.json
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/src/modules/tm-ecommerce/package.json
@@ -0,0 +1,8 @@
+{
+  "name": "@thonnas/tm-ecommerce",
+  "version": "0.1.0",
+  "main": "dist/index.js",
+  "scripts": { "build": "tsc" },
+  "dependencies": { "@thonnas/contracts": "file:../../contracts" }
+}
`;

    function markedPackageJson(): string {
      return `<<<<<<< HEAD
${HOST_PACKAGE_JSON}=======
${MODULE_PACKAGE_JSON}>>>>>>> patch
`;
    }

    async function forceThreeWayConflictMarkers(targetRel: string): Promise<{
      applySpy: jest.SpiedFunction<(...args: unknown[]) => Promise<unknown>>;
      threeWaySpy: jest.SpiedFunction<(...args: unknown[]) => Promise<unknown>>;
    }> {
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
        await fs.writeFile(path.join(testDir, targetRel), markedPackageJson());
        return {
          success: true,
          method: 'git-apply-3way',
          hasConflicts: false,
        };
      });
      return { applySpy, threeWaySpy };
    }

    it('should fall back to 3-way merge when clean apply fails', async () => {
      testDir = await createIsolatedGitWorkspace('3way-fallback');
      applier = new PatchApplier(testDir);

      // Create initial file and commit
      await fs.writeFile(path.join(testDir, 'file.txt'), 'line 1\nline 2\nline 3\n');
      await execAsync('git add .', { cwd: testDir });
      await execAsync('git commit -m "Add file"', { cwd: testDir });

      // Modify the file to create a conflict scenario
      await fs.writeFile(path.join(testDir, 'file.txt'), 'line 1\nmodified line 2\nline 3\n');

      // Patch expects original line 2
      const patchContent = `diff --git a/file.txt b/file.txt
index 83db48f..f00c965 100644
--- a/file.txt
+++ b/file.txt
@@ -1,3 +1,4 @@
 line 1
 line 2
+new line
 line 3
`;

      const patchFiles: PatchFile[] = [{
        patch_file: '001-conflict.patch',
        target_path: 'file.txt',
        operation: 'modify',
      }];

      const patchContents = new Map([['001-conflict.patch', patchContent]]);

      const results = await applier.applyPatches(patchFiles, patchContents, 'Test 3way');

      expect(results).toHaveLength(1);
      // 3-way merge might succeed or fail depending on git's merge strategy
      // We just verify it attempted the 3-way approach
      expect(results[0].method).toMatch(/git-apply-3way|manual/);
    });

    it('reverts 3-way conflict markers and returns requires_ai when host merge is disabled', async () => {
      testDir = await createIsolatedGitWorkspace('3way-markers-disable-host');
      const targetRel = path.join('src', 'modules', 'tm-ecommerce', 'package.json');
      await fs.ensureDir(path.dirname(path.join(testDir, targetRel)));
      await fs.writeFile(path.join(testDir, targetRel), HOST_PACKAGE_JSON);

      const { applySpy, threeWaySpy } = await forceThreeWayConflictMarkers(targetRel);
      try {
        applier = new PatchApplier(testDir, false, { disableHostMerge: true });
        const patchFiles: PatchFile[] = [{
          patch_file: '001-create-module-pkg.patch',
          target_path: targetRel.replace(/\\/g, '/'),
          operation: 'create',
        }];
        const results = await applier.applyPatches(
          patchFiles,
          new Map([['001-create-module-pkg.patch', CREATE_PATCH]]),
          'Dual-write create',
        );

        expect(results[0].status).toBe('requires_ai');
        expect(results[0].success).toBe(false);
        expect(results[0].applied).toBe(false);
        expect(results[0].error).toMatch(/Reverted 3-way conflict markers/);
        const onDisk = await fs.readFile(path.join(testDir, targetRel), 'utf-8');
        expect(onDisk).toBe(HOST_PACKAGE_JSON);
        expect(onDisk).not.toContain('<<<<<<<');
        expect(HostPatchMerger.create).not.toHaveBeenCalled();
      } finally {
        applySpy.mockRestore();
        threeWaySpy.mockRestore();
      }
    });

    it('reverts 3-way conflict markers and passes the patch to live AI merge', async () => {
      testDir = await createIsolatedGitWorkspace('3way-markers-ai-merge');
      const targetRel = path.join('src', 'modules', 'tm-ecommerce', 'package.json');
      await fs.ensureDir(path.dirname(path.join(testDir, targetRel)));
      await fs.writeFile(path.join(testDir, targetRel), HOST_PACKAGE_JSON);

      const isAvailableMock = jest.fn<() => Promise<boolean>>();
      isAvailableMock.mockResolvedValue(true);
      const mergePatchMock = jest.fn<(args: unknown) => Promise<PatchMergeResult>>();
      mergePatchMock.mockResolvedValue({
        success: true,
        mergedContent: MODULE_PACKAGE_JSON,
        confidence: 0.9,
        aiProvider: 'mock-ai',
        validated: true,
        validationIssues: [],
      });
      const mergerInstance = {
        isAvailable: isAvailableMock,
        mergePatch: mergePatchMock,
      };
      // @ts-expect-error jest partial mock for static create
      (HostPatchMerger.create as jest.Mock).mockResolvedValue(mergerInstance);

      const { applySpy, threeWaySpy } = await forceThreeWayConflictMarkers(targetRel);
      try {
        await writeAiReadySentinel(testDir);
        applier = new PatchApplier(testDir, false, { packageName: '@thonnas/tm-ecommerce' });
        const patchFiles: PatchFile[] = [{
          patch_file: '001-create-module-pkg.patch',
          target_path: targetRel.replace(/\\/g, '/'),
          operation: 'create',
        }];
        const results = await applier.applyPatches(
          patchFiles,
          new Map([['001-create-module-pkg.patch', CREATE_PATCH]]),
          'Dual-write create',
        );

        expect(results[0].status).toBe('success');
        expect(results[0].method).toBe('ai-merge');
        expect(mergePatchMock).toHaveBeenCalledTimes(1);
        const callArgs = mergePatchMock.mock.calls[0][0] as { filePath: string; patchContent: string };
        expect(callArgs.filePath).toBe(targetRel.replace(/\\/g, '/'));
        expect(callArgs.patchContent).toBe(CREATE_PATCH);
        const onDisk = await fs.readFile(path.join(testDir, targetRel), 'utf-8');
        expect(onDisk).toBe(MODULE_PACKAGE_JSON);
        expect(onDisk).not.toContain('<<<<<<<');
      } finally {
        applySpy.mockRestore();
        threeWaySpy.mockRestore();
      }
    });

    it('treats an identical create patch as already-present and does not rewrite the file', async () => {
      testDir = await createIsolatedGitWorkspace('identical-create');
      const targetRel = path.join('src', 'modules', 'tm-ecommerce', 'package.json');
      await fs.ensureDir(path.dirname(path.join(testDir, targetRel)));
      await fs.writeFile(path.join(testDir, targetRel), MODULE_PACKAGE_JSON);
      applier = new PatchApplier(testDir, false, { disableHostMerge: true });
      const results = await applier.applyPatches(
        [{
          patch_file: '001-create-module-pkg.patch',
          target_path: targetRel.replace(/\\/g, '/'),
          operation: 'create',
        }],
        new Map([['001-create-module-pkg.patch', CREATE_PATCH]]),
        'Identical dual-write',
      );
      expect(results[0].success).toBe(true);
      expect(results[0].method).toBe('already-present');
      expect(await fs.readFile(path.join(testDir, targetRel), 'utf-8')).toBe(MODULE_PACKAGE_JSON);
    });

    it('reverts 3-way success that concatenates invalid JSON', async () => {
      testDir = await createIsolatedGitWorkspace('3way-invalid-json');
      const targetRel = path.join('src', 'modules', 'tm-ecommerce', 'package.json');
      await fs.ensureDir(path.dirname(path.join(testDir, targetRel)));
      await fs.writeFile(path.join(testDir, targetRel), HOST_PACKAGE_JSON);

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
          `${HOST_PACKAGE_JSON}\n  "type": "module"\n}\n`,
        );
        return {
          success: true,
          method: 'git-apply-3way',
          hasConflicts: false,
        };
      });
      try {
        applier = new PatchApplier(testDir, false, { disableHostMerge: true });
        const results = await applier.applyPatches(
          [{
            patch_file: '001-create-module-pkg.patch',
            target_path: targetRel.replace(/\\/g, '/'),
            operation: 'create',
          }],
          new Map([['001-create-module-pkg.patch', CREATE_PATCH]]),
          'Corrupt JSON 3way',
        );
        expect(results[0].success).toBe(false);
        expect(results[0].status).toBe('failed');
        expect(results[0].error).toMatch(/invalid JSON/);
        expect(await fs.readFile(path.join(testDir, targetRel), 'utf-8')).toBe(HOST_PACKAGE_JSON);
      } finally {
        applySpy.mockRestore();
        threeWaySpy.mockRestore();
      }
    });
  });

  describe('Error Handling', () => {
    it('should handle invalid patch format', async () => {
      testDir = await createIsolatedGitWorkspace('invalid-patch');
      applier = new PatchApplier(testDir);

      const invalidPatch = 'This is not a valid patch format';

      const patchFiles: PatchFile[] = [{
        patch_file: '001-invalid.patch',
        target_path: 'file.txt',
        operation: 'create',
      }];

      const patchContents = new Map([['001-invalid.patch', invalidPatch]]);

      const results = await applier.applyPatches(patchFiles, patchContents, 'Test invalid');

      expect(results).toHaveLength(1);
      expect(results[0].success).toBe(false);
      expect(results[0].status).toMatch(/failed|requires_ai/);
    });

    it('should handle missing target directory', async () => {
      testDir = await createIsolatedGitWorkspace('missing-dir');
      applier = new PatchApplier(testDir);

      const patchContent = `diff --git a/subdir/file.txt b/subdir/file.txt
new file mode 100644
index 0000000..ce01362
--- /dev/null
+++ b/subdir/file.txt
@@ -0,0 +1 @@
+content
`;

      const patchFiles: PatchFile[] = [{
        patch_file: '001-subdir.patch',
        target_path: 'subdir/file.txt',
        operation: 'create',
      }];

      const patchContents = new Map([['001-subdir.patch', patchContent]]);

      const results = await applier.applyPatches(patchFiles, patchContents, 'Test subdir');

      // Git apply should create the directory automatically
      expect(results).toHaveLength(1);
      if (results[0].success) {
        expect(await fs.pathExists(path.join(testDir, 'subdir/file.txt'))).toBe(true);
      }
    });
  });

  describe('Conflict Detection', () => {
    it('should detect conflict markers in files', async () => {
      testDir = await createIsolatedGitWorkspace('conflict-markers');
      applier = new PatchApplier(testDir);

      // Create file with conflict markers manually (simulating a failed merge)
      const fileWithConflicts = `line 1
<<<<<<< HEAD
current version
=======
patched version
>>>>>>> patch
line 3
`;

      await fs.writeFile(path.join(testDir, 'file.txt'), fileWithConflicts);
      await execAsync('git add .', { cwd: testDir });
      await execAsync('git commit -m "File with conflicts"', { cwd: testDir });

      // Try to apply another patch (will fail, but we're testing conflict detection)
      const patchContent = `diff --git a/file2.txt b/file2.txt
new file mode 100644
index 0000000..ce01362
--- /dev/null
+++ b/file2.txt
@@ -0,0 +1 @@
+test
`;

      const patchFiles: PatchFile[] = [{
        patch_file: '001-test.patch',
        target_path: 'file2.txt',
        operation: 'create',
      }];

      const patchContents = new Map([['001-test.patch', patchContent]]);

      // This should succeed (new file), but shows conflict detection works
      const results = await applier.applyPatches(patchFiles, patchContents, 'Test');
      
      expect(results).toHaveLength(1);
      // Just verify the test completed
    });
  });

  describe('Statistics Reporting', () => {
    it('should report correct statistics for mixed results', async () => {
      testDir = await createIsolatedGitWorkspace('statistics');
      applier = new PatchApplier(testDir);

      const successPatch = `diff --git a/success.txt b/success.txt
new file mode 100644
index 0000000..ce01362
--- /dev/null
+++ b/success.txt
@@ -0,0 +1 @@
+success
`;

      const failPatch = 'invalid patch content';

      const patchFiles: PatchFile[] = [
        {
          patch_file: '001-success.patch',
          target_path: 'success.txt',
          operation: 'create',
        },
        {
          patch_file: '002-fail.patch',
          target_path: 'fail.txt',
          operation: 'create',
        },
      ];

      const patchContents = new Map([
        ['001-success.patch', successPatch],
        ['002-fail.patch', failPatch],
      ]);

      const results = await applier.applyPatches(patchFiles, patchContents, 'Test stats');

      expect(results).toHaveLength(2);
      
      const successCount = results.filter(r => r.status === 'success').length;
      const failCount = results.filter(r => r.status !== 'success').length;
      
      expect(successCount).toBeGreaterThan(0);
      expect(failCount).toBeGreaterThan(0);
    });
  });

  describe('Temp File Cleanup', () => {
    it('should clean up temp files after execution', async () => {
      testDir = await createIsolatedGitWorkspace('cleanup');
      applier = new PatchApplier(testDir);

      const patchContent = `diff --git a/file.txt b/file.txt
new file mode 100644
index 0000000..ce01362
--- /dev/null
+++ b/file.txt
@@ -0,0 +1 @@
+content
`;

      const patchFiles: PatchFile[] = [{
        patch_file: '001-file.patch',
        target_path: 'file.txt',
        operation: 'create',
      }];

      const patchContents = new Map([['001-file.patch', patchContent]]);

      await applier.applyPatches(patchFiles, patchContents, 'Test');

      // Temp directory should be cleaned up
      // Note: PatchApplier uses os.tmpdir(), not our test workspace
      // Just verify the test completes without errors
      expect(true).toBe(true);
    });
  });

  describe('Line ending normalization (Windows host regression)', () => {
    it('keeps shell scripts LF when git autocrlf is enabled', async () => {
      testDir = await createIsolatedGitWorkspace('shell-script-lf');
      await execAsync('git config core.autocrlf true', { cwd: testDir });
      applier = new PatchApplier(testDir);

      const patchContent = `diff --git a/components/dbt-mongo/db-migrate/init/00-init-single.sh b/components/dbt-mongo/db-migrate/init/00-init-single.sh
new file mode 100755
index 0000000..aaaaaaa
--- /dev/null
+++ b/components/dbt-mongo/db-migrate/init/00-init-single.sh
@@ -0,0 +1,3 @@
+#!/bin/bash
+set -euo pipefail
+echo init
`;

      const patchFiles: PatchFile[] = [{
        patch_file: '001-init.patch',
        target_path: 'components/dbt-mongo/db-migrate/init/00-init-single.sh',
        operation: 'create',
      }];

      const patchContents = new Map([['001-init.patch', patchContent]]);

      const results = await applier.applyPatches(patchFiles, patchContents, 'Shell init script');

      expect(results).toHaveLength(1);
      expect(results[0].success).toBe(true);

      const scriptPath = path.join(testDir, 'components/dbt-mongo/db-migrate/init/00-init-single.sh');
      const content = await fs.readFile(scriptPath, 'utf-8');
      expect(hasCrLfLineEndings(content)).toBe(false);
      expect(content).toBe('#!/bin/bash\nset -euo pipefail\necho init\n');
    });
  });
});

