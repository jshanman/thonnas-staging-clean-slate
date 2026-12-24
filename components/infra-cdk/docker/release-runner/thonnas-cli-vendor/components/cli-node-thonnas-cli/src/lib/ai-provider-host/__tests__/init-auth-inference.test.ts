import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import { bootstrapAiProvider } from '../init-bootstrap';
import type { BootstrapAiProviderDeps, BootstrapAiProviderOptions } from '../init-bootstrap';
import {
  PREAUTHENTICATED_AUTH_METHOD,
  inferAuthMethodIdFromEnv,
  resolveAuthMethod,
} from '../init-auth-methods';
import { usesCliLogin } from '../provider-secrets';
import { aiProviderSecretsPath } from '../init-persist';
import { ConfigManager } from '../../config-manager';
import { createMemoryAdapter } from '../../../config/resolution/keychain/adapter-memory';
import type { AiProviderManifest } from '../manifest-types';

const FIXTURES = path.join(__dirname, '..', '..', '__tests__', 'fixtures', 'ai-provider-host');
const PROVIDER = 'ai-provider-cursor';

const baseManifest: AiProviderManifest = {
  display_name: 'Cursor',
  default_model: 'auto',
  rules_format: 'cursor',
  runtime_entry: 'dist/runtime.js',
  init_hook: 'dist/init.js',
  inputs: [
    { name: 'api_key', secret: true, required: false, env_alias: 'CURSOR_API_KEY', prompt: 'Cursor API key' },
  ],
  auth_methods: [
    { id: 'api_key', label: 'API key', input: 'api_key' },
    { id: 'cli_login', label: 'CLI login', login_command: ['cursor-agent', 'login'] },
  ],
};

