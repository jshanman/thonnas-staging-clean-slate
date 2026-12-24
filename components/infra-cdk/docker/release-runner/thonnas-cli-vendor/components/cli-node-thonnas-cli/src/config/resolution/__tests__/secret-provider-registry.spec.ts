import { describe, expect, it, beforeAll, afterAll, beforeEach } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

describe('SecretProviderRegistry', () => {
  let tmpDir: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'secret-provider-test-'));
  });

  afterAll(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  describe('EnvFileSecretProvider behavior', () => {
    let componentDir: string;

    beforeEach(async () => {
      componentDir = path.join(tmpDir, 'test-component-' + Date.now());
      await fs.mkdir(componentDir, { recursive: true });
    });

    it('reads existing secret from .env.{env} file', async () => {
      await fs.writeFile(
        path.join(componentDir, '.env.development'),
        'SECRET__MY_PASSWORD=supersecret123\nOTHER_VAR=value',
        'utf-8',
      );

      const { SecretProviderRegistry } = await import('../secret-provider-registry');
      const projectRoot = tmpDir;
      await fs.mkdir(path.join(projectRoot, 'components'), { recursive: true });
      const registry = await SecretProviderRegistry.create(projectRoot);
      
      const result = await registry.resolve({
        componentKey: 'test-component',
        componentInstanceKey: 'test-component',
        secretName: 'MY_PASSWORD',
        env: 'development',
        componentDir,
      });

      expect(result).toBe('supersecret123');
    });

    it('returns undefined when .env file does not exist', async () => {
      const { SecretProviderRegistry } = await import('../secret-provider-registry');
      const projectRoot = tmpDir;
      const registry = await SecretProviderRegistry.create(projectRoot);
      
      const result = await registry.resolve({
        componentKey: 'test-component',
        componentInstanceKey: 'test-component',
        secretName: 'NONEXISTENT_SECRET',
        env: 'staging',
        componentDir,
      });

      expect(result).toBeUndefined();
    });

    it('handles double-quoted values', async () => {
      await fs.writeFile(
        path.join(componentDir, '.env.development'),
        'SECRET__QUOTED_SECRET="value with spaces"',
        'utf-8',
      );

      const { SecretProviderRegistry } = await import('../secret-provider-registry');
      const projectRoot = tmpDir;
      const registry = await SecretProviderRegistry.create(projectRoot);
      
      const result = await registry.resolve({
        componentKey: 'test-component',
        componentInstanceKey: 'test-component',
        secretName: 'QUOTED_SECRET',
        env: 'development',
        componentDir,
      });

      expect(result).toBe('value with spaces');
    });

    it('handles values with equals signs', async () => {
      await fs.writeFile(
        path.join(componentDir, '.env.development'),
        'SECRET__BASE64_KEY=abc123==def456==',
        'utf-8',
      );

      const { SecretProviderRegistry } = await import('../secret-provider-registry');
      const projectRoot = tmpDir;
      const registry = await SecretProviderRegistry.create(projectRoot);
      
      const result = await registry.resolve({
        componentKey: 'test-component',
        componentInstanceKey: 'test-component',
        secretName: 'BASE64_KEY',
        env: 'development',
        componentDir,
      });

      expect(result).toBe('abc123==def456==');
    });

    it('skips comment lines', async () => {
      await fs.writeFile(
        path.join(componentDir, '.env.development'),
        '# comment\nSECRET__REAL=value',
        'utf-8',
      );

      const { SecretProviderRegistry } = await import('../secret-provider-registry');
      const projectRoot = tmpDir;
      const registry = await SecretProviderRegistry.create(projectRoot);
      
      const result = await registry.resolve({
        componentKey: 'test-component',
        componentInstanceKey: 'test-component',
        secretName: 'REAL',
        env: 'development',
        componentDir,
      });

      expect(result).toBe('value');
    });

    it('returns undefined when componentDir is not provided', async () => {
      const { SecretProviderRegistry } = await import('../secret-provider-registry');
      const projectRoot = tmpDir;
      const registry = await SecretProviderRegistry.create(projectRoot);
      
      const result = await registry.resolve({
        componentKey: 'test-component',
        componentInstanceKey: 'test-component',
        secretName: 'MY_PASSWORD',
        env: 'development',
      });

      expect(result).toBeUndefined();
    });

    it('reads from correct environment file', async () => {
      await fs.writeFile(path.join(componentDir, '.env.development'), 'SECRET__DB_PASSWORD=devpass', 'utf-8');
      await fs.writeFile(path.join(componentDir, '.env.production'), 'SECRET__DB_PASSWORD=prodpass', 'utf-8');

      const { SecretProviderRegistry } = await import('../secret-provider-registry');
      const projectRoot = tmpDir;
      const registry = await SecretProviderRegistry.create(projectRoot);
      
      const devResult = await registry.resolve({
        componentKey: 'test-component',
        componentInstanceKey: 'test-component',
        secretName: 'DB_PASSWORD',
        env: 'development',
        componentDir,
      });

      const prodResult = await registry.resolve({
        componentKey: 'test-component',
        componentInstanceKey: 'test-component',
        secretName: 'DB_PASSWORD',
        env: 'production',
        componentDir,
      });

      expect(devResult).toBe('devpass');
      expect(prodResult).toBe('prodpass');
    });
  });

  describe('EnvSecretProvider behavior', () => {
    it('reads from process.env with highest priority', async () => {
      const testSecretName = 'TEST_PROCESS_ENV_SECRET_' + Date.now();
      process.env[testSecretName] = 'from-process-env';

      try {
        const { SecretProviderRegistry } = await import('../secret-provider-registry');
        const projectRoot = tmpDir;
        const registry = await SecretProviderRegistry.create(projectRoot);
        
        const result = await registry.resolve({
          componentKey: 'test-component',
          componentInstanceKey: 'test-component',
          secretName: testSecretName,
          env: 'development',
        });

        expect(result).toBe('from-process-env');
      } finally {
        delete process.env[testSecretName];
      }
    });
  });

  describe('contributed secrets_provider', () => {
    async function writeStubComponent(
      projectRoot: string,
      key: string,
      factorySource: string,
    ): Promise<void> {
      const componentDir = path.join(projectRoot, 'components', key);
      await fs.mkdir(componentDir, { recursive: true });
      await fs.writeFile(
        path.join(componentDir, 'stub.provider.cjs'),
        factorySource,
        'utf-8',
      );
      await fs.writeFile(
        path.join(componentDir, 'thonnas-package.json'),
        JSON.stringify({
          name: `@thonnas/${key}`,
          version: '1.0.0',
          thonnas: {
            package_type: 'component',
            key,
            secrets_provider: {
              id: key,
              module: 'stub.provider.cjs',
              export: 'createSecretsProvider',
              priority: 50,
            },
          },
        }),
        'utf-8',
      );
    }

    it('stores via a contributed stub that supports beta', async () => {
      const projectRoot = path.join(tmpDir, 'contrib-store-' + Date.now());
      await fs.mkdir(path.join(projectRoot, 'components'), { recursive: true });
      await writeStubComponent(
        projectRoot,
        'stub-beta',
        `const stored = [];
module.exports = {
  createSecretsProvider() {
    return {
      id: 'stub-beta',
      priority: 50,
      supportsEnv: (env) => env === 'beta',
      resolve: async () => undefined,
      store: async (req) => { stored.push(req); },
    };
  },
};
`,
      );

      const { SecretProviderRegistry } = await import('../secret-provider-registry');
      const registry = await SecretProviderRegistry.create(projectRoot);
      const providerId = await registry.store({
        componentKey: 'app',
        componentInstanceKey: 'app',
        secretName: 'TOKEN',
        env: 'beta',
        value: 'secret-value',
      });
      expect(providerId).toBe('stub-beta');
    });

    it('lists discovered backends and omits aws configure when no AWS backend loaded', async () => {
      const projectRoot = path.join(tmpDir, 'contrib-error-' + Date.now());
      await fs.mkdir(path.join(projectRoot, 'components'), { recursive: true });
      await writeStubComponent(
        projectRoot,
        'file-only',
        `module.exports = {
  createSecretsProvider() {
    return {
      id: 'file-only',
      priority: 50,
      supportsEnv: (env) => env === 'development',
      resolve: async () => undefined,
      store: async () => {},
    };
  },
};
`,
      );

      const { SecretProviderRegistry } = await import('../secret-provider-registry');
      const registry = await SecretProviderRegistry.create(projectRoot);
      await expect(
        registry.store({
          componentKey: 'app',
          componentInstanceKey: 'app',
          secretName: 'TOKEN',
          env: 'beta',
          value: 'x',
        }),
      ).rejects.toThrow(/Discovered backends:[\s\S]*file-only: development/);
      try {
        await registry.store({
          componentKey: 'app',
          componentInstanceKey: 'app',
          secretName: 'TOKEN',
          env: 'beta',
          value: 'x',
        });
        throw new Error('expected store to fail');
      } catch (error) {
        expect((error as Error).message).not.toMatch(/aws configure|AWS_REGION/i);
      }
    });

    it('appends activationHint only when a loaded backend does not support the env', async () => {
      const projectRoot = path.join(tmpDir, 'contrib-hint-' + Date.now());
      await fs.mkdir(path.join(projectRoot, 'components'), { recursive: true });
      await writeStubComponent(
        projectRoot,
        'cloud-hint',
        `module.exports = {
  createSecretsProvider() {
    return {
      id: 'cloud-hint',
      priority: 50,
      supportsEnv: () => false,
      resolve: async () => undefined,
      activationHint: (env) => env === 'beta' ? 'authenticate the contributed backend' : undefined,
    };
  },
};
`,
      );

      const { SecretProviderRegistry } = await import('../secret-provider-registry');
      const registry = await SecretProviderRegistry.create(projectRoot);
      await expect(
        registry.store({
          componentKey: 'app',
          componentInstanceKey: 'app',
          secretName: 'TOKEN',
          env: 'beta',
          value: 'x',
        }),
      ).rejects.toThrow(/authenticate the contributed backend/);
    });

    it('loads multiple providers from one component when secrets_provider is an array', async () => {
      const projectRoot = path.join(tmpDir, 'contrib-multi-' + Date.now());
      const key = 'multi-provider';
      const componentDir = path.join(projectRoot, 'components', key);
      await fs.mkdir(componentDir, { recursive: true });
      await fs.writeFile(
        path.join(componentDir, 'stub.provider.cjs'),
        `module.exports = {
  createLowProvider() {
    return {
      id: 'multi-low',
      priority: 10,
      supportsEnv: () => true,
      resolve: async () => 'from-low',
    };
  },
  createHighProvider() {
    return {
      id: 'multi-high',
      priority: 90,
      supportsEnv: () => true,
      resolve: async () => 'from-high',
    };
  },
};
`,
        'utf-8',
      );
      await fs.writeFile(
        path.join(componentDir, 'thonnas-package.json'),
        JSON.stringify({
          name: `@thonnas/${key}`,
          version: '1.0.0',
          thonnas: {
            package_type: 'component',
            key,
            secrets_provider: [
              { id: 'multi-low', module: 'stub.provider.cjs', export: 'createLowProvider', priority: 10 },
              { id: 'multi-high', module: 'stub.provider.cjs', export: 'createHighProvider', priority: 90 },
            ],
          },
        }),
        'utf-8',
      );

      const { SecretProviderRegistry } = await import('../secret-provider-registry');
      const registry = await SecretProviderRegistry.create(projectRoot);
      const result = await registry.resolveDetailed({
        componentKey: 'app',
        componentInstanceKey: 'app',
        secretName: 'TOKEN',
        env: 'beta',
      });
      // The higher-priority contributed provider answers first.
      expect(result?.providerId).toBe('multi-high');
      expect(result?.value).toBe('from-high');
    });
  });
});

