import { describe, expect, it, afterEach } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resolveProject } from '../resolution-engine';

const writeJson = async (filePath: string, data: unknown) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2));
};

interface ProjectShape {
  /** Install the provider component (type `dynamic-params`) at all. */
  withProvider: boolean;
  /** `required` flag written on the consumer's secret import (undefined = omitted = required). */
  importRequired: boolean | undefined;
}

// @intent Build a consumer that imports one user-provided, empty secret from an optional provider component
const createProject = async (shape: ProjectShape): Promise<string> => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'config-optional-secret-import-'));
  await writeJson(path.join(root, 'thonnas-package.json'), {
    name: '@thonnas/test-project',
    version: '0.0.1',
    thonnas: { package_type: 'project' },
  });
  const consumerDir = path.join(root, 'components', 'api-consumer');
  await writeJson(path.join(consumerDir, 'thonnas-package.json'), {
    name: '@thonnas/api-consumer',
    version: '0.0.1',
    thonnas: { package_type: 'component', key: 'api-consumer', component_type: 'api' },
  });
  await writeJson(path.join(consumerDir, 'thonnas-config.json'), { imports: [], exports: [] });
  const secretImport: Record<string, unknown> = {
    name: 'PLATFORM_ADMIN_TOKEN',
    provider: { type: 'dynamic-params' },
    path: 'platform.adminToken',
  };
  if (shape.importRequired !== undefined) secretImport.required = shape.importRequired;
  await writeJson(path.join(consumerDir, 'thonnas-secrets.json'), { imports: [secretImport], exports: [] });
  if (shape.withProvider) {
    const providerDir = path.join(root, 'components', 'dynamic-params-platform');
    await writeJson(path.join(providerDir, 'thonnas-package.json'), {
      name: '@thonnas/dynamic-params-platform',
      version: '0.0.1',
      thonnas: { package_type: 'component', key: 'dynamic-params-platform', component_type: 'dynamic-params' },
    });
    await writeJson(path.join(providerDir, 'thonnas-config.json'), { imports: [], exports: [] });
    await writeJson(path.join(providerDir, 'thonnas-secrets.json'), {
      imports: [],
      exports: [{ name: 'PLATFORM_ADMIN_TOKEN', sourceType: 'user-provided', required: false }],
    });
  }
  return root;
};

const run = (root: string) =>
  resolveProject({
    rootDir: root,
    environments: ['development'],
    outputDir: path.join(root, 'out'),
    skipInfraDerivations: true,
    strict: true,
  });

const consumerEnv = async (root: string): Promise<string> =>
  fs.readFile(path.join(root, 'components', 'api-consumer', '.env.development'), 'utf8').catch(() => '');

describe('resolveProject optional secret imports (FEAT-001 P5a, AC-21.1)', () => {
  let root: string | null = null;
  const saved = process.env.SECRET__PLATFORM_ADMIN_TOKEN;

  afterEach(async () => {
    if (saved === undefined) delete process.env.SECRET__PLATFORM_ADMIN_TOKEN;
    else process.env.SECRET__PLATFORM_ADMIN_TOKEN = saved;
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = null;
    }
  });

  it('skips a required:false secret import when no provider component is installed (strict run)', async () => {
    delete process.env.SECRET__PLATFORM_ADMIN_TOKEN;
    root = await createProject({ withProvider: false, importRequired: false });
    await expect(run(root)).resolves.toBeDefined();
    expect(await consumerEnv(root)).not.toContain('PLATFORM_ADMIN_TOKEN=');
  });

  it('skips a required:false secret import when the provider exports it but holds no value (strict run)', async () => {
    delete process.env.SECRET__PLATFORM_ADMIN_TOKEN;
    root = await createProject({ withProvider: true, importRequired: false });
    await expect(run(root)).resolves.toBeDefined();
    expect(await consumerEnv(root)).not.toContain('PLATFORM_ADMIN_TOKEN=');
  });

  it('still fails a required secret import without a provider (strict run)', async () => {
    delete process.env.SECRET__PLATFORM_ADMIN_TOKEN;
    root = await createProject({ withProvider: false, importRequired: undefined });
    await expect(run(root)).rejects.toThrow();
  });

  it('still fails a required secret import whose provider holds no value (strict run)', async () => {
    delete process.env.SECRET__PLATFORM_ADMIN_TOKEN;
    root = await createProject({ withProvider: true, importRequired: true });
    await expect(run(root)).rejects.toThrow(/PLATFORM_ADMIN_TOKEN/);
  });
});

