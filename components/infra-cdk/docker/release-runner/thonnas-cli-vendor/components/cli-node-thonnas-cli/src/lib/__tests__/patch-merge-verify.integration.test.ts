/**
 * Integration: host merge + verify retry loop (offline mock provider).
 */

import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs-extra';
import { HostPatchMerger } from '../ai-provider-host/host-merge';

const MOCK_VERIFY_LIB = path.join(__dirname, 'fixtures', 'ai-provider-host', 'mock-lib-verify');
const API_NEST_MOCK = path.join(__dirname, 'fixtures', 'patch-merge-verify', 'api-nest-mock');
const PROVIDER_KEY = 'ai-provider-mock-verify';
const TARGET = 'components/api-nest-mock/src/app.module.ts';

async function bootstrapProject(root: string): Promise<void> {
  await fs.copy(API_NEST_MOCK, path.join(root, 'components', 'api-nest-mock'));
  await fs.copy(MOCK_VERIFY_LIB, path.join(root, '.thonnas', 'libs', PROVIDER_KEY));
  await fs.writeJson(path.join(root, '.thonnas', 'ai-ready.json'), {
    provider: PROVIDER_KEY,
    version: '0.1.0',
    ready_at: new Date().toISOString(),
  });
}

describe('patch-merge-verify integration', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'pmv-integration-'));
    await bootstrapProject(root);
  });
  afterEach(async () => {
    await fs.remove(root);
  });

  it('retries merge after verify failure and succeeds on second attempt', async () => {
    const patch = await fs.readFile(
      path.join(API_NEST_MOCK, 'patches', 'tm-user-count.patch'),
      'utf-8',
    );
    const merger = await HostPatchMerger.create(root);
    expect(merger).toBeDefined();

    const result = await merger!.mergePatch({
      filePath: TARGET,
      patchContent: patch,
      moduleName: '@thonnas/tm-user-count',
      componentName: 'api-nest-mock',
      patchMergeVerifyMaxRetries: 2,
    });

    expect(result.success).toBe(true);
    expect(result.verifyAttempts).toBe(2);
    expect(result.mergedContent).toContain('TmUserCountModule');
    expect(result.mergedContent).toContain('TmSignozModule');
    expect(result.mergedContent).not.toContain('LINT_FAIL_MARKER');
  });

  it('returns verify-exhausted when retries are exhausted', async () => {
    const patch = await fs.readFile(
      path.join(API_NEST_MOCK, 'patches', 'tm-user-count.patch'),
      'utf-8',
    );
    const merger = await HostPatchMerger.create(root, {
      loadRuntime: async () => ({
        defaultModel: 'mock',
        async isAvailable() {
          return true;
        },
        async merge() {
          return {
            ok: true,
            mergedContent: 'export class AppModule {}\n// LINT_FAIL_MARKER\n',
          };
        },
      }),
    });

    const result = await merger!.mergePatch({
      filePath: TARGET,
      patchContent: patch,
      moduleName: '@thonnas/tm-user-count',
      componentName: 'api-nest-mock',
      patchMergeVerifyMaxRetries: 0,
    });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/verify-exhausted/);
    expect(result.verifyAttempts).toBe(1);
  });
});

