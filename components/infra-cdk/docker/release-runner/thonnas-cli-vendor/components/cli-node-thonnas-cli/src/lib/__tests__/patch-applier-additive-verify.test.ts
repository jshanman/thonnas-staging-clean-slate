/// <reference types="jest" />
/**
 * Integration: verify after additive-context — pass, fail non-wiring, wiring escalate.
 */

import { describe, it, expect, afterEach, jest, beforeEach } from '@jest/globals';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs-extra';
import { exec } from 'child_process';
import { promisify } from 'util';
import { PatchApplier } from '../patch-applier';
import { PatchFile } from '../types/patch';
import * as additiveVerify from '../additive-context-verify';

const execAsync = promisify(exec);
const FIXTURES = path.join(__dirname, 'fixtures', 'ai-provider-host');
const MOCK_LIB = path.join(FIXTURES, 'mock-lib');

const ADDITIVE_PATCH = `diff --git a/components/api-nest/src/app.module.ts b/components/api-nest/src/app.module.ts
index 1111111..2222222 100644
--- a/components/api-nest/src/app.module.ts
+++ b/components/api-nest/src/app.module.ts
@@ -1,6 +1,7 @@
 import { Module } from '@nestjs/common';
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

describe('PatchApplier additive-context verify', () => {
  let testDir: string;
  let emptyGitTemplate: string;
  let runVerifySpy: jest.SpiedFunction<typeof additiveVerify.runAdditiveContextVerify>;
  let isWiringSpy: jest.SpiedFunction<typeof additiveVerify.isAdditiveWiringTarget>;

  beforeEach(async () => {
    runVerifySpy = jest.spyOn(additiveVerify, 'runAdditiveContextVerify');
    isWiringSpy = jest.spyOn(additiveVerify, 'isAdditiveWiringTarget');
    emptyGitTemplate = await fs.mkdtemp(path.join(os.tmpdir(), 'additive-verify-template-'));
    testDir = await fs.mkdtemp(path.join(os.tmpdir(), 'additive-verify-'));
    await execAsync('git init', {
      cwd: testDir,
      env: { ...process.env, GIT_TEMPLATE_DIR: emptyGitTemplate },
    });
    await execAsync('git config user.name "Test User"', { cwd: testDir });
    await execAsync('git config user.email "test@example.com"', { cwd: testDir });

    await fs.ensureDir(path.join(testDir, 'components', 'api-nest', 'src'));
    await fs.writeFile(
      path.join(testDir, 'components', 'api-nest', 'src', 'app.module.ts'),
      `import { Module } from '@nestjs/common';
import { AppService } from './app.service';
import { ThonnasHealthModule } from './common/thonnas/health/thonnas-health.module';

@Module({
  imports: [
    ThonnasHealthModule,

    // Application modules

    // Redis Cache
    CacheModule.register({}),
  ],
})
export class AppModule {}
`,
    );
    await fs.writeJson(path.join(testDir, 'components', 'api-nest', 'thonnas-package.json'), {
      name: '@thonnas/api-nest',
      version: '1.0.0',
      thonnas: {
        package_type: 'component',
        component_type: 'api',
        wiring_file: 'src/app.module.ts',
        ai_patch_merge_verify: 'node lint.js {file}',
      },
    });
    await execAsync('git add .', { cwd: testDir });
    await execAsync('git commit -m "init"', { cwd: testDir });
    await fs.writeFile(
      path.join(testDir, 'components', 'api-nest', 'src', 'app.module.ts'),
      `import { Module } from '@nestjs/common';
import { AppService } from './app.service';
import { ThonnasHealthModule } from './common/thonnas/health/thonnas-health.module';

