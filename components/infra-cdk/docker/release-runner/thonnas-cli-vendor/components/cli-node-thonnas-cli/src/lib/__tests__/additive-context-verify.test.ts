import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs-extra';
import {
  isAdditiveWiringTarget,
  runAdditiveContextVerify,
} from '../additive-context-verify';
import type { PatchFile } from '../types/patch';

describe('additive-context-verify', () => {
  describe('isAdditiveWiringTarget', () => {
    it('returns true when patch special is module-wiring', async () => {
      const patch: PatchFile = {
        patch_file: 'w.patch',
        target_path: 'components/api-nest/src/other.ts',
        operation: 'modify',
        special: 'module-wiring',
      };
      await expect(isAdditiveWiringTarget('/proj', patch.target_path, patch)).resolves.toBe(true);
    });

    it('returns true when path is in component wiring_file', async () => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acv-wiring-'));
      await fs.ensureDir(path.join(root, 'components', 'api-nest'));
      await fs.writeJson(path.join(root, 'components', 'api-nest', 'thonnas-package.json'), {
        name: '@thonnas/api-nest',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          component_type: 'api',
          wiring_file: 'src/app.module.ts',
        },
      });
      const patch: PatchFile = {
        patch_file: 'w.patch',
        target_path: 'components/api-nest/src/app.module.ts',
        operation: 'modify',
      };
      await expect(isAdditiveWiringTarget(root, patch.target_path, patch)).resolves.toBe(true);
      await fs.remove(root);
    });

    it('returns false for non-wiring component paths', async () => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acv-nowiring-'));
      await fs.ensureDir(path.join(root, 'components', 'api-nest'));
      await fs.writeJson(path.join(root, 'components', 'api-nest', 'thonnas-package.json'), {
        name: '@thonnas/api-nest',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          component_type: 'api',
          wiring_file: 'src/app.module.ts',
        },
      });
      const patch: PatchFile = {
        patch_file: 'w.patch',
        target_path: 'components/api-nest/src/utils/helper.ts',
        operation: 'modify',
      };
      await expect(isAdditiveWiringTarget(root, patch.target_path, patch)).resolves.toBe(false);
      await fs.remove(root);
    });
  });

  describe('runAdditiveContextVerify', () => {
    it('returns undefined when no verify command resolves', async () => {
      const outcome = await runAdditiveContextVerify({
        projectRoot: '/proj',
        targetPath: 'components/api-nest/src/app.module.ts',
        fullPath: '/proj/components/api-nest/src/app.module.ts',
        componentName: 'api-nest',
        resolveVerify: async () => undefined,
      });
      expect(outcome).toBeUndefined();
    });

    it('runs verify on the written file path', async () => {
      let capturedPath: string | undefined;
      const outcome = await runAdditiveContextVerify({
        projectRoot: '/proj',
        targetPath: 'components/api-nest/src/app.module.ts',
        fullPath: '/proj/components/api-nest/src/app.module.ts',
        componentName: 'api-nest',
        resolveVerify: async () => ({ command: 'lint {file}', source: 'component' }),
        runVerify: async (_template, paths) => {
          capturedPath = paths[0];
          return {
            ok: true,
            exitCode: 0,
            stdout: '',
            stderr: '',
            command: 'lint',
          };
        },
      });
      expect(capturedPath).toBe('/proj/components/api-nest/src/app.module.ts');
      expect(outcome?.ok).toBe(true);
      expect(outcome?.source).toBe('component');
    });
  });
});

