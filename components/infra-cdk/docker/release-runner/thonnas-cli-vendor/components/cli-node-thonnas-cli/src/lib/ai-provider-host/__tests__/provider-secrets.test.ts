import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import {
  buildProviderSecretEnv,
  loadProviderSecretEnv,
  usesCliLogin,
  withProviderSecretEnv,
  wrapRuntimeWithSecretEnv,
} from '../provider-secrets';
import {
  aiProviderSecretsPath,
  migrateLegacyAiSecrets,
  persistAiProviderConfig,
  removeAiProviderConfig,
} from '../init-persist';
import {
  AI_KEYCHAIN_SERVICE,
  AiCredentialStoreError,
  readAiKeychainSecrets,
  writeAiKeychainSecrets,
} from '../ai-credential-store';
import { createMemoryAdapter } from '../../../config/resolution/keychain/adapter-memory';
import { KeychainError, type KeychainAdapter } from '../../../config/resolution/keychain/types';
import { ConfigManager } from '../../config-manager';
import type { AiProviderManifest } from '../manifest-types';
import type { AiProviderRuntime } from '../contract';

const PROVIDER = 'ai-provider-cursor';

const manifest: AiProviderManifest = {
  display_name: 'Cursor',
  default_model: 'auto',
  rules_format: 'cursor',
  runtime_entry: 'dist/runtime.js',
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
    { id: 'cli_login', label: 'CLI login', login_command: ['cursor-agent', 'login'] },
  ],
};

async function writeLegacy(projectRoot: string, data: unknown): Promise<void> {
  await fs.ensureDir(path.dirname(aiProviderSecretsPath(projectRoot)));
  await fs.writeFile(
    aiProviderSecretsPath(projectRoot),
    typeof data === 'string' ? data : JSON.stringify(data),
  );
}

