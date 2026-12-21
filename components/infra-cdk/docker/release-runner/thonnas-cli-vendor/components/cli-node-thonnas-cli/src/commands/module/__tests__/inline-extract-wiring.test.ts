/**
 * Inline module extract wiring bundle (prompts + TASKS.md)
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import {
  INLINE_COMPONENT_BUILD_BUNDLE_DIR,
  INLINE_COMPONENT_BUILD_BUNDLE_REL_POSIX,
  INLINE_COMPONENT_EXTRACT_BUNDLE_DIR,
  INLINE_COMPONENT_EXTRACT_BUNDLE_REL_POSIX,
  INLINE_EXTRACT_BUNDLE_DIR,
  INLINE_EXTRACT_BUNDLE_REL_POSIX,
  INLINE_MODULE_BUILD_BUNDLE_DIR,
  INLINE_MODULE_BUILD_BUNDLE_REL_POSIX,
  isInlineAiProviderSpec,
  writeInlineComponentBuildModuleRemovalArtifact,
  writeInlineComponentExtractPromptArtifact,
  writeInlineModuleBuildWiringPromptArtifact,
  writeInlineWiringPromptArtifact,
} from '../inline-extract-wiring';
import type { ModuleReferencingFileEntry } from '../../../lib/discovery';

describe('inline-extract-wiring', () => {
  it('detects inline provider spec case-insensitively', () => {
    expect(isInlineAiProviderSpec('inline')).toBe(true);
    expect(isInlineAiProviderSpec(' INLINE ')).toBe(true);
    expect(isInlineAiProviderSpec(undefined)).toBe(false);
    expect(isInlineAiProviderSpec('mock')).toBe(false);
  });

  it('writes TASKS.md and one prompt file', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-inline-extract-'));
    const ref: ModuleReferencingFileEntry = {
      path: path.join(tmp, 'app.module.ts'),
      componentName: 'api-nest',
      relativePath: 'src/app.module.ts',
      isRoot: false,
    };
    await fs.writeFile(ref.path, 'import { X } from "./m";', 'utf8');

    await writeInlineWiringPromptArtifact({
      extractTempDir: tmp,
      moduleName: 'tm-demo',
      ref,
      baselineContent: 'baseline',
      workspaceWiringContent: 'workspace',
      keepModules: ['tm-demo', 'tm-notification'],
      removeModules: ['tm-error-reporting', 'tm-demo-count'],
      pkgName: '@thonnas/api-nest',
      pkgVersion: '1.0.0',
      language: 'typescript',
      promptIndex: 1,
    });

    expect(INLINE_EXTRACT_BUNDLE_REL_POSIX).toBe('.thonnas/tmp/module-extract-inline');
    const tasksPath = path.join(tmp, INLINE_EXTRACT_BUNDLE_DIR, 'TASKS.md');
    const promptsDir = path.join(tmp, INLINE_EXTRACT_BUNDLE_DIR, 'prompts');
    expect(await fs.pathExists(tasksPath)).toBe(true);
    const prompts = await fs.readdir(promptsDir);
    expect(prompts.length).toBe(1);
    const taskBody = await fs.readFile(tasksPath, 'utf8');
    expect(taskBody).toContain('tm-demo');
    expect(taskBody).toContain('- [ ]');
    expect(taskBody).toContain('api-nest');
    const promptBody = await fs.readFile(path.join(promptsDir, prompts[0]), 'utf8');
    expect(promptBody).toContain('baseline');
    expect(promptBody).toContain('workspace');
    expect(promptBody).toContain('Keep modules');
    expect(promptBody).toContain('tm-notification');
    expect(promptBody).toContain('tm-error-reporting');
    expect(promptBody).toContain('Do not copy the whole workspace file');
    await fs.remove(tmp);
  });

  it('writes component-extract TASKS.md and prompt with module list', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-inline-component-extract-'));
    const ref: ModuleReferencingFileEntry = {
      path: path.join(tmp, 'src', 'app.module.ts'),
      componentName: 'api-nest',
      relativePath: 'src/app.module.ts',
      isRoot: false,
    };

    await writeInlineComponentExtractPromptArtifact({
      extractTempDir: tmp,
      componentKey: 'api-nest',
      moduleShortNames: ['tm-auth', 'tm-demo'],
      ref,
      fileContent: 'import { AuthModule } from "./auth";',
      pkgName: '@thonnas/api-nest',
      language: 'typescript',
      promptIndex: 1,
    });

    expect(INLINE_COMPONENT_EXTRACT_BUNDLE_REL_POSIX).toBe('.thonnas/tmp/component-extract-inline');
    const tasksPath = path.join(tmp, INLINE_COMPONENT_EXTRACT_BUNDLE_DIR, 'TASKS.md');
    const promptsDir = path.join(tmp, INLINE_COMPONENT_EXTRACT_BUNDLE_DIR, 'prompts');
    expect(await fs.pathExists(tasksPath)).toBe(true);
    const prompts = await fs.readdir(promptsDir);
    expect(prompts.length).toBe(1);
    const taskBody = await fs.readFile(tasksPath, 'utf8');
    expect(taskBody).toContain('api-nest');
    expect(taskBody).toContain('tm-auth');
    expect(taskBody).toContain('- [ ]');
    expect(taskBody).toContain('src/app.module.ts');
    const promptBody = await fs.readFile(path.join(promptsDir, prompts[0]), 'utf8');
    expect(promptBody).toContain('import { AuthModule }');
    expect(promptBody).toContain('tm-demo');
    await fs.remove(tmp);
  });

  it('writes module-build inline TASKS + prompt', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-inline-module-build-'));
    const ref: ModuleReferencingFileEntry = {
      path: path.join(tmp, 'components', 'api-nest', 'src', 'app.module.ts'),
      componentName: 'api-nest',
      relativePath: 'src/app.module.ts',
      isRoot: false,
    };

    await writeInlineModuleBuildWiringPromptArtifact({
      projectRoot: tmp,
      moduleName: 'tm-health',
      ref,
      fileContent: 'import { HealthModule } from "./health";',
      language: 'typescript',
      promptIndex: 1,
    });

    expect(INLINE_MODULE_BUILD_BUNDLE_REL_POSIX).toBe('.thonnas/tmp/module-build-inline');
    const tasksPath = path.join(tmp, INLINE_MODULE_BUILD_BUNDLE_DIR, 'TASKS.md');
    expect(await fs.pathExists(tasksPath)).toBe(true);
    const taskBody = await fs.readFile(tasksPath, 'utf8');
    expect(taskBody).toContain('tm-health');
    expect(taskBody).toContain('api-nest');
    expect(taskBody).toContain('results/');
    expect(taskBody).toContain('Do **not** modify tracked source files');
    const promptPath = path.join(tmp, INLINE_MODULE_BUILD_BUNDLE_DIR, 'prompts');
    const prompts = await fs.readdir(promptPath);
    const promptBody = await fs.readFile(path.join(promptPath, prompts[0]), 'utf8');
    expect(promptBody).toContain('install-time patch');
    expect(promptBody).toContain('Registry baseline (install preimage)');
    expect(promptBody).toContain('Module repo target (install postimage)');
    expect(promptBody).toContain('Do **not** apply this patch to the module repo working tree');
    expect(promptBody).not.toContain('apply it in your module repo');
    await fs.remove(tmp);
  });

  it('writes component-build inline TASKS + prompt', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-inline-component-build-'));

    await writeInlineComponentBuildModuleRemovalArtifact({
      componentPath: tmp,
      componentKey: 'api-nest',
      plan: {
        wiringFilePath: path.join(tmp, 'src', 'app.module.ts'),
        wiringRelativePath: 'src/app.module.ts',
        tmModules: ['tm-health'],
        packageName: '@thonnas/api-nest',
      },
      fileContent: 'imports here',
      language: 'typescript',
    });

    expect(INLINE_COMPONENT_BUILD_BUNDLE_REL_POSIX).toBe('.thonnas/tmp/component-build-inline');
    const tasksPath = path.join(tmp, INLINE_COMPONENT_BUILD_BUNDLE_DIR, 'TASKS.md');
    expect(await fs.pathExists(tasksPath)).toBe(true);
    const taskBody = await fs.readFile(tasksPath, 'utf8');
    expect(taskBody).toContain('tm-health');
    expect(taskBody).toContain('@thonnas/api-nest');
    await fs.remove(tmp);
  });
});

