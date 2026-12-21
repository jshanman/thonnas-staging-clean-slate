/**
 * Integration: project root verify used when component has no key.
 */

import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs-extra';
import { HostPatchMerger } from '../ai-provider-host/host-merge';

const MOCK_VERIFY_LIB = path.join(__dirname, 'fixtures', 'ai-provider-host', 'mock-lib-verify');
const API_NEST_MOCK = path.join(__dirname, 'fixtures', 'patch-merge-verify', 'api-nest-mock');
const PROVIDER_KEY = 'ai-provider-mock-verify';
const TARGET = 'components/api-nest-mock/src/app.module.ts';

describe('project-precedence integration', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'pmv-project-precedence-'));
    await fs.copy(API_NEST_MOCK, path.join(root, 'components', 'api-nest-mock'));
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
        ai_patch_merge_verify: 'node scripts/project-lint.js {file}',
      },
    });
    await fs.copy(MOCK_VERIFY_LIB, path.join(root, '.thonnas', 'libs', PROVIDER_KEY));
    await fs.writeJson(path.join(root, '.thonnas', 'ai-ready.json'), {
      provider: PROVIDER_KEY,
      version: '0.1.0',
      ready_at: new Date().toISOString(),
    });
    await fs.writeFile(path.join(root, TARGET), 'export class AppModule {}\n');
  });
  afterEach(async () => {
    await fs.remove(root);
  });

  it('uses project verify and reports source=project', async () => {
    let lastTemplate = '';
    let verifyCalls = 0;

    const merger = await HostPatchMerger.create(root, {
      loadRuntime: async () => ({
        defaultModel: 'mock',
        async isAvailable() {
          return true;
        },
        async merge() {
          return { ok: true, mergedContent: 'export class AppModule {}\n' };
        },
      }),
      runVerify: async (template) => {
        verifyCalls += 1;
        lastTemplate = template;
        return {
          ok: verifyCalls > 1,
          exitCode: verifyCalls > 1 ? 0 : 1,
          stdout: '',
          stderr: '',
          command: template,
        };
      },
    });

    const result = await merger!.mergePatch({
      filePath: TARGET,
      patchContent: 'patch',
      moduleName: '@thonnas/tm-test',
      componentName: 'api-nest-mock',
      patchMergeVerifyMaxRetries: 1,
    });

    expect(lastTemplate).toContain('project-lint.js');
    expect(result.patchMergeVerifySource).toBe('project');
    expect(result.success).toBe(true);
    expect(result.verifyAttempts).toBe(2);
  });
});

