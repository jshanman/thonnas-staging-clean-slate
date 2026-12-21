import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs-extra';
import {
  substituteVerifyTemplate,
  resolvePatchMergeVerifyMaxRetries,
  formatVerifyFailureForMergePrompt,
  runPatchMergeVerify,
  resolveComponentPatchMergeVerify,
  resolvePatchMergeVerifyCommand,
  resolveProjectPatchMergeVerify,
} from '../patch-merge-verify';

describe('patch-merge-verify', () => {
  describe('substituteVerifyTemplate', () => {
    it('replaces {file} with the first absolute path', () => {
      const cmd = substituteVerifyTemplate('eslint {file}', ['src/app.ts'], '/proj');
      expect(cmd).toBe(`eslint ${path.join('/proj', 'src/app.ts')}`);
    });

    it('replaces {glob} with quoted absolute paths', () => {
      const cmd = substituteVerifyTemplate('lint {glob}', ['a.ts', 'b.ts'], '/proj');
      expect(cmd).toContain(JSON.stringify(path.join('/proj', 'a.ts')));
      expect(cmd).toContain(JSON.stringify(path.join('/proj', 'b.ts')));
    });
  });

  describe('resolvePatchMergeVerifyMaxRetries', () => {
    it('prefers CLI flag over env and prefs', () => {
      expect(
        resolvePatchMergeVerifyMaxRetries({
          flag: 2,
          env: { THONNAS_PATCH_MERGE_VERIFY_MAX_RETRIES: '9' },
          prefs: { ai: { patch_merge_verify_max_retries: 3 } },
        }),
      ).toBe(2);
    });

    it('falls back to env then prefs then default 5', () => {
      expect(resolvePatchMergeVerifyMaxRetries({ env: { THONNAS_PATCH_MERGE_VERIFY_MAX_RETRIES: '1' } })).toBe(1);
      expect(resolvePatchMergeVerifyMaxRetries({ prefs: { ai: { patch_merge_verify_max_retries: 4 } } })).toBe(4);
      expect(resolvePatchMergeVerifyMaxRetries({})).toBe(5);
    });
  });

  describe('formatVerifyFailureForMergePrompt', () => {
    it('includes command output and attempt metadata', () => {
      const text = formatVerifyFailureForMergePrompt(
        { ok: false, exitCode: 1, stdout: 'lint err', stderr: '', command: 'eslint /x' },
        1,
        3,
      );
      expect(text).toContain('Verify failure (attempt 1/3)');
      expect(text).toContain('lint err');
      expect(text).toContain('eslint /x');
    });
  });

  describe('runPatchMergeVerify', () => {
    it('invokes spawn seam and returns ok when exit 0', async () => {
      const result = await runPatchMergeVerify('echo ok', ['ignored.ts'], '/proj', {
        spawnCommand: async () => ({
          ok: true,
          exitCode: 0,
          stdout: 'ok',
          stderr: '',
          command: 'echo ok',
        }),
      });
      expect(result.ok).toBe(true);
    });
  });

  describe('resolveComponentPatchMergeVerify', () => {
    let root: string;

    beforeEach(async () => {
      root = await fs.mkdtemp(path.join(os.tmpdir(), 'pmv-resolve-'));
    });
    afterEach(async () => {
      await fs.remove(root);
    });

    it('reads ai_patch_merge_verify from component manifest', async () => {
      await fs.ensureDir(path.join(root, 'components', 'api-nest-mock'));
      await fs.writeJson(path.join(root, 'components', 'api-nest-mock', 'thonnas-package.json'), {
        name: '@thonnas/api-nest-mock',
        version: '0.1.0',
        thonnas: {
          package_type: 'component',
          component_type: 'api',
          ai_patch_merge_verify: 'node lint.js {file}',
        },
      });
      await expect(resolveComponentPatchMergeVerify(root, 'api-nest-mock')).resolves.toBe(
        'node lint.js {file}',
      );
    });

    it('returns undefined when manifest key absent', async () => {
      await fs.ensureDir(path.join(root, 'components', 'plain'));
      await fs.writeJson(path.join(root, 'components', 'plain', 'thonnas-package.json'), {
        name: '@thonnas/plain',
        version: '0.1.0',
        thonnas: { package_type: 'component', component_type: 'api' },
      });
      await expect(resolveComponentPatchMergeVerify(root, 'plain')).resolves.toBeUndefined();
    });
  });

  describe('resolvePatchMergeVerifyCommand (module precedence)', () => {
    let root: string;
    const MODULE_FIXTURE = path.join(__dirname, 'fixtures', 'patch-merge-verify', 'tm-user-count-mock');

    beforeEach(async () => {
      root = await fs.mkdtemp(path.join(os.tmpdir(), 'pmv-precedence-'));
      await fs.copy(
        path.join(__dirname, 'fixtures', 'patch-merge-verify', 'api-nest-mock'),
        path.join(root, 'components', 'api-nest-mock'),
      );
    });
    afterEach(async () => {
      await fs.remove(root);
    });

    it('prefers module manifest verify over component', async () => {
      const moduleManifest = path.join(MODULE_FIXTURE, 'thonnas-package.json');
      const resolved = await resolvePatchMergeVerifyCommand(root, {
        componentName: 'api-nest-mock',
        moduleManifestPath: moduleManifest,
      });
      expect(resolved?.source).toBe('module');
      expect(resolved?.command).toContain('module-lint.js');
    });

    it('falls back to component when module key absent', async () => {
      await fs.writeJson(path.join(root, 'components', 'api-nest-mock', 'thonnas-package.json'), {
        name: '@thonnas/api-nest-mock',
        version: '0.1.0',
        thonnas: {
          package_type: 'component',
          component_type: 'api',
          ai_patch_merge_verify: 'node component-lint.js {file}',
        },
      });
      const resolved = await resolvePatchMergeVerifyCommand(root, {
        componentName: 'api-nest-mock',
        moduleManifestPath: path.join(root, 'missing-module', 'thonnas-package.json'),
      });
      expect(resolved?.source).toBe('component');
      expect(resolved?.command).toBe('node component-lint.js {file}');
    });

    it('returns undefined when neither manifest declares verify', async () => {
      await fs.writeJson(path.join(root, 'components', 'api-nest-mock', 'thonnas-package.json'), {
        name: '@thonnas/api-nest-mock',
        version: '0.1.0',
        thonnas: { package_type: 'component', component_type: 'api' },
      });
      const resolved = await resolvePatchMergeVerifyCommand(root, {
        componentName: 'api-nest-mock',
      });
      expect(resolved).toBeUndefined();
    });

    it('falls back to project root when module and component omit verify', async () => {
      await fs.writeJson(path.join(root, 'components', 'api-nest-mock', 'thonnas-package.json'), {
        name: '@thonnas/api-nest-mock',
        version: '0.1.0',
        thonnas: { package_type: 'component', component_type: 'api' },
      });
      await fs.writeJson(path.join(root, 'thonnas-package.json'), {
        name: 'my-project',
        version: '1.0.0',
        thonnas: {
          package_type: 'project',
          ai_patch_merge_verify: 'node project-lint.js {file}',
        },
      });
      const resolved = await resolvePatchMergeVerifyCommand(root, {
        componentName: 'api-nest-mock',
      });
      expect(resolved?.source).toBe('project');
      expect(resolved?.command).toBe('node project-lint.js {file}');
    });

    it('project root does not override module or component keys', async () => {
      await fs.writeJson(path.join(root, 'thonnas-package.json'), {
        name: 'my-project',
        version: '1.0.0',
        thonnas: {
          package_type: 'project',
          ai_patch_merge_verify: 'node project-lint.js {file}',
        },
      });
      const moduleManifest = path.join(MODULE_FIXTURE, 'thonnas-package.json');
      const fromModule = await resolvePatchMergeVerifyCommand(root, {
        componentName: 'api-nest-mock',
        moduleManifestPath: moduleManifest,
      });
      expect(fromModule?.source).toBe('module');

      await fs.writeJson(path.join(root, 'components', 'api-nest-mock', 'thonnas-package.json'), {
        name: '@thonnas/api-nest-mock',
        version: '0.1.0',
        thonnas: {
          package_type: 'component',
          component_type: 'api',
          ai_patch_merge_verify: 'node component-lint.js {file}',
        },
      });
      const fromComponent = await resolvePatchMergeVerifyCommand(root, {
        componentName: 'api-nest-mock',
      });
      expect(fromComponent?.source).toBe('component');
    });
  });

  describe('resolveProjectPatchMergeVerify', () => {
    let root: string;

    beforeEach(async () => {
      root = await fs.mkdtemp(path.join(os.tmpdir(), 'pmv-project-'));
    });
    afterEach(async () => {
      await fs.remove(root);
    });

    it('reads verify from root thonnas-package.json', async () => {
      await fs.writeJson(path.join(root, 'thonnas-package.json'), {
        name: 'my-project',
        version: '1.0.0',
        thonnas: {
          package_type: 'project',
          ai_patch_merge_verify: 'npm run lint:merged -- {file}',
        },
      });
      await expect(resolveProjectPatchMergeVerify(root)).resolves.toBe(
        'npm run lint:merged -- {file}',
      );
    });
  });
});