describe('AI provider secrets (FEAT-020)', () => {
  let projectRoot: string;
  let originalCwd: string;
  let keychain: ReturnType<typeof createMemoryAdapter>;

  beforeEach(async () => {
    originalCwd = process.cwd();
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-provider-secrets-'));
    await fs.ensureDir(path.join(projectRoot, 'project', 'preferences'));
    process.chdir(projectRoot);
    ConfigManager.clearCache();
    keychain = createMemoryAdapter();
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    ConfigManager.clearCache();
    await fs.remove(projectRoot);
  });

  describe('buildProviderSecretEnv', () => {
    it('never overwrites a value the environment already holds', () => {
      expect(buildProviderSecretEnv(manifest, { api_key: 'stored' }, { CURSOR_API_KEY: 'existing' })).toEqual({});
      expect(buildProviderSecretEnv(manifest, { api_key: 'stored' }, {})).toEqual({ CURSOR_API_KEY: 'stored' });
    });
  });

  describe('persistAiProviderConfig', () => {
    it('stores a typed key in the keychain at user scope and writes no file', async () => {
      const result = await persistAiProviderConfig(
        projectRoot,
        PROVIDER,
        { values: { api_key: 'typed' }, secrets: { api_key: 'typed' }, nonSecrets: {} },
        { adapter: keychain, env: {} },
      );
      expect(result).toEqual({ backend: 'os-keychain', storedSecrets: ['api_key'], envSuppliedSecrets: [] });
      expect(await fs.pathExists(aiProviderSecretsPath(projectRoot))).toBe(false);
      expect([...keychain.dump().keys()]).toEqual([`${AI_KEYCHAIN_SERVICE}\u0000${PROVIDER}:api_key`]);
      expect(await readAiKeychainSecrets(keychain, PROVIDER, ['api_key'])).toEqual({ api_key: 'typed' });
    });

    it('does not store a key that came from the environment', async () => {
      const result = await persistAiProviderConfig(
        projectRoot,
        PROVIDER,
        { values: { api_key: 'from-env' }, secrets: { api_key: 'from-env' }, nonSecrets: {}, envSupplied: ['api_key'] },
        { adapter: keychain, env: {} },
      );
      expect(result).toEqual({ backend: 'none', storedSecrets: [], envSuppliedSecrets: ['api_key'] });
      expect(keychain.dump().size).toBe(0);
      expect(await fs.pathExists(aiProviderSecretsPath(projectRoot))).toBe(false);
    });

    it('refuses a typed key when no keychain is in use and plaintext was not accepted', async () => {
      await expect(
        persistAiProviderConfig(
          projectRoot,
          PROVIDER,
          { values: { api_key: 'typed' }, secrets: { api_key: 'typed' }, nonSecrets: {} },
          { adapter: keychain, env: { CI: 'true' } },
        ),
      ).rejects.toBeInstanceOf(AiCredentialStoreError);
      expect(await fs.pathExists(aiProviderSecretsPath(projectRoot))).toBe(false);
      expect(keychain.dump().size).toBe(0);
    });

    it('writes the plaintext file only on explicit opt-in', async () => {
      const result = await persistAiProviderConfig(
        projectRoot,
        PROVIDER,
        { values: { api_key: 'typed' }, secrets: { api_key: 'typed' }, nonSecrets: {} },
        { adapter: null, env: { THONNAS_PLAINTEXT_SECRET_FILES: '1' } },
      );
      expect(result.backend).toBe('plaintext-file');
      expect(await fs.readJson(aiProviderSecretsPath(projectRoot))).toEqual({ [PROVIDER]: { api_key: 'typed' } });
    });

    it('leaves a corrupt plaintext file untouched', async () => {
      await writeLegacy(projectRoot, '{ not json');
      await expect(
        persistAiProviderConfig(
          projectRoot,
          PROVIDER,
          { values: { api_key: 'typed' }, secrets: { api_key: 'typed' }, nonSecrets: {} },
          { adapter: null, env: { THONNAS_PLAINTEXT_SECRET_FILES: '1' } },
        ),
      ).rejects.toThrow(/not valid JSON/);
      expect(await fs.readFile(aiProviderSecretsPath(projectRoot), 'utf-8')).toBe('{ not json');
    });

    it('does not fall back to plaintext over a locked keychain', async () => {
      const locked: KeychainAdapter = {
        ...createMemoryAdapter(),
        isAvailable: async () => {
          throw new KeychainError('locked', 'The keychain is locked.');
        },
      };
      await expect(
        persistAiProviderConfig(
          projectRoot,
          PROVIDER,
          { values: { api_key: 'typed' }, secrets: { api_key: 'typed' }, nonSecrets: {} },
          { adapter: locked, env: { THONNAS_PLAINTEXT_SECRET_FILES: '1' } },
        ),
      ).rejects.toBeInstanceOf(KeychainError);
      expect(await fs.pathExists(aiProviderSecretsPath(projectRoot))).toBe(false);
    });
  });

  describe('removeAiProviderConfig', () => {
    it('removes the stored key and can keep the provider choice', async () => {
      await persistAiProviderConfig(
        projectRoot,
        PROVIDER,
        { values: { api_key: 'typed' }, secrets: { api_key: 'typed' }, nonSecrets: { auth_method: 'api_key' } },
        { adapter: keychain, env: {} },
      );
      await removeAiProviderConfig(projectRoot, PROVIDER, {
        adapter: keychain,
        env: {},
        secretNames: ['api_key'],
        keepPreferences: true,
      });
      expect(keychain.dump().size).toBe(0);
      ConfigManager.clearCache();
      expect((await ConfigManager.loadPreferences()).default_ai_provider_lib).toBe(PROVIDER);
    });
  });

  describe('legacy plaintext file', () => {
    it('is moved into the keychain and deleted on first read', async () => {
      await writeLegacy(projectRoot, { [PROVIDER]: { api_key: 'disk-key' }, 'ai-provider-claude': { api_key: 'other' } });
      const env = await loadProviderSecretEnv(projectRoot, PROVIDER, manifest, { adapter: keychain, env: {} });
      expect(env).toEqual({ CURSOR_API_KEY: 'disk-key' });
      expect(await fs.pathExists(aiProviderSecretsPath(projectRoot))).toBe(false);
      expect(await readAiKeychainSecrets(keychain, 'ai-provider-claude', ['api_key'])).toEqual({ api_key: 'other' });
    });

    it('is still read, and kept, when no keychain is in use', async () => {
      await writeLegacy(projectRoot, { [PROVIDER]: { api_key: 'disk-key' } });
      const env = await loadProviderSecretEnv(projectRoot, PROVIDER, manifest, { adapter: keychain, env: { CI: '1' } });
      expect(env).toEqual({ CURSOR_API_KEY: 'disk-key' });
      expect(await fs.pathExists(aiProviderSecretsPath(projectRoot))).toBe(true);
    });

    it('is left alone when corrupt', async () => {
      await writeLegacy(projectRoot, '{ not json');
      expect(await migrateLegacyAiSecrets(projectRoot, { adapter: keychain, env: {} })).toEqual({
        migrated: [],
        skipped: 'corrupt',
      });
      expect(await fs.pathExists(aiProviderSecretsPath(projectRoot))).toBe(true);
    });
  });

  describe('loadProviderSecretEnv', () => {
    it('reads the key from the keychain', async () => {
      await writeAiKeychainSecrets(keychain, PROVIDER, { api_key: 'kc-key' });
      expect(await loadProviderSecretEnv(projectRoot, PROVIDER, manifest, { adapter: keychain, env: {} })).toEqual({
        CURSOR_API_KEY: 'kc-key',
      });
    });

    it('does not touch the keychain when the environment already has the key', async () => {
      const get = jest.spyOn(keychain, 'get');
      expect(
        await loadProviderSecretEnv(projectRoot, PROVIDER, manifest, {
          adapter: keychain,
          env: { CURSOR_API_KEY: 'existing' },
        }),
      ).toEqual({});
      expect(get).not.toHaveBeenCalled();
    });

    it('skips the keychain read when the saved auth method is a CLI login', async () => {
      await writeAiKeychainSecrets(keychain, PROVIDER, { api_key: 'kc-key' });
      const get = jest.spyOn(keychain, 'get');
      expect(usesCliLogin(manifest, 'cli_login')).toBe(true);
      expect(usesCliLogin(manifest, 'api_key')).toBe(false);
      expect(
        await loadProviderSecretEnv(projectRoot, PROVIDER, manifest, {
          adapter: keychain,
          env: {},
          authMethodId: 'cli_login',
        }),
      ).toEqual({});
      expect(get).not.toHaveBeenCalled();
    });

    it('carries on without a key when the keychain cannot be read', async () => {
      const failing: KeychainAdapter = {
        ...createMemoryAdapter(),
        get: async () => {
          throw new KeychainError('locked', 'The keychain is locked.');
        },
      };
      expect(await loadProviderSecretEnv(projectRoot, PROVIDER, manifest, { adapter: failing, env: {} })).toEqual({});
    });
  });

  describe('scoped injection', () => {
    it('exposes the key only while the call runs, including parallel calls', async () => {
      const env: NodeJS.ProcessEnv = {};
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const first = withProviderSecretEnv({ CURSOR_API_KEY: 'k' }, async () => {
        await gate;
        return env.CURSOR_API_KEY;
      }, env);
      const second = await withProviderSecretEnv({ CURSOR_API_KEY: 'k' }, async () => env.CURSOR_API_KEY, env);
      expect(second).toBe('k');
      expect(env.CURSOR_API_KEY).toBe('k'); // first call still in flight
      release();
      expect(await first).toBe('k');
      expect(env.CURSOR_API_KEY).toBeUndefined();
    });

    it('removes the key even when the call throws', async () => {
      const env: NodeJS.ProcessEnv = {};
      await expect(
        withProviderSecretEnv({ CURSOR_API_KEY: 'k' }, async () => {
          throw new Error('boom');
        }, env),
      ).rejects.toThrow('boom');
      expect(env.CURSOR_API_KEY).toBeUndefined();
    });

    it('wraps every runtime call', async () => {
      const env: NodeJS.ProcessEnv = {};
      const seen: Array<string | undefined> = [];
      const runtime: AiProviderRuntime = {
        defaultModel: 'auto',
        isAvailable: async () => {
          seen.push(env.CURSOR_API_KEY);
          return true;
        },
        merge: async () => {
          seen.push(env.CURSOR_API_KEY);
          return { ok: false, error: 'unused' };
        },
        prompt: async () => {
          seen.push(env.CURSOR_API_KEY);
          return { text: 'ok' };
        },
      };
      const wrapped = wrapRuntimeWithSecretEnv(runtime, { CURSOR_API_KEY: 'k' }, env);
      await wrapped.isAvailable();
      await wrapped.merge({} as never);
      await wrapped.prompt!({} as never);
      expect(seen).toEqual(['k', 'k', 'k']);
      expect(wrapped.validateMerge).toBeUndefined();
      expect(wrapped.defaultModel).toBe('auto');
      expect(env.CURSOR_API_KEY).toBeUndefined();
    });
  });
});

