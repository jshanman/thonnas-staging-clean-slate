import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import { HostPatchMerger } from '../host-merge';
import type { AiProviderRuntime } from '../contract';

const FIXTURES = path.join(__dirname, '..', '..', '__tests__', 'fixtures', 'ai-provider-host');
const MOCK_LIB = path.join(FIXTURES, 'mock-lib');
const PROVIDER_KEY = 'ai-provider-mock';

/** Provision a temp project with the mock provider lib installed + ai-ready sentinel. */
async function makeProject(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-host-merge-'));
  await fs.copy(MOCK_LIB, path.join(root, '.thonnas', 'libs', PROVIDER_KEY));
  await fs.writeJson(path.join(root, '.thonnas', 'ai-ready.json'), {
    provider: PROVIDER_KEY,
    version: '0.1.0',
    ready_at: new Date().toISOString(),
  });
  return root;
}

describe('HostPatchMerger.create', () => {
  let root: string;
  beforeEach(async () => {
    root = await makeProject();
  });
  afterEach(async () => {
    await fs.remove(root);
  });

  it('resolves the provider from the ai-ready sentinel', async () => {
    const merger = await HostPatchMerger.create(root);
    expect(merger).toBeDefined();
    expect(merger!.provider).toBe(PROVIDER_KEY);
  });

  it('returns undefined when no provider resolves', async () => {
    const merger = await HostPatchMerger.create(root, { resolveProvider: async () => undefined });
    expect(merger).toBeUndefined();
  });

  it('returns undefined when the lib root has no manifest', async () => {
    const merger = await HostPatchMerger.create(root, {
      resolveProvider: async () => 'missing-lib',
    });
    expect(merger).toBeUndefined();
  });

  it('reports isAvailable() === true offline', async () => {
    const merger = await HostPatchMerger.create(root);
    await expect(merger!.isAvailable()).resolves.toBe(true);
  });
});

