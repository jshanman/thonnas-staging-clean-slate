import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import { AiInitCommand } from '../init';
import { ConfigManager } from '../../../lib/config-manager';
import { isAiReady, readAiReady, writeAiReady } from '../../../lib/ai-provider-host';
import * as initBootstrap from '../../../lib/ai-provider-host/init-bootstrap';
import type { BootstrapAiProviderOptions } from '../../../lib/ai-provider-host/init-bootstrap';
import { getLibsDir } from '../../../lib/thonnas-paths';
import { restoreProcessCwd } from '../../../lib/__tests__/helpers/restore-cwd';

const FIXTURES = path.join(__dirname, '..', '..', '..', 'lib', '__tests__', 'fixtures', 'ai-provider-host');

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

describe('AiInitCommand', () => {
  let projectRoot: string;
  let originalCwd: string;
  let logSpy: jest.SpyInstance;
  let bootstrapSpy: jest.SpiedFunction<typeof initBootstrap.bootstrapAiProvider>;

  beforeEach(async () => {
    originalCwd = process.cwd();
    projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-ai-init-cmd-'));
    await fs.writeJson(path.join(projectRoot, 'thonnas-package.json'), {
      name: '@thonnas/test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });
    await fs.ensureDir(path.join(projectRoot, 'project', 'preferences'));
    process.chdir(projectRoot);
    ConfigManager.clearCache();
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);

    bootstrapSpy = jest.spyOn(initBootstrap, 'bootstrapAiProvider').mockImplementation(
      async (opts: BootstrapAiProviderOptions) => {
        const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', opts.selected.key);
        await fs.ensureDir(path.dirname(libRoot));
        await fs.copy(path.join(FIXTURES, 'mock-lib'), libRoot);
        await writeAiReady(opts.projectRoot, {
          provider: opts.selected.key,
          version: '0.1.0',
          ready_at: new Date().toISOString(),
        });
        return {
          provider: opts.selected.key,
          version: '0.1.0',
          libRoot,
          model: 'mock-default',
        };
      },
    );
  });

  afterEach(async () => {
    bootstrapSpy.mockRestore();
    logSpy.mockRestore();
    restoreProcessCwd(originalCwd);
    ConfigManager.clearCache();
    await fs.remove(projectRoot);
  });

  it('bootstraps AI on an existing project without touching thonnas-package.json deps', async () => {
    await fs.writeJson(path.join(projectRoot, 'thonnas-package.json'), {
      name: '@thonnas/existing',
      version: '9.9.9',
      dependencies: { '@thonnas/api-nest': '^1.0.0' },
      thonnas: { package_type: 'project' },
    });

    const cmd = new AiInitCommand(
      { quiet: true, projectRoot },
      { aiProviderLib: 'ai-provider-ollama' },
    );
    await cmd.execute();

    const pkg = await fs.readJson(path.join(projectRoot, 'thonnas-package.json'));
    expect(pkg.dependencies).toEqual({ '@thonnas/api-nest': '^1.0.0' });
    expect(pkg.version).toBe('9.9.9');
    expect(isAiReady(projectRoot)).toBe(true);
    expect(readAiReady(projectRoot)?.provider).toBe('ai-provider-ollama');
    expect(bootstrapSpy).toHaveBeenCalled();
  });

  it('creates .thonnas/libs when the project has no .thonnas directory yet', async () => {
    await fs.remove(path.join(projectRoot, '.thonnas'));

    const cmd = new AiInitCommand(
      { quiet: true, projectRoot },
      { aiProviderLib: 'ai-provider-ollama' },
    );
    await cmd.execute();

    expect(await fs.pathExists(getLibsDir(projectRoot))).toBe(true);
    expect(isAiReady(projectRoot)).toBe(true);
  });

  it('rejects when already AI-ready unless --force', async () => {
    await writeAiReady(projectRoot, {
      provider: 'ai-provider-ollama',
      version: '0.1.0',
      ready_at: new Date().toISOString(),
    });

    const cmd = new AiInitCommand(
      { quiet: true, projectRoot },
      { aiProviderLib: 'ai-provider-ollama' },
    );
    await expect(cmd.execute()).rejects.toThrow(/already AI-ready/);
    expect(bootstrapSpy).not.toHaveBeenCalled();
  });

  it('re-bootstraps when --force is set and AI-ready already exists', async () => {
    await writeAiReady(projectRoot, {
      provider: 'ai-provider-cursor',
      version: '0.0.1',
      ready_at: new Date().toISOString(),
    });

    const cmd = new AiInitCommand(
      { quiet: true, projectRoot, force: true },
      { aiProviderLib: 'ai-provider-ollama' },
    );
    await cmd.execute();

    expect(readAiReady(projectRoot)?.provider).toBe('ai-provider-ollama');
    expect(bootstrapSpy).toHaveBeenCalled();
  });

  it('rejects when thonnas-package.json is missing', async () => {
    await fs.remove(path.join(projectRoot, 'thonnas-package.json'));

    const cmd = new AiInitCommand(
      { quiet: true, projectRoot },
      { aiProviderLib: 'ai-provider-ollama' },
    );
    await expect(cmd.execute()).rejects.toThrow(/Not a Thonnas project/);
    expect(bootstrapSpy).not.toHaveBeenCalled();
  });

  it('rejects when no provider is specified in non-interactive mode', async () => {
    const cmd = new AiInitCommand(
      { quiet: true, projectRoot, yes: true },
      { ni: true },
    );
    await expect(cmd.execute()).rejects.toThrow(/AI provider lib is required/);
    expect(bootstrapSpy).not.toHaveBeenCalled();
  });

  it('resolves provider from --input when --yes is set', async () => {
    const inputFile = path.join(projectRoot, 'ai-input.json');
    await fs.writeJson(inputFile, { ai_provider_lib: 'ai-provider-cursor' });

    const cmd = new AiInitCommand(
      { quiet: true, projectRoot, yes: true },
      { inputFile, ni: true },
    );
    await cmd.execute();

    expect(readAiReady(projectRoot)?.provider).toBe('ai-provider-cursor');
    expect(bootstrapSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        selected: expect.objectContaining({ key: 'ai-provider-cursor' }),
      }),
    );
  });

  it('emits structured JSON when --json is set', async () => {
    const cmd = new AiInitCommand(
      { quiet: true, json: true, projectRoot },
      { aiProviderLib: 'ai-provider-ollama' },
    );
    await cmd.execute();

    expect(captureJson(logSpy)).toEqual({
      ok: true,
      projectRoot,
      provider: 'ai-provider-ollama',
      version: '0.1.0',
      model: 'mock-default',
    });
  });
});

