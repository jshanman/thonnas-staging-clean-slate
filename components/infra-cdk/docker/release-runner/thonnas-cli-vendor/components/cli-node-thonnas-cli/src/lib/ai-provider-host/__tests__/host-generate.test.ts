import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import { hostGenerate, HostProviderUnavailableError } from '../host-generate';
import type { AiProviderCapability } from '../capability-schema';
import type { AiProviderRuntime } from '../contract';

const FIXTURES = path.join(__dirname, '..', '..', '__tests__', 'fixtures', 'ai-provider-host');
const MOCK_LIB = path.join(FIXTURES, 'mock-lib');
const PROVIDER_KEY = 'ai-provider-mock';

/** Temp project with the mock provider lib installed + ai-ready sentinel. */
async function makeProject(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-host-generate-'));
  await fs.copy(MOCK_LIB, path.join(root, '.thonnas', 'libs', PROVIDER_KEY));
  await fs.writeJson(path.join(root, '.thonnas', 'ai-ready.json'), {
    provider: PROVIDER_KEY,
    version: '0.1.0',
    ready_at: new Date().toISOString(),
  });
  return root;
}

describe('hostGenerate', () => {
  let root: string;
  beforeEach(async () => {
    root = await makeProject();
  });
  afterEach(async () => {
    await fs.remove(root);
  });

  it('resolves provider from sentinel and generates via runtime.prompt (default model)', async () => {
    const result = await hostGenerate(root, { user: 'hello world' });
    expect(result.provider).toBe(PROVIDER_KEY);
    expect(result.model).toBe('mock-default');
    expect(result.content).toBe('MOCK[mock-default]: hello world');
  });

  it('honors an explicit model override (highest precedence)', async () => {
    const result = await hostGenerate(root, { user: 'hi', model: 'custom-x' });
    expect(result.model).toBe('custom-x');
    expect(result.content).toBe('MOCK[custom-x]: hi');
  });

  it('resolves a use-case model via injected capability', async () => {
    const capability: AiProviderCapability = {
      providers: {
        models: { 'uc-model': { source: 'local', cost: 'low', quality: 'high' } },
        // module_removal's first ideal strategy is 'fast-coding' (default-use-cases)
        strategies: { 'fast-coding': [{ model: 'uc-model', temperature: 0.2 }] },
      },
    };
    const result = await hostGenerate(
      root,
      { user: 'strip', useCase: 'module_removal' },
      { pathExists: async () => true, loadCapability: async () => capability },
    );
    expect(result.model).toBe('uc-model');
    expect(result.content).toBe('MOCK[uc-model]: strip');
  });

  it('resolves a strategy override via injected capability (beats use case)', async () => {
    const capability: AiProviderCapability = {
      providers: {
        models: { 'strat-model': { source: 'local', cost: 'low', quality: 'high' } },
        strategies: { balanced: [{ model: 'strat-model' }] },
      },
    };
    const result = await hostGenerate(
      root,
      { user: 'go', useCase: 'module_removal', strategy: 'balanced' },
      { pathExists: async () => true, loadCapability: async () => capability },
    );
    expect(result.model).toBe('strat-model');
  });

  it('throws HostProviderUnavailableError when no provider resolves', async () => {
    await expect(
      hostGenerate(root, { user: 'x' }, { resolveProvider: async () => undefined }),
    ).rejects.toBeInstanceOf(HostProviderUnavailableError);
  });

  it('throws a clear error when the runtime is merge-only (no prompt)', async () => {
    const mergeOnly: AiProviderRuntime = {
      defaultModel: 'mock-default',
      async isAvailable() {
        return true;
      },
      async merge() {
        return { ok: true, mergedContent: '' };
      },
    };
    await expect(
      hostGenerate(root, { user: 'x' }, { loadRuntime: async () => mergeOnly }),
    ).rejects.toThrow(/does not support prompts/);
  });
});

