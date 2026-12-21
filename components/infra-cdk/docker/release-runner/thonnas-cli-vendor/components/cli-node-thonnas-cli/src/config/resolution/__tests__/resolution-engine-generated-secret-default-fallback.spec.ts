import { describe, expect, it, afterEach } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resolveProject } from '../resolution-engine';

const writeJson = async (filePath: string, data: unknown) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2));
};

// @intent A "generated" secret export with selfImportPath and a default, but no .generator -- the
// shape dbt-mongo/dbt-postgres use for DBT_MONGO_USERNAME/DBT_POSTGRES_USERNAME. In development
// there is no managed-connection infra derivation populating the secretTree, so the only source
// left is the export's own declared default.
const createProject = async (): Promise<string> => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'config-generated-secret-default-'));
  await writeJson(path.join(root, 'thonnas-package.json'), {
    name: '@thonnas/test-project',
    version: '0.0.1',
    thonnas: { package_type: 'project' },
  });
  const componentDir = path.join(root, 'components', 'dbt-mongo');
  await writeJson(path.join(componentDir, 'thonnas-package.json'), {
    name: '@thonnas/dbt-mongo',
    version: '0.0.1',
    thonnas: {
      package_type: 'component',
      key: 'dbt-mongo',
      component_type: 'dbt',
    },
  });
  await writeJson(path.join(componentDir, 'thonnas-config.json'), {
    imports: [],
    exports: [],
  });
  await writeJson(path.join(componentDir, 'thonnas-secrets.json'), {
    imports: [],
    exports: [
      {
        name: 'DBT_MONGO_USERNAME',
        default: 'admin',
        sourceType: 'generated',
        selfImportPath: 'connection.dbtMongo.username',
      },
      {
        name: 'DBT_MONGO_PASSWORD',
        default: 'adminpwd',
        sourceType: 'generated',
        selfImportPath: 'connection.dbtMongo.password',
      },
    ],
  });
  return root;
};

describe('resolveProject generated secret export default fallback', () => {
  let root: string | null = null;

  afterEach(async () => {
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = null;
    }
  });

  it('writes the declared default for a generated secret export with no infra-derivation tree and no generator', async () => {
    root = await createProject();
    const componentDir = path.join(root, 'components', 'dbt-mongo');

    await resolveProject({
      rootDir: root,
      environments: ['development'],
      outputDir: path.join(root, 'out'),
      skipInfraDerivations: true,
      strict: false,
    });

    const envFile = await fs.readFile(path.join(componentDir, '.env.development'), 'utf8');
    expect(envFile).toContain('SECRET__DBT_MONGO_USERNAME=admin');
    expect(envFile).toContain('SECRET__DBT_MONGO_PASSWORD=adminpwd');
  });
});

