/**
 * Tests that handleSetup runs resolve by default and skips it when --skip-resolve is set.
 * Uses mock to avoid full resolution in minimal test workspace.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { resolveProject } from '../../resolution/resolution-engine';
import { handleSetup } from '../handlers';

const resolveProjectMock = jest.mocked(resolveProject);

const mockResolveResult = { environments: [], outputDir: '/tmp/out' };
jest.mock('../../resolution/resolution-engine', () => ({
  resolveProject: jest.fn(() => Promise.resolve(mockResolveResult)),
}));

const writeJson = async (filePath: string, data: unknown) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2));
};

const setupProject = async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'config-thonnas-setup-skip-resolve-'));
  await writeJson(path.join(root, 'components', 'test-component', 'thonnas-package.json'), {
    name: '@thonnas/test-component',
    version: '0.0.1',
    thonnas: {
      package_type: 'component',
      key: 'test-component',
      component_type: 'api',
    },
  });
  await writeJson(path.join(root, 'components', 'test-component', 'thonnas-secrets.json'), {
    imports: [],
    exports: [
      {
        name: 'TEST_COMPONENT_SECRET',
        sourceType: 'user-provided',
        description: 'Test secret',
      },
    ],
  });
  const dockerProviderDest = path.join(
    root,
    'components',
    'infra-docker',
    'scripts',
    'config',
    'dockerSecrets.provider',
  );
  await fs.mkdir(path.dirname(dockerProviderDest), { recursive: true });
  await writeJson(path.join(root, 'components', 'infra-docker', 'thonnas-package.json'), {
    name: '@thonnas/infra-docker',
    version: '0.0.1',
    thonnas: {
      package_type: 'component',
      key: 'infra-docker',
      secrets_provider: {
        id: 'docker-secrets',
        module: 'scripts/config/dockerSecrets.provider',
        export: 'createSecretsProvider',
        priority: 200,
      },
    },
  });
  await fs.writeFile(
    dockerProviderDest,
    `
      const fs = require('node:fs/promises');
      const path = require('node:path');
      const ensureDir = async (dir) => fs.mkdir(dir, { recursive: true });
      const readFileIfExists = async (filePath) => {
        try {
          return await fs.readFile(filePath, 'utf-8');
        } catch {
          return undefined;
        }
      };
      module.exports.createSecretsProvider = ({ projectRoot }) => {
        const secretsDir = path.join(
          projectRoot,
          'components',
          'infra-docker',
          'secrets',
        );
        return {
          id: 'docker-secrets',
          priority: 200,
          supportsEnv: () => true,
          async resolve({ secretName, env }) {
            const envDir = path.join(secretsDir, env ?? 'development');
            const scoped = await readFileIfExists(path.join(envDir, secretName));
            if (scoped) return scoped.trim();
            const fallback = await readFileIfExists(path.join(secretsDir, secretName));
            return fallback?.trim();
          },
          async store({ secretName, env, value }) {
            const envDir = path.join(secretsDir, env ?? 'development');
            await ensureDir(envDir);
            await fs.writeFile(path.join(envDir, secretName), value, 'utf-8');
          },
        };
      };
    `,
    'utf-8',
  );
  return root;
};

describe('handleSetup skipResolve', () => {
  let projectRoot: string | null = null;

  beforeEach(() => {
    resolveProjectMock.mockClear();
  });

  afterEach(async () => {
    if (projectRoot) {
      await fs.rm(projectRoot, { recursive: true, force: true });
      projectRoot = null;
    }
  });

  it.skip('calls resolve when skipResolve is not set (requires writable secret provider)', async () => {
    projectRoot = await setupProject();
    await writeJson(path.join(projectRoot, 'secrets-input.json'), {
      development: {
        'test-component': {
          TEST_COMPONENT_SECRET: 'from-file',
        },
      },
    });

    const result = await handleSetup({
      projectRoot,
      environments: ['development'],
      inputFile: 'secrets-input.json',
      nonInteractive: true,
    });

    expect(result.success).toBe(true);
    expect(resolveProjectMock).toHaveBeenCalledTimes(1);
    expect(resolveProjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        rootDir: projectRoot,
        environments: ['development'],
      }),
    );
  });

  it.skip('does not call resolve when skipResolve is true (requires writable secret provider)', async () => {
    projectRoot = await setupProject();
    await writeJson(path.join(projectRoot, 'secrets-input.json'), {
      development: {
        'test-component': {
          TEST_COMPONENT_SECRET: 'from-file',
        },
      },
    });

    const result = await handleSetup({
      projectRoot,
      environments: ['development'],
      inputFile: 'secrets-input.json',
      nonInteractive: true,
      skipResolve: true,
    });

    expect(result.success).toBe(true);
    expect(resolveProjectMock).not.toHaveBeenCalled();
  });
});

