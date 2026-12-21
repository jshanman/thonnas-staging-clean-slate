/**
 * Integration: module manifest verify takes precedence over component.
 */

import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs-extra';
import { HostPatchMerger } from '../ai-provider-host/host-merge';

const MOCK_VERIFY_LIB = path.join(__dirname, 'fixtures', 'ai-provider-host', 'mock-lib-verify');
const API_NEST_MOCK = path.join(__dirname, 'fixtures', 'patch-merge-verify', 'api-nest-mock');
const MODULE_MOCK = path.join(__dirname, 'fixtures', 'patch-merge-verify', 'tm-user-count-mock');
const PROVIDER_KEY = 'ai-provider-mock-verify';
const TARGET = 'components/api-nest-mock/src/app.module.ts';

describe('module-precedence integration', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'pmv-module-precedence-'));
    await fs.copy(API_NEST_MOCK, path.join(root, 'components', 'api-nest-mock'));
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

  it('uses module verify command and reports source=module', async () => {
    const moduleManifest = path.join(MODULE_MOCK, 'thonnas-package.json');
    const patch = 'dummy patch';
    let verifyCalls = 0;
    let lastTemplate = '';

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
          stderr: verifyCalls > 1 ? '' : 'lint failed',
          command: template,
        };
      },
    });

    const result = await merger!.mergePatch({
      filePath: TARGET,
      patchContent: patch,
      moduleName: '@thonnas/tm-user-count-mock',
      componentName: 'api-nest-mock',
      moduleManifestPath: moduleManifest,
      patchMergeVerifyMaxRetries: 2,
    });

    expect(lastTemplate).toContain('module-lint.js');
    expect(result.patchMergeVerifySource).toBe('module');
    expect(result.success).toBe(true);
    expect(result.verifyAttempts).toBe(2);
  });
});

