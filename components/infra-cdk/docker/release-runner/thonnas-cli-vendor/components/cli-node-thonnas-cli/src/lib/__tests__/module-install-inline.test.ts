/// <reference types="jest" />
/**
 * Unit tests for the module-install inline merge helper (P10d): anchor-aware prompt +
 * TASKS.md emission for `requires_ai` and `conflict` reasons.
 */

import { describe, it, expect, afterEach } from '@jest/globals';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs-extra';
import {
  INLINE_MODULE_INSTALL_BUNDLE_DIR,
  getModuleInstallInlineArtifactNames,
  writeModuleInstallInlineMergeArtifact,
} from '../module-install-inline';

describe('module-install-inline', () => {
  let tmp: string | undefined;

  afterEach(async () => {
    if (tmp && (await fs.pathExists(tmp))) await fs.remove(tmp);
    tmp = undefined;
  });

  it('derives stable artifact names', () => {
    const { slug, promptFileName } = getModuleInstallInlineArtifactNames(
      'components/api-nest/src/app.module.ts',
      2,
    );
    expect(slug).toBe('02_components__api-nest__src__app.module.ts');
    expect(promptFileName).toBe('02_components__api-nest__src__app.module.ts.md');
  });

  it('writes an anchor-aware requires_ai prompt + TASKS row', async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mi-inline-'));

    const { tasksPath, promptPath } = await writeModuleInstallInlineMergeArtifact({
      projectRoot: tmp,
      targetPath: 'components/api-nest/src/app.module.ts',
      currentFileContent: 'export class AppModule {}\n',
      patchContent: '@@ -1 +1,2 @@\n+import x\n export class AppModule {}\n',
      reason: 'requires_ai',
      moduleName: 'tm-user',
      componentName: 'api-nest',
      packageName: '@thonnas/tm-user',
      language: 'typescript',
      strategy: 'auth.user',
      promptIndex: 1,
    });

    expect(tasksPath).toBe(path.join(tmp, INLINE_MODULE_INSTALL_BUNDLE_DIR, 'TASKS.md'));
    const prompt = await fs.readFile(promptPath, 'utf8');
    expect(prompt).toContain('tm-user');
    expect(prompt).toContain('api-nest');
    expect(prompt).toContain('auth.user');
    expect(prompt).toContain('anchor-first');
    // @intent Prompt must degrade gracefully when no anchor exists
    expect(prompt).toContain('No anchor anywhere (fallback)');
    expect(prompt).toContain('they are optional');
    expect(prompt).toContain('// @intent [tm-user] wire tm-user');
    expect(prompt).toContain('export class AppModule {}');
    expect(prompt).toContain('+import x');

    const tasks = await fs.readFile(tasksPath, 'utf8');
    expect(tasks).toContain('app.module.ts');
    expect(tasks).toContain('tm-user → api-nest');
  });

  it('marks conflict reason and appends multiple rows', async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mi-inline-'));

    await writeModuleInstallInlineMergeArtifact({
      projectRoot: tmp,
      targetPath: 'internal/app/modules.go',
      currentFileContent: '<<<<<<< ours\nA\n=======\nB\n>>>>>>> theirs\n',
      patchContent: '@@ -1 +1 @@\n-A\n+B\n',
      reason: 'conflict',
      moduleName: 'tm-health',
      componentName: 'api-go',
      packageName: '@thonnas/tm-health',
      language: 'go',
      promptIndex: 1,
    });
    const second = await writeModuleInstallInlineMergeArtifact({
      projectRoot: tmp,
      targetPath: 'internal/app/wire.go',
      currentFileContent: 'package app\n',
      patchContent: '@@ -1 +1,2 @@\n+x\n package app\n',
      reason: 'requires_ai',
      moduleName: 'tm-health',
      componentName: 'api-go',
      packageName: '@thonnas/tm-health',
      language: 'go',
      promptIndex: 2,
    });

    const firstPrompt = await fs.readFile(
      path.join(tmp, INLINE_MODULE_INSTALL_BUNDLE_DIR, 'prompts', '01_internal__app__modules.go.md'),
      'utf8',
    );
    expect(firstPrompt).toContain('conflict markers');
    expect(firstPrompt).toContain('// @intent [tm-health] wire tm-health');

    const tasks = await fs.readFile(second.tasksPath, 'utf8');
    const rows = tasks.split('\n').filter((l) => l.startsWith('- [ ]'));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('modules.go');
    expect(rows[1]).toContain('wire.go');
  });
});