describe('AI init without manual auth steps (FEAT-020)', () => {
  let projectRoot: string;
  let originalCwd: string;
  let keychain: ReturnType<typeof createMemoryAdapter>;

  beforeEach(async () => {
    keychain = createMemoryAdapter();
    originalCwd = process.cwd();
    projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-auth-infer-'));
    await fs.writeJson(path.join(projectRoot, 'thonnas-package.json'), {
      name: '@thonnas/test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });
    await fs.ensureDir(path.join(projectRoot, 'project', 'preferences'));
    process.chdir(projectRoot);
    ConfigManager.clearCache();
  });

  afterEach(() => {
    process.chdir(originalCwd);
    ConfigManager.clearCache();
    fs.removeSync(projectRoot);
  });

  function run(
    manifest: AiProviderManifest,
    options: Partial<BootstrapAiProviderOptions>,
    runInitHook: NonNullable<BootstrapAiProviderDeps['runInitHook']>,
    extra: Partial<BootstrapAiProviderDeps> = {},
  ) {
    return bootstrapAiProvider(
      {
        projectRoot,
        selected: { key: PROVIDER, package: '@thonnas/ai-provider-cursor', display_name: 'Cursor' },
        quiet: true,
        ...options,
      },
      {
        acquireLib: async (opts) => {
          const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', PROVIDER);
          await fs.ensureDir(path.dirname(libRoot));
          await fs.copy(path.join(FIXTURES, 'mock-lib-inputs'), libRoot);
          await fs.writeJson(path.join(libRoot, 'thonnas-package.json'), {
            name: '@thonnas/ai-provider-cursor',
            version: '0.2.0',
            thonnas: { key: PROVIDER, package_type: 'lib', lib_type: 'ai-provider', ai_provider: manifest },
          });
          return { libRoot, version: '0.2.0' };
        },
        keychainAdapter: keychain,
        runInitHook,
        loadRuntime: async () => ({
          defaultModel: 'auto',
          isAvailable: async () => true,
          merge: async () => ({ ok: false, error: 'unused' }),
        }),
        ...extra,
      },
    );
  }

  async function savedAuthMethod(): Promise<string | undefined> {
    ConfigManager.clearCache();
    return (await ConfigManager.loadPreferences()).ai_provider_inputs?.[PROVIDER]?.auth_method;
  }

  it('infers the key method from the environment', () => {
    expect(inferAuthMethodIdFromEnv(baseManifest, { CURSOR_API_KEY: 'k' })).toBe('api_key');
    expect(inferAuthMethodIdFromEnv(baseManifest, {})).toBeUndefined();
  });

  it('needs no auth_method under --ni when the key is in the environment, and stores nothing', async () => {
    const promptAuthMethod = jest.fn();
    await run(
      baseManifest,
      { ni: true, env: { CURSOR_API_KEY: 'env-key' }, promptAuthMethod },
      async (_l, _m, ctx) => {
        expect(ctx.inputs.api_key).toBe('env-key');
        return { ran: true };
      },
    );
    expect(promptAuthMethod).not.toHaveBeenCalled();
    expect(await savedAuthMethod()).toBe('api_key');
    expect(keychain.dump().size).toBe(0);
    expect(await fs.pathExists(aiProviderSecretsPath(projectRoot))).toBe(false);
  });

  it('does not ask interactively either when the key is in the environment', async () => {
    const promptAuthMethod = jest.fn();
    const promptInput = jest.fn();
    await run(baseManifest, { env: { CURSOR_API_KEY: 'env-key' }, promptAuthMethod, promptInput }, async () => ({
      ran: true,
    }));
    expect(promptAuthMethod).not.toHaveBeenCalled();
    expect(promptInput).not.toHaveBeenCalled();
  });

  it('accepts the built-in preauthenticated method under --ni and stores nothing', async () => {
    const runCliLogin = jest.fn();
    await run(
      baseManifest,
      { ni: true, env: { THONNAS_AI_AUTH_METHOD: 'preauthenticated' } },
      async (_l, _m, ctx) => {
        expect(ctx.inputs.api_key).toBeUndefined();
        expect(ctx.inputs.auth_method).toBe('preauthenticated');
        return { ran: true };
      },
      { runCliLogin },
    );
    expect(runCliLogin).not.toHaveBeenCalled();
    expect(await savedAuthMethod()).toBe('preauthenticated');
    expect(keychain.dump().size).toBe(0);
    expect(usesCliLogin(baseManifest, 'preauthenticated')).toBe(true);
  });

  it('offers "already signed in" in the interactive list', async () => {
    const promptAuthMethod = jest.fn(async (methods: Array<{ id: string }>) => {
      expect(methods.map((m) => m.id)).toEqual(['api_key', 'cli_login', 'preauthenticated']);
      return 'preauthenticated';
    });
    await run(baseManifest, { env: {}, promptAuthMethod }, async () => ({ ran: true }));
    expect(await savedAuthMethod()).toBe('preauthenticated');
  });

  it('detects an already signed-in provider when the lib declares auth_probe', async () => {
    const promptAuthMethod = jest.fn();
    let calls = 0;
    await run({ ...baseManifest, auth_probe: 'init_hook' }, { ni: true, env: {}, promptAuthMethod }, async () => {
      calls += 1;
      return { ran: true };
    });
    expect(calls).toBe(2); // the probe, then the normal hook run
    expect(promptAuthMethod).not.toHaveBeenCalled();
    expect(await savedAuthMethod()).toBe('preauthenticated');
  });

  it('falls back to asking when the probe says the provider is not signed in', async () => {
    const promptAuthMethod = jest.fn(async () => 'api_key');
    const promptInput = jest.fn(async () => 'typed-key');
    await run(
      { ...baseManifest, auth_probe: 'init_hook' },
      { env: {}, promptAuthMethod, promptInput },
      async (_l, _m, ctx) => {
        if (!ctx.inputs.api_key) throw new Error('Authentication required');
        return { ran: true };
      },
    );
    expect(promptAuthMethod).toHaveBeenCalledTimes(1);
    expect(await savedAuthMethod()).toBe('api_key');
    expect(keychain.dump().size).toBe(1);
  });

  it('does not probe a lib that has not declared auth_probe', async () => {
    let calls = 0;
    await expect(
      run(baseManifest, { ni: true, env: {} }, async () => {
        calls += 1;
        return { ran: true };
      }),
    ).rejects.toThrow(/auth_method is required under --ni/);
    expect(calls).toBe(0);
  });

  it('still honours a preauthenticated choice when the lib declares one method', async () => {
    const single = [{ id: 'api_key', label: 'API key', input: 'api_key' }];
    expect(
      (await resolveAuthMethod({ methods: single, extraMethods: [PREAUTHENTICATED_AUTH_METHOD], preferredId: 'preauthenticated' })).id,
    ).toBe('preauthenticated');
    expect((await resolveAuthMethod({ methods: single, extraMethods: [PREAUTHENTICATED_AUTH_METHOD] })).id).toBe('api_key');
  });
});