@Module({
  imports: [
    ThonnasHealthModule,

    // Application modules

    // Redis Cache
    CacheModule.register({}),
  ],
})
export class AppModule {}
`,
    );

    runVerifySpy.mockReset();
    isWiringSpy.mockReset();
  });

  afterEach(async () => {
    runVerifySpy.mockRestore();
    isWiringSpy.mockRestore();
    if (testDir && (await fs.pathExists(testDir))) await fs.remove(testDir);
    if (emptyGitTemplate && (await fs.pathExists(emptyGitTemplate))) await fs.remove(emptyGitTemplate);
  });

  const patchFiles: PatchFile[] = [
    {
      patch_file: '001-app-module.patch',
      target_path: 'components/api-nest/src/app.module.ts',
      operation: 'modify',
      special: 'module-wiring',
    },
  ];
  const patchContents = new Map([['001-app-module.patch', ADDITIVE_PATCH]]);

  it('attaches verify metadata when additive-context verify passes', async () => {
    runVerifySpy.mockResolvedValue({
      ok: true,
      verifyAttempts: 1,
      source: 'component',
      verifyResult: { ok: true, exitCode: 0, stdout: '', stderr: '', command: 'lint' },
    });

    const applier = new PatchApplier(testDir);
    const results = await applier.applyPatches(patchFiles, patchContents, 'wiring');

    expect(results[0].method).toBe('additive-context');
    expect(results[0].status).toBe('success');
    expect(results[0].patchMergeVerifyAttempts).toBe(1);
    expect(results[0].patchMergeVerifySource).toBe('component');
  });

  it('fails install when verify fails on non-wiring path', async () => {
    runVerifySpy.mockResolvedValue({
      ok: false,
      verifyAttempts: 1,
      source: 'component',
      verifyResult: { ok: false, exitCode: 1, stdout: 'lint err', stderr: '', command: 'lint' },
    });
    isWiringSpy.mockResolvedValue(false);

    const applier = new PatchApplier(testDir);
    const results = await applier.applyPatches(patchFiles, patchContents, 'wiring');

    expect(results[0].success).toBe(false);
    expect(results[0].status).toBe('failed');
    expect(results[0].method).toBe('additive-context');
    expect(results[0].error).toMatch(/verify-failed/);
  });

  it('escalates to AI merge when verify fails on wiring file', async () => {
    runVerifySpy.mockResolvedValue({
      ok: false,
      verifyAttempts: 1,
      source: 'component',
      verifyResult: { ok: false, exitCode: 1, stdout: 'lint err', stderr: '', command: 'lint' },
    });
    isWiringSpy.mockResolvedValue(true);

    await fs.writeFile(path.join(testDir, 'lint.js'), 'process.exit(0);\n');

    await fs.copy(MOCK_LIB, path.join(testDir, '.thonnas', 'libs', 'ai-provider-mock'));
    await fs.writeJson(path.join(testDir, '.thonnas', 'ai-ready.json'), {
      provider: 'ai-provider-mock',
      version: '0.1.0',
      ready_at: new Date().toISOString(),
    });

    const applier = new PatchApplier(testDir, false, { packageName: '@thonnas/tm-user' });
    const results = await applier.applyPatches(patchFiles, patchContents, 'wiring');

    expect(results[0].status).toBe('success');
    expect(results[0].method).toBe('ai-merge');
    expect(results[0].aiProvider).toBe('ai-provider-mock');
  });

  it('keeps add-only wiring splices when the host has no verify command', async () => {
    runVerifySpy.mockResolvedValue(undefined);
    isWiringSpy.mockResolvedValue(true);

    const wiringPath = path.join(testDir, 'components', 'api-nest', 'src', 'app.module.ts');
    await fs.writeFile(
      wiringPath,
      `import { Module } from '@nestjs/common';
import { AppService } from './app.service';
import { ThonnasHealthModule } from './common/thonnas/health/thonnas-health.module';
import { TmEventsSnsModule } from './modules/tm-events-sns/tm-events-sns.module';

@Module({
  imports: [
    ThonnasHealthModule,

    // Application modules
    TmEventsSnsModule,

    // Redis Cache
    CacheModule.register({}),
  ],
})
export class AppModule {}
`,
    );

    const applier = new PatchApplier(testDir, false, { disableHostMerge: true });
    const results = await applier.applyPatches(patchFiles, patchContents, 'wiring');

    expect(results[0].status).toBe('success');
    expect(results[0].method).toBe('additive-context');
    expect(results[0].applied).toBe(true);
    const after = await fs.readFile(wiringPath, 'utf-8');
    expect(after).toContain('UsersModule');
    expect(after).toContain('TmEventsSnsModule');
  });
});

