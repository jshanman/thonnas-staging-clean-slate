import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import { bootstrapAiProvider, AiBootstrapError } from '../init-bootstrap';
import type { AcquiredLib, BootstrapAiProviderOptions } from '../init-bootstrap';
import { isAiReady } from '../ai-ready';
import { aiProviderSecretsPath } from '../init-persist';
import { readAiKeychainSecrets } from '../ai-credential-store';
import { createMemoryAdapter } from '../../../config/resolution/keychain/adapter-memory';
import { ConfigManager } from '../../config-manager';
import { Logger } from '../../logger';
import type { SelectableAiProvider } from '../selectable-providers';
import * as initPrerequisites from '../init-prerequisites';

const FIXTURES = path.join(__dirname, '..', '..', '__tests__', 'fixtures', 'ai-provider-host');

const selected: SelectableAiProvider = {
  key: 'ai-provider-mock',
  package: '@thonnas/lib-ai-provider-mock',
  display_name: 'Mock',
};

/** Injected acquireLib that copies a fixture lib dir into .thonnas/libs/{key}. */
function acquireFromFixture(fixtureName: string, version = '0.1.0') {
  return async (opts: BootstrapAiProviderOptions): Promise<AcquiredLib> => {
    const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', opts.selected.key);
    await fs.ensureDir(path.dirname(libRoot));
    await fs.copy(path.join(FIXTURES, fixtureName), libRoot);
    return { libRoot, version };
  };
}

