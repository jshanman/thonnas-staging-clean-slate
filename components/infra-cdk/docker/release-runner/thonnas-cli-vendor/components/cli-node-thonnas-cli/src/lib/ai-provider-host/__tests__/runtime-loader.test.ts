import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import {
  AiProviderLoadError,
  loadAiProviderRuntime,
  resolveInstalledLibRoot,
} from '../runtime-loader';
import type { AiMergeRequest, AiPromptRequest } from '../contract';

const FIXTURES = path.join(__dirname, '..', '..', '__tests__', 'fixtures', 'ai-provider-host');
const MOCK_LIB = path.join(FIXTURES, 'mock-lib');

function rulesContext(projectRoot: string) {
  return { projectRoot, rulesFormat: 'agentsmd' as const, rulesPaths: [] };
}

function mergeReq(projectRoot: string): AiMergeRequest {
  return {
    projectRoot,
    currentFileContent: 'line1\nline2',
    patchDiff: '@@ patch @@',
    componentMetadata: {},
    model: 'mock-x',
    rules: rulesContext(projectRoot),
  };
}

function promptReq(projectRoot: string): AiPromptRequest {
  return { projectRoot, prompt: 'hello', model: 'mock-x', rules: rulesContext(projectRoot) };
}

describe('resolveInstalledLibRoot', () => {
  it('resolves <projectRoot>/.thonnas/libs/{key}', () => {
    const root = resolveInstalledLibRoot('/proj', 'ai-provider-mock');
    expect(root).toBe(path.join('/proj', '.thonnas', 'libs', 'ai-provider-mock'));
  });
});

describe('loadAiProviderRuntime (mock lib)', () => {
  it('loads a conforming runtime from a real lib dir', async () => {
    const runtime = await loadAiProviderRuntime(MOCK_LIB);
    expect(runtime.defaultModel).toBe('mock-default');
    expect(typeof runtime.isAvailable).toBe('function');
    expect(typeof runtime.merge).toBe('function');
  });

  it('reports isAvailable() === true with no network', async () => {
    const runtime = await loadAiProviderRuntime(MOCK_LIB);
    await expect(runtime.isAvailable()).resolves.toBe(true);
  });

  it('produces deterministic merge output', async () => {
    const runtime = await loadAiProviderRuntime(MOCK_LIB);
    const a = await runtime.merge(mergeReq('/proj'));
    const b = await runtime.merge(mergeReq('/proj'));
    expect(a).toEqual(b);
    expect(a.ok).toBe(true);
    if (a.ok) {
      expect(a.mergedContent).toContain('line1\nline2');
      expect(a.mergedContent).toContain('<<<MOCK-MERGE model=mock-x>>>');
    }
  });

  it('produces prompt output echoing model + prompt', async () => {
    const runtime = await loadAiProviderRuntime(MOCK_LIB);
    expect(runtime.prompt).toBeDefined();
    const res = await runtime.prompt!(promptReq('/proj'));
    expect(res.text).toBe('MOCK[mock-x]: hello');
  });

  it('honors the requested model via factory opts', async () => {
    const runtime = await loadAiProviderRuntime(MOCK_LIB, { model: 'custom-model' });
    expect(runtime.defaultModel).toBe('custom-model');
  });
});

describe('loadAiProviderRuntime (error paths)', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-runtime-loader-'));
  });
  afterEach(() => {
    fs.removeSync(tmp);
  });

  it('throws when the manifest is missing', async () => {
    await expect(loadAiProviderRuntime(tmp)).rejects.toBeInstanceOf(AiProviderLoadError);
  });

  it('throws when there is no ai_provider block', async () => {
    fs.writeJsonSync(path.join(tmp, 'thonnas-package.json'), {
      name: '@thonnas/not-a-provider',
      version: '0.1.0',
      thonnas: { package_type: 'lib' },
    });
    await expect(loadAiProviderRuntime(tmp)).rejects.toThrow(/no thonnas\.ai_provider block/);
  });

  it('throws when runtime_entry cannot be resolved', async () => {
    fs.writeJsonSync(path.join(tmp, 'thonnas-package.json'), {
      name: '@thonnas/missing-entry',
      version: '0.1.0',
      thonnas: {
        package_type: 'lib',
        lib_type: 'ai-provider',
        ai_provider: { default_model: 'm', rules_format: 'agentsmd', runtime_entry: 'nope.js' },
      },
    });
    await expect(loadAiProviderRuntime(tmp)).rejects.toThrow(/runtime_entry .* not found/);
  });

  it('throws when the entry does not export a factory function', async () => {
    fs.writeJsonSync(path.join(tmp, 'thonnas-package.json'), {
      name: '@thonnas/bad-factory',
      version: '0.1.0',
      thonnas: {
        package_type: 'lib',
        lib_type: 'ai-provider',
        ai_provider: { default_model: 'm', rules_format: 'agentsmd', runtime_entry: 'runtime.js' },
      },
    });
    fs.writeFileSync(path.join(tmp, 'runtime.js'), 'module.exports = { not: "a function" };');
    await expect(loadAiProviderRuntime(tmp)).rejects.toThrow(/must default-export an AiProviderRuntimeFactory/);
  });

  it('throws when the factory returns a non-conforming runtime', async () => {
    fs.writeJsonSync(path.join(tmp, 'thonnas-package.json'), {
      name: '@thonnas/non-conforming',
      version: '0.1.0',
      thonnas: {
        package_type: 'lib',
        lib_type: 'ai-provider',
        ai_provider: { default_model: 'm', rules_format: 'agentsmd', runtime_entry: 'runtime.js' },
      },
    });
    fs.writeFileSync(path.join(tmp, 'runtime.js'), 'module.exports = function () { return {}; };');
    await expect(loadAiProviderRuntime(tmp)).rejects.toThrow();
  });
});

