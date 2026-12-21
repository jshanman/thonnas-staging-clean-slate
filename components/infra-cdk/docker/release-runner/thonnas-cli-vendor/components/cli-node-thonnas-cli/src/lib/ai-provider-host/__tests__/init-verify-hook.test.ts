import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import { bootstrapAiProvider } from '../init-bootstrap';
import type { BootstrapAiProviderDeps, BootstrapAiProviderOptions } from '../init-bootstrap';
import { ConfigManager } from '../../config-manager';
import { createMemoryAdapter } from '../../../config/resolution/keychain/adapter-memory';
import type { AiProviderManifest } from '../manifest-types';

const FIXTURES = path.join(__dirname, '..', '..', '__tests__', 'fixtures', 'ai-provider-host');
const PROVIDER = 'ai-provider-claude';

const manifest: AiProviderManifest = {
  display_name: 'Claude',
  default_model: 'sonnet',
  rules_format: 'claudemd',
  runtime_entry: 'dist/runtime.js',
  init_hook: 'dist/init.js',
  verify_hook: 'dist/verify.js',
  inputs: [
    { name: 'api_key', secret: true, required: false, env_alias: 'ANTHROPIC_API_KEY', prompt: 'Anthropic API key' },
  ],
  auth_methods: [
    { id: 'api_key', label: 'API key', input: 'api_key' },
    { id: 'cli_login', label: 'CLI login', login_command: ['claude', 'auth', 'login'] },
  ],
};

// @intent The verify step is standard: runs after sign-in, drives auth recovery, and is a no-op when absent or skipped
describe('AI init verify step (verify_hook)', () => {
  let projectRoot: string;
  let originalCwd: string;
  let keychain: ReturnType<typeof createMemoryAdapter>;
  let savedCi: string | undefined;

  beforeEach(async () => {
    savedCi = process.env.CI;
    delete process.env.CI;
    keychain = createMemoryAdapter();
    originalCwd = process.cwd();
    projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-verify-hook-'));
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
    if (savedCi === undefined) delete process.env.CI;
    else process.env.CI = savedCi;
    delete process.env.ANTHROPIC_API_KEY;
    process.chdir(originalCwd);
    ConfigManager.clearCache();
    fs.removeSync(projectRoot);
  });

  function run(
    providerManifest: AiProviderManifest,
    options: Partial<BootstrapAiProviderOptions>,
    extra: Partial<BootstrapAiProviderDeps>,
  ) {
    return bootstrapAiProvider(
      {
        projectRoot,
        selected: { key: PROVIDER, package: '@thonnas/ai-provider-claude', display_name: 'Claude' },
        quiet: true,
        ...options,
      },
      {
        acquireLib: async (opts) => {
          const libRoot = path.join(opts.projectRoot, '.thonnas', 'libs', PROVIDER);
          await fs.ensureDir(path.dirname(libRoot));
          await fs.copy(path.join(FIXTURES, 'mock-lib-inputs'), libRoot);
          await fs.writeJson(path.join(libRoot, 'thonnas-package.json'), {
            name: '@thonnas/ai-provider-claude',
            version: '0.2.0',
            thonnas: { key: PROVIDER, package_type: 'lib', lib_type: 'ai-provider', ai_provider: providerManifest },
          });
          return { libRoot, version: '0.2.0' };
        },
        keychainAdapter: keychain,
        runInitHook: async () => ({ ran: true }),
        loadRuntime: async () => ({
          defaultModel: 'sonnet',
          isAvailable: async () => true,
          merge: async () => ({ ok: false, error: 'unused' }),
        }),
        ...extra,
      },
    );
  }

  it('runs the verify hook after the init hook, with the resolved inputs', async () => {
    const order: string[] = [];
    await run(
      manifest,
      { ni: true, env: { ANTHROPIC_API_KEY: 'sk-env-key-1234567890' } },
      {
        runInitHook: async () => {
          order.push('init');
          return { ran: true };
        },
        runVerifyHook: async (_l, _m, ctx) => {
          order.push('verify');
          expect(ctx.inputs.api_key).toBe('sk-env-key-1234567890');
          return { ran: true };
        },
      },
    );
    expect(order).toEqual(['init', 'verify']);
  });

  it('is a no-op for a provider without verify_hook, and when skipped', async () => {
    const runVerifyHook = jest.fn(async () => ({ ran: true }));
    const { verify_hook: _omit, ...noVerify } = manifest;
    await run(noVerify, { ni: true, env: { ANTHROPIC_API_KEY: 'sk-env-key-1234567890' } }, { runVerifyHook });
    await run(manifest, { ni: true, skipVerify: true, env: { ANTHROPIC_API_KEY: 'sk-env-key-1234567890' } }, { runVerifyHook });
    await run(
      manifest,
      { ni: true, env: { ANTHROPIC_API_KEY: 'sk-env-key-1234567890', THONNAS_AI_SKIP_VERIFY: '1' } },
      { runVerifyHook },
    );
    expect(runVerifyHook).not.toHaveBeenCalled();
  });

  it('a rejected key re-offers the auth methods and only the working key is stored', async () => {
    const promptInput = jest
      .fn()
      .mockResolvedValueOnce('sk-bad-key-0000000000')
      .mockResolvedValueOnce('sk-good-key-1111111111');
    const seen: Array<string | undefined> = [];
    await run(
      manifest,
      { env: {}, promptAuthMethod: async () => 'api_key', promptInput },
      {
        runVerifyHook: async (_l, _m, ctx) => {
          seen.push(ctx.inputs.api_key);
          if (ctx.inputs.api_key !== 'sk-good-key-1111111111') {
            throw new Error('Authentication required: Invalid API key');
          }
          return { ran: true };
        },
      },
    );
    expect(seen).toEqual(['sk-bad-key-0000000000', 'sk-good-key-1111111111']);
    const stored = [...keychain.dump().values()].join('|');
    expect(stored).not.toContain('sk-bad-key');
    expect(keychain.dump().size).toBe(1);
  });

  it('a rejected key fails setup under --ni and stores nothing', async () => {
    await expect(
      run(
        manifest,
        { ni: true, env: { THONNAS_AI_AUTH_METHOD: 'preauthenticated' } },
        {
          runVerifyHook: async () => {
            throw new Error('Authentication required: OAuth session expired');
          },
        },
      ),
    ).rejects.toThrow(/Authentication required/);
    expect(keychain.dump().size).toBe(0);
  });

  it('a non-auth verify failure (offline) warns and lets setup finish', async () => {
    const result = await run(
      manifest,
      { ni: true, env: { ANTHROPIC_API_KEY: 'sk-env-key-1234567890' } },
      {
        runVerifyHook: async () => {
          throw new Error('getaddrinfo ENOTFOUND api.anthropic.com');
        },
      },
    );
    expect(result.provider).toBe(PROVIDER);
  });

  it('the auth probe claims "already signed in" only when the provider answers, and asks it once', async () => {
    const probing: AiProviderManifest = { ...manifest, auth_probe: 'init_hook' };
    const runVerifyHook = jest.fn(async () => ({ ran: true }));
    const promptAuthMethod = jest.fn();
    await run(probing, { env: {}, promptAuthMethod }, { runVerifyHook });
    expect(promptAuthMethod).not.toHaveBeenCalled();
    expect(runVerifyHook).toHaveBeenCalledTimes(1);

    // Status says signed in, but the provider cannot answer (any reason): do not claim it, ask instead
    const failing = jest
      .fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue({ ran: true });
    const ask = jest.fn(async () => 'preauthenticated');
    await run(probing, { env: {}, promptAuthMethod: ask }, { runVerifyHook: failing });
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

