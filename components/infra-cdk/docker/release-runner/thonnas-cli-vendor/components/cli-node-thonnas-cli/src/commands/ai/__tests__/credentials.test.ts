import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import { runAiLogout, runAiStatus } from '../credentials';
import { aiProviderSecretsPath } from '../../../lib/ai-provider-host/init-persist';
import { writeAiKeychainSecrets } from '../../../lib/ai-provider-host/ai-credential-store';
import { createMemoryAdapter } from '../../../config/resolution/keychain/adapter-memory';
import type { AiProviderManifest } from '../../../lib/ai-provider-host/manifest-types';

const PROVIDER = 'ai-provider-claude';
const KEY = 'sk-super-secret-value';

const manifest: AiProviderManifest = {
  display_name: 'Claude',
  default_model: 'm',
  rules_format: 'claudemd',
  runtime_entry: 'dist/runtime.js',
  inputs: [{ name: 'api_key', secret: true, required: false, env_alias: 'ANTHROPIC_API_KEY', prompt: 'key' }],
  auth_methods: [
    { id: 'api_key', label: 'API key', input: 'api_key' },
    { id: 'cli_login', label: 'CLI login', login_command: ['claude', 'login'] },
  ],
};

describe('thonnas ai status / logout (FEAT-020)', () => {
  let projectRoot: string;
  let keychain: ReturnType<typeof createMemoryAdapter>;
  let lines: string[];
  let json: unknown[];

  const deps = (env: NodeJS.ProcessEnv = {}, authMethod?: string) => ({
    resolveProvider: async () => ({ providerKey: PROVIDER, libRoot: '/tmp/lib', manifest }),
    credentialDeps: {
      adapter: keychain,
      env,
      loadPrefs: async () => (authMethod ? { ai_provider_inputs: { [PROVIDER]: { auth_method: authMethod } } } : {}),
    },
    log: (line: string) => lines.push(line),
    logJson: (payload: unknown) => json.push(payload),
  });

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-ai-cred-'));
    keychain = createMemoryAdapter();
    lines = [];
    json = [];
  });

  afterEach(async () => {
    await fs.remove(projectRoot);
  });

  it('reports the keychain as the source and never prints the key', async () => {
    await writeAiKeychainSecrets(keychain, PROVIDER, { api_key: KEY });
    const status = await runAiStatus({ projectRoot }, deps({}, 'api_key'));
    expect(status.secrets).toEqual([{ name: 'api_key', envAlias: 'ANTHROPIC_API_KEY', source: 'os-keychain' }]);
    expect(lines.join('\n')).toContain('OS keychain');
    expect(lines.join('\n')).not.toContain(KEY);

    await runAiStatus({ projectRoot, json: true }, deps({}, 'api_key'));
    expect(JSON.stringify(json)).not.toContain(KEY);
  });

  it('prefers the environment, then reports CLI login or missing', async () => {
    expect((await runAiStatus({ projectRoot }, deps({ ANTHROPIC_API_KEY: KEY }))).secrets[0].source).toBe('environment');
    expect((await runAiStatus({ projectRoot }, deps({}, 'cli_login'))).secrets[0].source).toBe('cli-login');
    expect((await runAiStatus({ projectRoot }, deps({}, 'api_key'))).secrets[0].source).toBe('missing');
    expect(lines.join('\n')).not.toContain(KEY);
  });

  it('reports a legacy plaintext file', async () => {
    await fs.ensureDir(path.dirname(aiProviderSecretsPath(projectRoot)));
    await fs.writeJson(aiProviderSecretsPath(projectRoot), { [PROVIDER]: { api_key: KEY } });
    const status = await runAiStatus({ projectRoot }, deps());
    expect(status.secrets[0].source).toBe('plaintext-file');
    expect(lines.join('\n')).toContain('moved into the OS keychain');
  });

  it('--verify runs the provider verify step with the stored key exposed only for that call', async () => {
    await writeAiKeychainSecrets(keychain, PROVIDER, { api_key: KEY });
    const env: NodeJS.ProcessEnv = {};
    const withVerify = { ...manifest, verify_hook: 'dist/verify.js' };
    let seenDuring: string | undefined;
    const base = deps(env, 'api_key');
    const status = await runAiStatus(
      { projectRoot, verify: true },
      {
        ...base,
        resolveProvider: async () => ({ providerKey: PROVIDER, libRoot: '/tmp/lib', manifest: withVerify }),
        runVerifyHook: async () => {
          seenDuring = env.ANTHROPIC_API_KEY;
          return { ran: true };
        },
      },
    );
    expect(status.verify).toEqual({ result: 'verified' });
    expect(seenDuring).toBe(KEY);
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(lines.join('\n')).not.toContain(KEY);
  });

  it('--verify reports a failure with a non-zero exit, and "not checked" without a verify step', async () => {
    const priorExit = process.exitCode;
    try {
      const withVerify = { ...manifest, verify_hook: 'dist/verify.js' };
      const failed = await runAiStatus(
        { projectRoot, verify: true },
        {
          ...deps({}, 'cli_login'),
          resolveProvider: async () => ({ providerKey: PROVIDER, libRoot: '/tmp/lib', manifest: withVerify }),
          runVerifyHook: async () => {
            throw new Error('Authentication required: OAuth session expired');
          },
        },
      );
      expect(failed.verify?.result).toBe('failed');
      expect(process.exitCode).toBe(1);
      expect(lines.join('\n')).toContain('Verified:      NO.');
    } finally {
      process.exitCode = priorExit;
    }
    const none = await runAiStatus({ projectRoot, verify: true }, deps({}, 'cli_login'));
    expect(none.verify).toEqual({ result: 'unsupported' });
  });

  it('logout removes the key from the keychain and the legacy file', async () => {
    await writeAiKeychainSecrets(keychain, PROVIDER, { api_key: KEY });
    await fs.ensureDir(path.dirname(aiProviderSecretsPath(projectRoot)));
    await fs.writeJson(aiProviderSecretsPath(projectRoot), { [PROVIDER]: { api_key: KEY } });

    const result = await runAiLogout({ projectRoot }, deps());
    expect(result).toEqual({ provider: PROVIDER, removed: ['api_key'] });
    expect(keychain.dump().size).toBe(0);
    expect(await fs.pathExists(aiProviderSecretsPath(projectRoot))).toBe(false);
    expect(lines.join('\n')).toContain('claude login');

    lines = [];
    await runAiLogout({ projectRoot }, deps());
    expect(lines.join('\n')).toContain('nothing to remove');
  });
});