describe('bootstrapAiProvider', () => {
  let projectRoot: string;
  let originalCwd: string;
  let keychain: ReturnType<typeof createMemoryAdapter>;
  let priorCi: string | undefined;

  beforeEach(async () => {
    keychain = createMemoryAdapter();
    // CI=true turns the keychain off by design; these tests cover a developer machine
    priorCi = process.env.CI;
    delete process.env.CI;
    originalCwd = process.cwd();
    projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-bootstrap-'));
    await fs.writeJson(path.join(projectRoot, 'thonnas-package.json'), {
      name: '@thonnas/test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });
    await fs.ensureDir(path.join(projectRoot, '.thonnas'));
    await fs.ensureDir(path.join(projectRoot, 'project', 'preferences'));
    process.chdir(projectRoot);
    ConfigManager.clearCache();
  });

  afterEach(() => {
    if (priorCi === undefined) delete process.env.CI;
    else process.env.CI = priorCi;
    process.chdir(originalCwd);
    ConfigManager.clearCache();
    fs.removeSync(projectRoot);
  });

  it('installs, resolves inputs, persists prefs+secrets, and marks AI-ready', async () => {
    const result = await bootstrapAiProvider(
      { projectRoot, selected, env: { MOCK_API_KEY: 'sk-abc123' }, quiet: true },
      { acquireLib: acquireFromFixture('mock-lib-inputs', '0.2.0'), keychainAdapter: keychain },
    );

    expect(result.provider).toBe('ai-provider-mock');
    expect(result.version).toBe('0.2.0');
    expect(isAiReady(projectRoot)).toBe(true);

    const prefs = await ConfigManager.loadPreferences();
    expect(prefs.default_ai_provider_lib).toBe('ai-provider-mock');
    expect(prefs.ai_provider_inputs?.['ai-provider-mock']).toEqual({ region: 'us-east-1' });

    // FEAT-020: a key that came from the environment is used directly and never stored
    expect(await fs.pathExists(aiProviderSecretsPath(projectRoot))).toBe(false);
    expect(keychain.dump().size).toBe(0);
  });

  it('rolls back and leaves no sentinel when the provider is unavailable', async () => {
    await expect(
      bootstrapAiProvider(
        { projectRoot, selected, quiet: true },
        { acquireLib: acquireFromFixture('mock-lib-unavailable') },
      ),
    ).rejects.toBeInstanceOf(AiBootstrapError);

    expect(isAiReady(projectRoot)).toBe(false);
    expect(await fs.pathExists(path.join(projectRoot, '.thonnas', 'libs', 'ai-provider-mock'))).toBe(false);
    ConfigManager.clearCache();
    const prefs = await ConfigManager.loadPreferences();
    expect(prefs.default_ai_provider_lib).toBeUndefined();
  });

  it('rolls back when the init hook fails', async () => {
    await expect(
      bootstrapAiProvider(
        { projectRoot, selected, env: { MOCK_API_KEY: 'sk-abc123' }, quiet: true },
        {
          acquireLib: acquireFromFixture('mock-lib-inputs', '0.2.0'),
          runInitHook: async () => {
            throw new Error('hook boom');
          },
        },
      ),
    ).rejects.toThrow(/hook boom/);

    expect(isAiReady(projectRoot)).toBe(false);
    expect(await fs.pathExists(path.join(projectRoot, '.thonnas', 'libs', 'ai-provider-mock'))).toBe(false);
    expect(await fs.pathExists(aiProviderSecretsPath(projectRoot))).toBe(false);
    ConfigManager.clearCache();
    const prefs = await ConfigManager.loadPreferences();
    expect(prefs.default_ai_provider_lib).toBeUndefined();
  });

  it('prompts for optional secret after auth failure and persists the key', async () => {
    const promptInput = jest.fn().mockResolvedValue('cursor-key-abc');
    let hookCalls = 0;

    const result = await bootstrapAiProvider(
      {
        projectRoot,
        selected: { key: 'ai-provider-cursor', package: '@thonnas/ai-provider-cursor', display_name: 'Cursor' },
        quiet: true,
        promptInput,
      },
      {
        acquireLib: async (opts) => {
          const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', 'ai-provider-cursor');
          await fs.ensureDir(path.dirname(libRoot));
          await fs.copy(path.join(FIXTURES, 'mock-lib-inputs'), libRoot);
          await fs.writeJson(path.join(libRoot, 'thonnas-package.json'), {
            name: '@thonnas/ai-provider-cursor',
            version: '0.1.5',
            thonnas: {
              key: 'ai-provider-cursor',
              package_type: 'lib',
              lib_type: 'ai-provider',
              ai_provider: {
                display_name: 'Cursor',
                default_model: 'auto',
                rules_format: 'cursor',
                runtime_entry: 'dist/runtime.js',
                init_hook: 'dist/init.js',
                inputs: [
                  {
                    name: 'api_key',
                    secret: true,
                    required: false,
                    env_alias: 'CURSOR_API_KEY',
                    prompt: 'Cursor API key',
                  },
                ],
              },
            },
          });
          return { libRoot, version: '0.1.5' };
        },
        keychainAdapter: keychain,
        runInitHook: async (_libRoot, _manifest, ctx) => {
          hookCalls += 1;
          if (!ctx.inputs.api_key) {
            throw new Error('cursor-agent failed (exit 1): Error: Authentication required. Please run agent login');
          }
          return { ran: true };
        },
        loadRuntime: async () => ({
          defaultModel: 'auto',
          isAvailable: async () => true,
          merge: async () => ({ ok: false, error: 'unused' }),
        }),
      },
    );

    expect(hookCalls).toBe(2);
    expect(promptInput).toHaveBeenCalledTimes(1);
    expect(result.provider).toBe('ai-provider-cursor');
    expect(await fs.pathExists(aiProviderSecretsPath(projectRoot))).toBe(false);
    expect(await readAiKeychainSecrets(keychain, 'ai-provider-cursor', ['api_key'])).toEqual({ api_key: 'cursor-key-abc' });
  });

  it('resolves auth_methods api_key path and records auth_method', async () => {
    const promptAuthMethod = jest.fn(async () => 'api_key');
    const promptInput = jest.fn(async () => 'sk-test-key-123456');
    const runCliLogin = jest.fn();

    const result = await bootstrapAiProvider(
      {
        projectRoot,
        selected: {
          key: 'ai-provider-claude',
          package: '@thonnas/ai-provider-claude',
          display_name: 'Claude',
        },
        quiet: true,
        promptAuthMethod,
        promptInput,
      },
      {
        acquireLib: async (opts) => {
          const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', 'ai-provider-claude');
          await fs.ensureDir(path.dirname(libRoot));
          await fs.copy(path.join(FIXTURES, 'mock-lib-inputs'), libRoot);
          await fs.writeJson(path.join(libRoot, 'thonnas-package.json'), {
            name: '@thonnas/ai-provider-claude',
            version: '0.1.5',
            thonnas: {
              key: 'ai-provider-claude',
              package_type: 'lib',
              lib_type: 'ai-provider',
              ai_provider: {
                display_name: 'Claude',
                default_model: 'claude-sonnet-4-5',
                rules_format: 'claudemd',
                runtime_entry: 'dist/runtime.js',
                init_hook: 'dist/init.js',
                inputs: [
                  {
                    name: 'api_key',
                    secret: true,
                    required: false,
                    env_alias: 'ANTHROPIC_API_KEY',
                    prompt: 'Anthropic API key',
                    validation: '^sk-[A-Za-z0-9_-]{10,}$',
                  },
                ],
                auth_methods: [
                  { id: 'api_key', label: 'API key', input: 'api_key' },
                  {
                    id: 'cli_login',
                    label: 'CLI login',
                    login_command: ['claude', 'login'],
                  },
                ],
              },
            },
          });
          return { libRoot, version: '0.1.5' };
        },
        keychainAdapter: keychain,
        runInitHook: async (_libRoot, _manifest, ctx) => {
          expect(ctx.inputs.api_key).toBe('sk-test-key-123456');
          expect(ctx.inputs.auth_method).toBe('api_key');
          return { ran: true };
        },
        runCliLogin,
        loadRuntime: async () => ({
          defaultModel: 'claude-sonnet-4-5',
          isAvailable: async () => true,
          merge: async () => ({ ok: false, error: 'unused' }),
        }),
      },
    );

    expect(result.provider).toBe('ai-provider-claude');
    expect(promptAuthMethod).toHaveBeenCalled();
    expect(runCliLogin).not.toHaveBeenCalled();
    expect(await fs.pathExists(aiProviderSecretsPath(projectRoot))).toBe(false);
    expect(await readAiKeychainSecrets(keychain, 'ai-provider-claude', ['api_key'])).toEqual({ api_key: 'sk-test-key-123456' });
  });

  it('runs auth_methods cli_login without collecting api_key', async () => {
    const promptAuthMethod = jest.fn(async () => 'cli_login');
    const promptInput = jest.fn();
    const runCliLogin = jest.fn(async () => undefined);

    await bootstrapAiProvider(
      {
        projectRoot,
        selected: {
          key: 'ai-provider-cursor',
          package: '@thonnas/ai-provider-cursor',
          display_name: 'Cursor',
        },
        quiet: true,
        promptAuthMethod,
        promptInput,
      },
      {
        acquireLib: async (opts) => {
          const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', 'ai-provider-cursor');
          await fs.ensureDir(path.dirname(libRoot));
          await fs.copy(path.join(FIXTURES, 'mock-lib-inputs'), libRoot);
          await fs.writeJson(path.join(libRoot, 'thonnas-package.json'), {
            name: '@thonnas/ai-provider-cursor',
            version: '0.1.9',
            thonnas: {
              key: 'ai-provider-cursor',
              package_type: 'lib',
              lib_type: 'ai-provider',
              ai_provider: {
                display_name: 'Cursor',
                default_model: 'auto',
                rules_format: 'cursor',
                runtime_entry: 'dist/runtime.js',
                init_hook: 'dist/init.js',
                inputs: [
                  {
                    name: 'api_key',
                    secret: true,
                    required: false,
                    env_alias: 'CURSOR_API_KEY',
                    prompt: 'Cursor API key',
                  },
                ],
                auth_methods: [
                  { id: 'api_key', label: 'API key', input: 'api_key' },
                  {
                    id: 'cli_login',
                    label: 'CLI login',
                    login_command: ['cursor-agent', 'login'],
                  },
                ],
              },
            },
          });
          return { libRoot, version: '0.1.9' };
        },
        keychainAdapter: keychain,
        runInitHook: async (_libRoot, _manifest, ctx) => {
          expect(ctx.inputs.api_key).toBeUndefined();
          expect(ctx.inputs.auth_method).toBe('cli_login');
          return { ran: true };
        },
        runCliLogin,
        loadRuntime: async () => ({
          defaultModel: 'auto',
          isAvailable: async () => true,
          merge: async () => ({ ok: false, error: 'unused' }),
        }),
      },
    );

    expect(runCliLogin).toHaveBeenCalledTimes(1);
    expect(promptInput).not.toHaveBeenCalled();
  });

  it('invokes prerequisite guidance when init hook reports a missing vendor CLI', async () => {
    const confirmShowPrerequisiteGuidance = jest.fn().mockResolvedValue(true);
    const guidanceSpy = jest.spyOn(initPrerequisites, 'showPrerequisiteGuidance');

    await expect(
      bootstrapAiProvider(
        {
          projectRoot,
          selected: {
            key: 'ai-provider-cursor',
            package: '@thonnas/ai-provider-cursor',
            display_name: 'Cursor',
          },
          quiet: true,
          confirmShowPrerequisiteGuidance,
        },
        {
          acquireLib: async (opts) => {
            const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', 'ai-provider-cursor');
            await fs.ensureDir(path.dirname(libRoot));
            await fs.copy(path.join(FIXTURES, 'mock-lib-inputs'), libRoot);
            await fs.writeJson(path.join(libRoot, 'thonnas-package.json'), {
              name: '@thonnas/ai-provider-cursor',
              version: '0.1.6',
              thonnas: {
                key: 'ai-provider-cursor',
                package_type: 'lib',
                lib_type: 'ai-provider',
                ai_provider: {
                  display_name: 'Cursor',
                  default_model: 'auto',
                  rules_format: 'cursor',
                  runtime_entry: 'dist/runtime.js',
                  init_hook: 'dist/init.js',
                  inputs: [],
                  prerequisite: {
                    kind: 'path_command',
                    command: 'cursor-agent',
                    auto_install: true,
                    docs_url: 'https://cursor.com/docs/cli/overview',
                    setup_instructions: ['Install cursor-agent from Cursor docs'],
                  },
                },
              },
            });
            return { libRoot, version: '0.1.6' };
          },
          runInitHook: async () => {
            throw new Error(
              'Provider init_hook failed: THONNAS_AI_PREREQ:path_command|cursor-agent|cursor-agent CLI not found on PATH.',
            );
          },
        },
      ),
    ).rejects.toThrow(/cursor-agent CLI not found/);

    expect(guidanceSpy).toHaveBeenCalled();
    expect(isAiReady(projectRoot)).toBe(false);
    guidanceSpy.mockRestore();
  });

  function cursorManifestWithPrerequisite(autoInstall: boolean) {
    return {
      name: '@thonnas/ai-provider-cursor',
      version: '0.1.6',
      thonnas: {
        key: 'ai-provider-cursor',
        package_type: 'lib',
        lib_type: 'ai-provider',
        ai_provider: {
          display_name: 'Cursor',
          default_model: 'auto',
          rules_format: 'cursor',
          runtime_entry: 'dist/runtime.js',
          init_hook: 'dist/init.js',
          inputs: [
            {
              name: 'api_key',
              secret: true,
              required: false,
              env_alias: 'CURSOR_API_KEY',
              prompt: 'Cursor API key (optional if you use cursor-agent login)',
            },
          ],
          prerequisite: {
            kind: 'path_command',
            command: 'cursor-agent',
            auto_install: autoInstall,
            docs_url: 'https://cursor.com/docs/cli/overview',
            setup_instructions: ['Install cursor-agent from Cursor docs'],
            install: autoInstall
              ? {
                  linux: { shell: 'bash', script: 'install-cursor.sh' },
                  darwin: { shell: 'bash', script: 'install-cursor.sh' },
                  win32: { shell: 'powershell', script: 'install-cursor.ps1' },
                }
              : undefined,
          },
        },
      },
    };
  }

  it('retries init hook once after successful auto-install', async () => {
    let hookCalls = 0;
    const runPrerequisiteInstall = jest.fn().mockResolvedValue(0);
    const probePathCommand = jest.fn().mockReturnValue(true);
    const infoSpy = jest.spyOn(Logger, 'info').mockImplementation(() => undefined);
    const priorPath = process.env.PATH;
    const localBin = path.join(os.homedir(), '.local', 'bin');

    try {
      process.env.PATH = '/usr/bin';

      const result = await bootstrapAiProvider(
        {
          projectRoot,
          selected: {
            key: 'ai-provider-cursor',
            package: '@thonnas/ai-provider-cursor',
            display_name: 'Cursor',
          },
          quiet: true,
          yesInstallTools: true,
        },
        {
          acquireLib: async (opts) => {
            const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', 'ai-provider-cursor');
            await fs.ensureDir(path.dirname(libRoot));
            await fs.copy(path.join(FIXTURES, 'mock-lib-inputs'), libRoot);
            await fs.writeJson(
              path.join(libRoot, 'thonnas-package.json'),
              cursorManifestWithPrerequisite(true),
            );
            return { libRoot, version: '0.1.6' };
          },
          runInitHook: async () => {
            hookCalls += 1;
            if (hookCalls === 1) {
              throw new Error(
                'Provider init_hook failed: THONNAS_AI_PREREQ:path_command|cursor-agent|cursor-agent CLI not found on PATH.',
              );
            }
            expect(process.env.PATH?.split(path.delimiter)).toContain(localBin);
            return { ran: true };
          },
          loadRuntime: async () => ({
            defaultModel: 'auto',
            isAvailable: async () => true,
            merge: async () => ({ ok: false, error: 'unused' }),
          }),
          runPrerequisiteInstall,
          probePathCommand,
        },
      );

      expect(result.provider).toBe('ai-provider-cursor');
      expect(hookCalls).toBe(2);
      expect(runPrerequisiteInstall).toHaveBeenCalledTimes(1);
      expect(probePathCommand).toHaveBeenCalledWith('cursor-agent', expect.any(Object));
      expect(isAiReady(projectRoot)).toBe(true);
      expect(infoSpy.mock.calls.some((c) => String(c[0]).includes('About to run the official installer'))).toBe(
        true,
      );
      expect(process.env.PATH?.split(path.delimiter)).toContain(localBin);
    } finally {
      process.env.PATH = priorPath;
      infoSpy.mockRestore();
    }
  });

  it('throws clear PATH-refresh guidance when install succeeds but CLI still missing', async () => {
    const runPrerequisiteInstall = jest.fn().mockResolvedValue(0);
    const probePathCommand = jest.fn().mockReturnValue(false);
    const infoSpy = jest.spyOn(Logger, 'info').mockImplementation(() => undefined);

    await expect(
      bootstrapAiProvider(
        {
          projectRoot,
          selected: {
            key: 'ai-provider-cursor',
            package: '@thonnas/ai-provider-cursor',
            display_name: 'Cursor',
          },
          quiet: true,
          yesInstallTools: true,
        },
        {
          acquireLib: async (opts) => {
            const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', 'ai-provider-cursor');
            await fs.ensureDir(path.dirname(libRoot));
            await fs.copy(path.join(FIXTURES, 'mock-lib-inputs'), libRoot);
            await fs.writeJson(
              path.join(libRoot, 'thonnas-package.json'),
              cursorManifestWithPrerequisite(true),
            );
            return { libRoot, version: '0.1.6' };
          },
          runInitHook: async () => {
            throw new Error(
              'Provider init_hook failed: THONNAS_AI_PREREQ:path_command|cursor-agent|cursor-agent CLI not found on PATH.',
            );
          },
          runPrerequisiteInstall,
          probePathCommand,
        },
      ),
    ).rejects.toMatchObject({
      name: 'AiBootstrapError',
      message: expect.stringMatching(/Installer succeeded[\s\S]*thonnas ai init --ai-provider-lib ai-provider-cursor/),
    });

    expect(runPrerequisiteInstall).toHaveBeenCalledTimes(1);
    expect(isAiReady(projectRoot)).toBe(false);
    infoSpy.mockRestore();
  });

  it('throws clear PATH-refresh guidance when post-install hook still reports path_command', async () => {
    const runPrerequisiteInstall = jest.fn().mockResolvedValue(0);
    const probePathCommand = jest.fn().mockReturnValue(true);
    const infoSpy = jest.spyOn(Logger, 'info').mockImplementation(() => undefined);

    await expect(
      bootstrapAiProvider(
        {
          projectRoot,
          selected: {
            key: 'ai-provider-cursor',
            package: '@thonnas/ai-provider-cursor',
            display_name: 'Cursor',
          },
          quiet: true,
          yesInstallTools: true,
        },
        {
          acquireLib: async (opts) => {
            const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', 'ai-provider-cursor');
            await fs.ensureDir(path.dirname(libRoot));
            await fs.copy(path.join(FIXTURES, 'mock-lib-inputs'), libRoot);
            await fs.writeJson(
              path.join(libRoot, 'thonnas-package.json'),
              cursorManifestWithPrerequisite(true),
            );
            return { libRoot, version: '0.1.6' };
          },
          runInitHook: async () => {
            throw new Error(
              'Provider init_hook failed: THONNAS_AI_PREREQ:path_command|cursor-agent|cursor-agent CLI not found on PATH.',
            );
          },
          runPrerequisiteInstall,
          probePathCommand,
        },
      ),
    ).rejects.toMatchObject({
      name: 'AiBootstrapError',
      message: expect.stringMatching(/Installer succeeded[\s\S]*thonnas ai init --ai-provider-lib ai-provider-cursor/),
    });

    expect(isAiReady(projectRoot)).toBe(false);
    infoSpy.mockRestore();
  });

  it('prompts for API key when post-install hook reports Authentication required', async () => {
    let hookCalls = 0;
    const promptInput = jest.fn().mockResolvedValue('cursor-key-from-prompt');
    const runPrerequisiteInstall = jest.fn().mockResolvedValue(0);
    const probePathCommand = jest.fn().mockReturnValue(true);
    const infoSpy = jest.spyOn(Logger, 'info').mockImplementation(() => undefined);
    const priorKey = process.env.CURSOR_API_KEY;

    try {
      delete process.env.CURSOR_API_KEY;

      const result = await bootstrapAiProvider(
        {
          projectRoot,
          selected: {
            key: 'ai-provider-cursor',
            package: '@thonnas/ai-provider-cursor',
            display_name: 'Cursor',
          },
          quiet: true,
          yesInstallTools: true,
          promptInput,
        },
        {
          acquireLib: async (opts) => {
            const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', 'ai-provider-cursor');
            await fs.ensureDir(path.dirname(libRoot));
            await fs.copy(path.join(FIXTURES, 'mock-lib-inputs'), libRoot);
            await fs.writeJson(
              path.join(libRoot, 'thonnas-package.json'),
              cursorManifestWithPrerequisite(true),
            );
            return { libRoot, version: '0.1.6' };
          },
          keychainAdapter: keychain,
        runInitHook: async (_libRoot, _manifest, ctx) => {
            hookCalls += 1;
            if (hookCalls === 1) {
              throw new Error(
                'Provider init_hook failed: THONNAS_AI_PREREQ:path_command|cursor-agent|cursor-agent CLI not found on PATH.',
              );
            }
            if (!ctx.inputs.api_key) {
              throw new Error(
                'Provider init_hook failed: cursor-agent failed (exit 1): Error: Authentication required. Please run agent login',
              );
            }
            return { ran: true };
          },
          loadRuntime: async () => ({
            defaultModel: 'auto',
            isAvailable: async () => true,
            merge: async () => ({ ok: false, error: 'unused' }),
          }),
          runPrerequisiteInstall,
          probePathCommand,
        },
      );

      expect(result.provider).toBe('ai-provider-cursor');
      expect(hookCalls).toBe(3);
      expect(promptInput).toHaveBeenCalledTimes(1);
      // FEAT-020: the key set during auth retry does not outlive the bootstrap
      expect(process.env.CURSOR_API_KEY).toBeUndefined();
      expect(isAiReady(projectRoot)).toBe(true);
      expect(await fs.pathExists(aiProviderSecretsPath(projectRoot))).toBe(false);
      expect(await readAiKeychainSecrets(keychain, 'ai-provider-cursor', ['api_key'])).toEqual({ api_key: 'cursor-key-from-prompt' });
    } finally {
      if (priorKey === undefined) {
        delete process.env.CURSOR_API_KEY;
      } else {
        process.env.CURSOR_API_KEY = priorKey;
      }
      infoSpy.mockRestore();
    }
  });

  it('does not auto-install under --ni', async () => {
    const runPrerequisiteInstall = jest.fn();

    await expect(
      bootstrapAiProvider(
        {
          projectRoot,
          selected: {
            key: 'ai-provider-cursor',
            package: '@thonnas/ai-provider-cursor',
            display_name: 'Cursor',
          },
          quiet: true,
          ni: true,
          yesInstallTools: true,
        },
        {
          acquireLib: async (opts) => {
            const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', 'ai-provider-cursor');
            await fs.ensureDir(path.dirname(libRoot));
            await fs.copy(path.join(FIXTURES, 'mock-lib-inputs'), libRoot);
            await fs.writeJson(
              path.join(libRoot, 'thonnas-package.json'),
              cursorManifestWithPrerequisite(true),
            );
            return { libRoot, version: '0.1.6' };
          },
          runInitHook: async () => {
            throw new Error(
              'THONNAS_AI_PREREQ:path_command|cursor-agent|cursor-agent CLI not found on PATH.',
            );
          },
          runPrerequisiteInstall,
        },
      ),
    ).rejects.toThrow(/cursor-agent CLI not found/);

    expect(runPrerequisiteInstall).not.toHaveBeenCalled();
  });

  it('does not auto-install under --json', async () => {
    const runPrerequisiteInstall = jest.fn();

    await expect(
      bootstrapAiProvider(
        {
          projectRoot,
          selected: {
            key: 'ai-provider-cursor',
            package: '@thonnas/ai-provider-cursor',
            display_name: 'Cursor',
          },
          quiet: true,
          json: true,
          yesInstallTools: true,
        },
        {
          acquireLib: async (opts) => {
            const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', 'ai-provider-cursor');
            await fs.ensureDir(path.dirname(libRoot));
            await fs.copy(path.join(FIXTURES, 'mock-lib-inputs'), libRoot);
            await fs.writeJson(
              path.join(libRoot, 'thonnas-package.json'),
              cursorManifestWithPrerequisite(true),
            );
            return { libRoot, version: '0.1.6' };
          },
          runInitHook: async () => {
            throw new Error(
              'THONNAS_AI_PREREQ:path_command|cursor-agent|cursor-agent CLI not found on PATH.',
            );
          },
          runPrerequisiteInstall,
        },
      ),
    ).rejects.toThrow(/cursor-agent CLI not found/);

    expect(runPrerequisiteInstall).not.toHaveBeenCalled();
  });

  it('does not offer auto-install when auto_install is false', async () => {
    const runPrerequisiteInstall = jest.fn();
    const confirmRunPrerequisiteInstall = jest.fn().mockResolvedValue(true);

    await expect(
      bootstrapAiProvider(
        {
          projectRoot,
          selected: {
            key: 'ai-provider-ollama',
            package: '@thonnas/ai-provider-ollama',
            display_name: 'Ollama',
          },
          quiet: true,
          confirmRunPrerequisiteInstall,
        },
        {
          acquireLib: async (opts) => {
            const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', 'ai-provider-ollama');
            await fs.ensureDir(path.dirname(libRoot));
            await fs.copy(path.join(FIXTURES, 'mock-lib-inputs'), libRoot);
            await fs.writeJson(path.join(libRoot, 'thonnas-package.json'), {
              name: '@thonnas/ai-provider-ollama',
              version: '0.1.0',
              thonnas: {
                key: 'ai-provider-ollama',
                package_type: 'lib',
                lib_type: 'ai-provider',
                ai_provider: {
                  display_name: 'Ollama',
                  default_model: 'llama3',
                  rules_format: 'agentsmd',
                  runtime_entry: 'dist/runtime.js',
                  init_hook: 'dist/init.js',
                  prerequisite: {
                    kind: 'http_service',
                    auto_install: false,
                    docs_url: 'https://ollama.com/download',
                    setup_instructions: ['Start ollama'],
                  },
                },
              },
            });
            return { libRoot, version: '0.1.0' };
          },
          runInitHook: async () => {
            throw new Error(
              'THONNAS_AI_PREREQ:http_service|http://127.0.0.1:11434|daemon down',
            );
          },
          runPrerequisiteInstall,
        },
      ),
    ).rejects.toThrow(/daemon down/);

    expect(runPrerequisiteInstall).not.toHaveBeenCalled();
    expect(confirmRunPrerequisiteInstall).not.toHaveBeenCalled();
  });
});