describe('HostPatchMerger.mergePatch', () => {
  let root: string;
  beforeEach(async () => {
    root = await makeProject();
    await fs.writeFile(path.join(root, 'target.txt'), 'keep-1\nkeep-2\n');
  });
  afterEach(async () => {
    await fs.remove(root);
  });

  it('maps a successful runtime merge to PatchMergeResult', async () => {
    const merger = await HostPatchMerger.create(root);
    const result = await merger!.mergePatch({
      filePath: 'target.txt',
      patchContent: '@@ patch @@',
      moduleName: 'tm-test',
      componentName: 'web-react-docusaurus',
    });
    expect(result.success).toBe(true);
    expect(result.aiProvider).toBe(PROVIDER_KEY);
    expect(result.mergedContent).toContain('keep-1\nkeep-2');
    expect(result.mergedContent).toContain('<<<MOCK-MERGE');
    expect(result.mergedContent).toContain('@@ patch @@');
    expect(result.validated).toBe(true);
    expect(result.tier4Confidence).toBe(0.95);
  });

  it('maps a failing runtime merge { ok:false } to { success:false }', async () => {
    const failingRuntime: AiProviderRuntime = {
      defaultModel: 'mock-default',
      async isAvailable() {
        return true;
      },
      async merge() {
        return { ok: false, error: 'model timeout', code: 'TIMEOUT' };
      },
    };
    const merger = await HostPatchMerger.create(root, {
      loadRuntime: async () => failingRuntime,
    });
    const result = await merger!.mergePatch({
      filePath: 'target.txt',
      patchContent: '@@ patch @@',
      moduleName: 'tm-test',
      componentName: 'web-react-docusaurus',
    });
    expect(result.success).toBe(false);
    expect(result.error).toBe('model timeout');
    expect(result.aiProvider).toBe(PROVIDER_KEY);
  });

  it('maps a thrown runtime error to { success:false }', async () => {
    const throwingRuntime: AiProviderRuntime = {
      defaultModel: 'mock-default',
      async isAvailable() {
        return true;
      },
      async merge() {
        throw new Error('boom');
      },
    };
    const merger = await HostPatchMerger.create(root, {
      loadRuntime: async () => throwingRuntime,
    });
    const result = await merger!.mergePatch({
      filePath: 'target.txt',
      patchContent: '@@ patch @@',
      moduleName: 'tm-test',
      componentName: 'web-react-docusaurus',
    });
    expect(result.success).toBe(false);
    expect(result.error).toBe('boom');
  });

  it('returns { success:false } when the target file does not exist', async () => {
    const merger = await HostPatchMerger.create(root);
    const result = await merger!.mergePatch({
      filePath: 'does-not-exist.txt',
      patchContent: '@@ patch @@',
      moduleName: 'tm-test',
      componentName: 'web-react-docusaurus',
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/does not exist/);
  });

  it('skips verify when no verifyCommand and no component manifest key', async () => {
    const merger = await HostPatchMerger.create(root);
    const result = await merger!.mergePatch({
      filePath: 'target.txt',
      patchContent: '@@ patch @@',
      moduleName: 'tm-test',
      componentName: 'missing-component',
    });
    expect(result.success).toBe(true);
    expect(result.verifyAttempts).toBe(0);
  });

  it('runs verify seam and retries when verify fails once', async () => {
    let mergeCalls = 0;
    const merger = await HostPatchMerger.create(root, {
      loadRuntime: async () => ({
        defaultModel: 'mock',
        async isAvailable() {
          return true;
        },
        async merge(req) {
          mergeCalls += 1;
          const bad = mergeCalls === 1;
          return {
            ok: true,
            mergedContent: bad ? 'bad\nLINT_FAIL_MARKER\n' : 'good\n',
          };
        },
      }),
      runVerify: async () => ({
        ok: mergeCalls > 1,
        exitCode: mergeCalls > 1 ? 0 : 1,
        stdout: mergeCalls > 1 ? '' : 'lint failed',
        stderr: '',
        command: 'mock-lint',
      }),
    });

    const result = await merger!.mergePatch({
      filePath: 'target.txt',
      patchContent: '@@ patch @@',
      moduleName: 'tm-test',
      componentName: 'web-react-docusaurus',
      verifyCommand: 'mock-lint {file}',
      patchMergeVerifyMaxRetries: 2,
    });

    expect(result.success).toBe(true);
    expect(mergeCalls).toBe(2);
    expect(result.verifyAttempts).toBe(2);
    expect(result.mergedContent).toBe('good\n');
  });

  it('retries merge when verify times out once', async () => {
    let mergeCalls = 0;
    let verifyCalls = 0;
    const merger = await HostPatchMerger.create(root, {
      loadRuntime: async () => ({
        defaultModel: 'mock',
        async isAvailable() {
          return true;
        },
        async merge(req) {
          mergeCalls += 1;
          const bad = mergeCalls === 1;
          return {
            ok: true,
            mergedContent: bad ? 'bad\nLINT_FAIL_MARKER\n' : 'good\n',
          };
        },
      }),
      runVerify: async () => {
        verifyCalls += 1;
        if (verifyCalls === 1) {
          return {
            ok: false,
            exitCode: 124,
            stdout: '',
            stderr: 'verify timed out after 1s',
            command: 'mock-lint',
            timedOut: true,
          };
        }
        return {
          ok: true,
          exitCode: 0,
          stdout: '',
          stderr: '',
          command: 'mock-lint',
        };
      },
    });

    const result = await merger!.mergePatch({
      filePath: 'target.txt',
      patchContent: '@@ patch @@',
      moduleName: 'tm-test',
      componentName: 'web-react-docusaurus',
      verifyCommand: 'mock-lint {file}',
      patchMergeVerifyMaxRetries: 2,
      patchMergeVerifyTimeoutSecs: 1,
    });

    expect(result.success).toBe(true);
    expect(mergeCalls).toBe(2);
    expect(verifyCalls).toBe(2);
    expect(result.verifyAttempts).toBe(2);
    expect(result.patchMergeVerifyTimedOut).toBe(false);
  });

  it('fails merge when Tier-4 validation rejects content', async () => {
    const merger = await HostPatchMerger.create(root, {
      runPatchValidation: async () => ({
        success: false,
        validated: false,
        mergedContent: 'rejected',
        tier3Confidence: 1,
        tier4Confidence: 0.2,
        error: 'Tier-4 validation failed',
        validationIssues: ['logic error'],
      }),
    });

    const result = await merger!.mergePatch({
      filePath: 'target.txt',
      patchContent: '@@ patch @@',
      moduleName: 'tm-test',
      componentName: 'web-react-docusaurus',
    });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Tier-4 validation failed/);
    expect(result.validationIssues).toEqual(['logic error']);
  });

  it('skips Tier-4 when skipAiValidation is set', async () => {
    const merger = await HostPatchMerger.create(root);
    const result = await merger!.mergePatch({
      filePath: 'target.txt',
      patchContent: '@@ patch @@',
      moduleName: 'tm-test',
      componentName: 'web-react-docusaurus',
      skipAiValidation: true,
    });
    expect(result.success).toBe(true);
    expect(result.validated).toBe(false);
    expect(result.tier4Confidence).toBeUndefined();
  });
});

