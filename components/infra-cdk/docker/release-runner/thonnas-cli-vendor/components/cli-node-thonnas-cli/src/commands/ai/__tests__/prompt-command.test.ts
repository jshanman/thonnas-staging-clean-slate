import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import { AiPromptCommand } from '../prompt';
import { ConfigManager } from '../../../lib/config-manager';
import { writeAiReady } from '../../../lib/ai-provider-host';

const FIXTURES = path.join(__dirname, '..', '..', '..', 'lib', '__tests__', 'fixtures', 'ai-provider-host');

async function setupProject(libFixture: string, libKey: string, defaultProvider: string): Promise<string> {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-prompt-cmd-'));
  await fs.writeJson(path.join(projectRoot, 'thonnas-package.json'), {
    name: '@thonnas/test-project',
    version: '1.0.0',
    thonnas: { package_type: 'project' },
  });
  await fs.ensureDir(path.join(projectRoot, 'project', 'preferences'));
  await fs.copy(path.join(FIXTURES, libFixture), path.join(projectRoot, '.thonnas', 'libs', libKey));
  process.chdir(projectRoot);
  ConfigManager.clearCache();
  await ConfigManager.updatePreferences({ default_ai_provider_lib: defaultProvider });
  await writeAiReady(projectRoot, {
    provider: defaultProvider,
    version: '0.1.0',
    ready_at: new Date().toISOString(),
  });
  return projectRoot;
}

function captureJson(spy: jest.SpyInstance): Record<string, unknown> | undefined {
  for (const call of spy.mock.calls) {
    try {
      const parsed = JSON.parse(call[0] as string);
      if (parsed && parsed.ok !== undefined) return parsed;
    } catch {
      // not the JSON line
    }
  }
  return undefined;
}

describe('AiPromptCommand', () => {
  let originalCwd: string;
  let projectRoot: string;
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    originalCwd = process.cwd();
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    logSpy.mockRestore();
    process.chdir(originalCwd);
    ConfigManager.clearCache();
    if (projectRoot) fs.removeSync(projectRoot);
  });

  it('returns { ok, provider, model, response } JSON against the mock lib', async () => {
    projectRoot = await setupProject('mock-lib', 'ai-provider-mock', 'ai-provider-mock');
    const cmd = new AiPromptCommand({ quiet: true, json: true, projectRoot }, { text: 'hello world' });
    await cmd.execute();

    const out = captureJson(logSpy);
    expect(out).toEqual({
      ok: true,
      provider: 'ai-provider-mock',
      model: 'mock-default',
      response: 'MOCK[mock-default]: hello world',
    });
  });

  it('lets --provider override the configured default', async () => {
    projectRoot = await setupProject('mock-lib', 'ai-provider-mock', 'ai-provider-not-installed');
    const cmd = new AiPromptCommand(
      { quiet: true, json: true, projectRoot },
      { text: 'hi', provider: 'ai-provider-mock' },
    );
    await cmd.execute();

    const out = captureJson(logSpy);
    expect(out?.provider).toBe('ai-provider-mock');
    expect(out?.response).toBe('MOCK[mock-default]: hi');
  });

  it('errors clearly when the provider runtime has no prompt()', async () => {
    projectRoot = await setupProject('mock-lib-unavailable', 'ai-provider-noprompt', 'ai-provider-noprompt');
    const cmd = new AiPromptCommand({ quiet: true, json: true, projectRoot }, { text: 'hi' });
    await expect(cmd.execute()).rejects.toThrow(/does not support prompts/);
  });
});

