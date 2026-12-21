/**
 * E2E: patch-merge-verify in a clean temp workspace — api-nest-mock + mock-lib-verify.
 *
 * Exercises the full HostPatchMerger verify retry loop against a NestJS-style app.module.ts
 * with stacked tm-user + tm-signoz wiring and a conflicting tm-user-count patch.
 *
 * Gated: RUN_E2E_TESTS=true
 *   RUN_E2E_TESTS=true npm test -- test/e2e/patch-merge-verify-live.e2e.test.ts
 */

import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs-extra';
import { exec } from 'child_process';
import { promisify } from 'util';
import { HostPatchMerger } from '../../src/lib/ai-provider-host/host-merge';

const execAsync = promisify(exec);
const SKIP_E2E = process.env.RUN_E2E_TESTS !== 'true';
const describeE2E = SKIP_E2E ? describe.skip : describe;

const FIXTURES = path.join(__dirname, '../../src/lib/__tests__/fixtures');
const API_NEST_MOCK = path.join(FIXTURES, 'patch-merge-verify', 'api-nest-mock');
const MOCK_VERIFY_LIB = path.join(FIXTURES, 'ai-provider-host', 'mock-lib-verify');
const PROVIDER_KEY = 'ai-provider-mock-verify';
const TARGET = 'components/api-nest-mock/src/app.module.ts';

describeE2E('E2E: patch-merge-verify live temp workspace', () => {
  const workspaceRoot = path.join(__dirname, '..', '..', '.patch-merge-verify-e2e-workspace');
  let testDir: string;
  let emptyGitTemplate: string;

  beforeAll(async () => {
    emptyGitTemplate = await fs.mkdtemp(path.join(os.tmpdir(), 'pmv-e2e-template-'));
  });

  afterAll(async () => {
    if (await fs.pathExists(emptyGitTemplate)) await fs.remove(emptyGitTemplate);
    if (await fs.pathExists(workspaceRoot)) await fs.remove(workspaceRoot);
  });

  afterEach(async () => {
    if (testDir && (await fs.pathExists(testDir))) await fs.remove(testDir);
  });

  async function makeWorkspace(name: string): Promise<string> {
    const dir = path.join(workspaceRoot, `${name}-${Date.now()}`);
    await fs.ensureDir(dir);
    await execAsync('git init', { cwd: dir, env: { ...process.env, GIT_TEMPLATE_DIR: emptyGitTemplate } });
    await execAsync('git config user.name "Test User"', { cwd: dir });
    await execAsync('git config user.email "test@example.com"', { cwd: dir });

    await fs.copy(API_NEST_MOCK, path.join(dir, 'components', 'api-nest-mock'));
    await fs.copy(MOCK_VERIFY_LIB, path.join(dir, '.thonnas', 'libs', PROVIDER_KEY));
    await fs.writeJson(path.join(dir, '.thonnas', 'ai-ready.json'), {
      provider: PROVIDER_KEY,
      version: '0.1.0',
      ready_at: new Date().toISOString(),
    });

    await execAsync('git add .', { cwd: dir });
    await execAsync('git commit -m "api-nest-mock stacked baseline"', { cwd: dir });
    return dir;
  }

  it('HostPatchMerger verify loop fixes lint on retry for stacked app.module.ts', async () => {
    testDir = await makeWorkspace('host-merge');
    const patch = await fs.readFile(path.join(API_NEST_MOCK, 'patches', 'tm-user-count.patch'), 'utf-8');

    const merger = await HostPatchMerger.create(testDir);
    expect(merger).toBeDefined();

    const result = await merger!.mergePatch({
      filePath: TARGET,
      patchContent: patch,
      moduleName: '@thonnas/tm-user-count',
      componentName: 'api-nest-mock',
    });

    expect(result.success).toBe(true);
    expect(result.verifyAttempts).toBeGreaterThanOrEqual(2);
    expect(result.mergedContent).toContain('TmUserCountModule');
    expect(result.mergedContent).toContain('TmSignozModule');
    expect(result.mergedContent).not.toContain('LINT_FAIL_MARKER');
  });
});

