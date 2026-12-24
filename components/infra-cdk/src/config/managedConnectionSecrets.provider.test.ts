import { describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const {
  strategiesForEnv,
  findManagedSecretKind,
  managedCredentialField,
} = require('./managedConnectionSecrets.provider.js') as {
  strategiesForEnv: (raw: unknown, env: string) => Record<string, unknown> | undefined;
  findManagedSecretKind: (strategies: unknown) => string | undefined;
  managedCredentialField: (componentKey: string, secretName: string) => 'username' | 'password' | undefined;
};

describe('managedCredentialField', () => {
  it('matches exactly the component-prefixed USERNAME/PASSWORD export names', () => {
    expect(managedCredentialField('dbt-mongo', 'DBT_MONGO_USERNAME')).toBe('username');
    expect(managedCredentialField('dbt-mongo', 'DBT_MONGO_PASSWORD')).toBe('password');
    expect(managedCredentialField('dbt-postgres', 'DBT_POSTGRES_USERNAME')).toBe('username');
  });

  it('does not match a sibling secret that has no managed-connection counterpart', () => {
    expect(managedCredentialField('dbt-postgres', 'DBT_POSTGRES_READONLY_USERNAME')).toBeUndefined();
    expect(managedCredentialField('dbt-postgres', 'DBT_POSTGRES_READONLY_PASSWORD')).toBeUndefined();
    expect(managedCredentialField('dbt-mongo', 'DBT_MONGO_KEYFILE')).toBeUndefined();
  });
});

describe('findManagedSecretKind', () => {
  it('maps a known managed-infra strategy key to its secret kind', () => {
    expect(findManagedSecretKind({ 'document-store': { key: 'infra.db.document' } })).toBe('docdb');
    expect(findManagedSecretKind({ relational: { key: 'infra.db.relational' } })).toBe('postgres');
  });

  it('returns undefined for a compose-host (local dev) strategy, which has no managed secret', () => {
    expect(findManagedSecretKind({ 'document-store': { key: 'infra.container.compose-host' } })).toBeUndefined();
    expect(findManagedSecretKind(undefined)).toBeUndefined();
  });
});

describe('strategiesForEnv', () => {
  it('prefers environments.<env>.strategies, then a legacy top-level env key, then default', () => {
    const raw = {
      default: { strategies: { a: { key: 'default-strategy' } } },
      staging: { strategies: { a: { key: 'legacy-top-level' } } },
      environments: {
        staging: { strategies: { a: { key: 'env-block' } } },
      },
    };
    expect(strategiesForEnv(raw, 'staging')).toEqual({ a: { key: 'env-block' } });
    expect(strategiesForEnv({ default: raw.default, staging: raw.staging }, 'staging')).toEqual({
      a: { key: 'legacy-top-level' },
    });
    expect(strategiesForEnv({ default: raw.default }, 'staging')).toEqual({ a: { key: 'default-strategy' } });
  });
});

describe('createManagedConnectionSecretsProvider resolve()', () => {
  it('answers the real managed username/password and falls through for anything else', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'managed-connection-provider-test-'));
    const componentDir = path.join(tmpRoot, 'components', 'dbt-mongo');
    fs.mkdirSync(componentDir, { recursive: true });
    fs.writeFileSync(
      path.join(componentDir, 'thonnas-infra.json'),
      JSON.stringify({
        environments: {
          staging: { strategies: { 'document-store': { key: 'infra.db.document' } } },
        },
      }),
    );

    // @intent Mock the plain AWS provider this module wraps, so the test never makes a real AWS call
    jest.resetModules();
    jest.doMock('./awsSecretsManager.provider.js', () => ({
      createSecretsProvider: () => ({
        id: 'aws-secrets-manager',
        priority: 100,
        supportsEnv: (env: string) => env !== 'development',
        resolve: async ({ secretName }: { secretName: string }) =>
          secretName === 'docdb'
            ? { username: 'thonnas', password: 'real-generated-password', host: 'real-host' }
            : undefined,
      }),
      candidateSecretIds: () => [],
    }));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createManagedConnectionSecretsProvider } = require('./managedConnectionSecrets.provider.js') as {
      createManagedConnectionSecretsProvider: (opts: { projectRoot: string }) => {
        resolve: (req: Record<string, unknown>) => Promise<unknown>;
      };
    };
    const provider = createManagedConnectionSecretsProvider({ projectRoot: tmpRoot });

    try {
      const username = await provider.resolve({
        componentKey: 'dbt-mongo',
        componentInstanceKey: 'dbt-mongo',
        secretName: 'DBT_MONGO_USERNAME',
        env: 'staging',
      });
      expect(username).toBe('thonnas');

      const password = await provider.resolve({
        componentKey: 'dbt-mongo',
        componentInstanceKey: 'dbt-mongo',
        secretName: 'DBT_MONGO_PASSWORD',
        env: 'staging',
      });
      expect(password).toBe('real-generated-password');

      // A sibling secret with no managed-connection counterpart falls through (undefined), so the
      // chain continues to the plain provider / self-generation -- never answered from the managed secret.
      const readonlyUsername = await provider.resolve({
        componentKey: 'dbt-mongo',
        componentInstanceKey: 'dbt-mongo',
        secretName: 'DBT_MONGO_READONLY_USERNAME',
        env: 'staging',
      });
      expect(readonlyUsername).toBeUndefined();

      // No managed strategy for development -> falls through even for an exact-matching name.
      const devUsername = await provider.resolve({
        componentKey: 'dbt-mongo',
        componentInstanceKey: 'dbt-mongo',
        secretName: 'DBT_MONGO_USERNAME',
        env: 'development',
      });
      expect(devUsername).toBeUndefined();
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

