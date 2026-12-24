/// <reference types="jest" />
/**
 * Unit tests for the install inline-merge helper: prompt/TASKS emission,
 * provider-spec detection, and the inline-deferred result predicate.
 */

import { describe, it, expect, afterEach } from '@jest/globals';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs-extra';
import {
  isInlineAiProviderSpec,
  isInlineDeferredResult,
  INLINE_MERGE_DEFERRED_ERROR_PREFIX,
  INLINE_INSTALL_MERGE_BUNDLE_DIR,
  getInlineMergeArtifactNames,
  writeInlineMergePromptArtifact,
} from '../install-inline-merge';

describe('install-inline-merge', () => {
  let tmp: string | undefined;

  afterEach(async () => {
    if (tmp && (await fs.pathExists(tmp))) await fs.remove(tmp);
    tmp = undefined;
  });

  describe('isInlineAiProviderSpec', () => {
    it('detects inline case-insensitively and ignores other providers', () => {
      expect(isInlineAiProviderSpec('inline')).toBe(true);
      expect(isInlineAiProviderSpec('  INLINE ')).toBe(true);
      expect(isInlineAiProviderSpec('Inline')).toBe(true);
      expect(isInlineAiProviderSpec('cursor')).toBe(false);
      expect(isInlineAiProviderSpec('ollama-codellama:7b')).toBe(false);
      expect(isInlineAiProviderSpec(undefined)).toBe(false);
    });
  });

  describe('isInlineDeferredResult', () => {
    it('matches only requires_ai results carrying the deferred marker', () => {
      expect(
        isInlineDeferredResult({ status: 'requires_ai', error: `${INLINE_MERGE_DEFERRED_ERROR_PREFIX}: x` }),
      ).toBe(true);
      expect(isInlineDeferredResult({ status: 'requires_ai', error: 'genuine failure' })).toBe(false);
      expect(isInlineDeferredResult({ status: 'requires_ai' })).toBe(false);
      expect(
        isInlineDeferredResult({ status: 'failed', error: `${INLINE_MERGE_DEFERRED_ERROR_PREFIX}: x` }),
      ).toBe(false);
    });
  });

  describe('getInlineMergeArtifactNames', () => {
    it('produces stable zero-padded slugs from the target path', () => {
      const { slug, promptFileName } = getInlineMergeArtifactNames('src/app/app.module.ts', 3);
      expect(slug).toBe('03_src__app__app.module.ts');
      expect(promptFileName).toBe('03_src__app__app.module.ts.md');
    });
  });

  describe('writeInlineMergePromptArtifact', () => {
    it('writes a prompt + TASKS.md and appends one row per call', async () => {
      tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'inline-merge-helper-'));

      const first = await writeInlineMergePromptArtifact({
        projectRoot: tmp,
        targetPath: 'src/app/app.module.ts',
        currentFileContent: 'export const A = 1;\n',
        patchContent: '@@ -1 +1 @@\n-export const A = 1;\n+export const A = 2;\n',
        packageName: '@thonnas/tm-user',
        componentName: 'api-nest',
        intent: 'wire tm-user',
        promptIndex: 1,
      });

      const bundle = path.join(tmp, INLINE_INSTALL_MERGE_BUNDLE_DIR);
      expect(first.tasksPath).toBe(path.join(bundle, 'TASKS.md'));
      expect(await fs.pathExists(first.promptPath)).toBe(true);

      const promptBody = await fs.readFile(first.promptPath, 'utf-8');
      expect(promptBody).toContain('src/app/app.module.ts');
      expect(promptBody).toContain('@thonnas/tm-user');
      expect(promptBody).toContain('export const A = 2;');
      expect(promptBody).toContain('export const A = 1;');
      expect(promptBody).toContain('wire tm-user');

      const second = await writeInlineMergePromptArtifact({
        projectRoot: tmp,
        targetPath: 'src/main.ts',
        currentFileContent: 'bootstrap();\n',
        patchContent: '@@ -1 +1 @@\n-bootstrap();\n+bootstrap2();\n',
        packageName: '@thonnas/tm-user',
        componentName: 'api-nest',
        promptIndex: 2,
      });
      expect(second.tasksPath).toBe(first.tasksPath);

      const tasks = await fs.readFile(first.tasksPath, 'utf-8');
      const rows = tasks.split('\n').filter((l) => l.startsWith('- [ ]'));
      expect(rows).toHaveLength(2);
      expect(rows[0]).toContain('src/app/app.module.ts');
      expect(rows[1]).toContain('src/main.ts');
    });
  });
});

