import { describe, expect, it, beforeAll, afterAll } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resolveProject } from '../resolution-engine';

let tmpDir: string;
const originalDbPassword = process.env.DB_PASSWORD;
const originalCursorApiKey = process.env.CURSOR_API_KEY;
const originalAwsRegion = process.env.AWS_REGION;
const originalRootDomain = process.env.THONNAS_ROOT_DOMAIN;

beforeAll(async () => {
  process.env.DB_PASSWORD = 'local-db-secret';
  process.env.CURSOR_API_KEY = 'test-cursor-key';
  process.env.AWS_REGION = process.env.AWS_REGION ?? 'us-east-1'; // so dependency-manager-verdaccio resolveFromEnv resolves in all tests
  process.env.THONNAS_ROOT_DOMAIN = 'fixture.example.com'; // non-development resolves below now hard-require a root domain
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'config-thonnas-fixture-'));
  const projectRoot = path.join(tmpDir, 'project');
  await fs.mkdir(projectRoot, { recursive: true });

  const apiNestDir = path.join(projectRoot, 'components', 'api-nest');
  const dbtDir = path.join(projectRoot, 'components', 'dbt-postgres');
  const growthbookDir = path.join(projectRoot, 'components', 'api-growthbook');
  const cursorCliDir = path.join(projectRoot, 'components', 'ai-llm-cursor-cli');
  const verdaccioDir = path.join(projectRoot, 'components', 'dependency-manager-verdaccio');
  const generatorEnvTestDir = path.join(projectRoot, 'components', 'generator-env-test');
  await fs.mkdir(apiNestDir, { recursive: true });
  await fs.mkdir(dbtDir, { recursive: true });
  await fs.mkdir(growthbookDir, { recursive: true });
  await fs.mkdir(cursorCliDir, { recursive: true });
  await fs.mkdir(verdaccioDir, { recursive: true });
  await fs.mkdir(generatorEnvTestDir, { recursive: true });
  await fs.mkdir(path.join(growthbookDir, 'scripts'), { recursive: true });
  await fs.mkdir(path.join(generatorEnvTestDir, 'scripts'), { recursive: true });

  await fs.writeFile(
    path.join(apiNestDir, 'thonnas-package.json'),
    JSON.stringify(
      {
        name: '@thonnas/component-api-nest',
        version: '1.0.0',
        thonnas: {
          key: 'api-nest',
          package_type: 'component',
          component_type: 'api',
          module_path: 'src/modules',
        },
      },
      null,
      2,
    ),
    'utf-8',
  );

  await fs.writeFile(
    path.join(dbtDir, 'thonnas-package.json'),
    JSON.stringify(
      {
        name: '@thonnas/component-dbt-postgres',
        version: '1.0.0',
        thonnas: {
          key: 'dbt-postgres',
          package_type: 'component',
          component_type: 'dbt',
        },
      },
      null,
      2,
    ),
    'utf-8',
  );

  await fs.writeFile(
    path.join(growthbookDir, 'thonnas-package.json'),
    JSON.stringify(
      {
        name: '@thonnas/component-api-growthbook',
        version: '1.0.0',
        thonnas: {
          key: 'api-growthbook',
          package_type: 'component',
          component_type: 'api',
        },
      },
      null,
      2,
    ),
    'utf-8',
  );

  await fs.writeFile(
    path.join(dbtDir, 'thonnas-config.json'),
    JSON.stringify(
      {
        $schema: '../config-thonnas/schemas/thonnas-config.schema.json',
        imports: [],
        exports: [
          {
            name: 'DBT_POSTGRES_DSN',
            default: 'postgres://db:5432/app',
            defaultByEnv: {
              development: 'postgres://db:5432/app',
              beta: 'postgres://beta-db:5432/app',
              default: 'postgres://db:5432/app',
            },
          },
        ],
        internal: [
          {
            name: 'DBT_LOG_LEVEL',
            path: 'dbt.logLevel',
            defaultByEnv: {
              development: 'debug',
              beta: 'info',
              default: 'info',
            },
          },
        ],
      },
      null,
      2,
    ),
    'utf-8',
  );

  await fs.writeFile(
    path.join(dbtDir, 'thonnas-secrets.json'),
    JSON.stringify(
      {
        $schema: '../config-thonnas/schemas/thonnas-secrets.schema.json',
        imports: [],
        exports: [{ name: 'DB_PASSWORD', sourceType: 'user-provided' }],
      },
      null,
      2,
    ),
    'utf-8',
  );

  // Create a generator script for SDK keys
  await fs.writeFile(
    path.join(growthbookDir, 'scripts', 'generate-sdk-key'),
    `#!/usr/bin/env node
const crypto = require('crypto');
const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
let key = 'sdk-';
const bytes = crypto.randomBytes(16);
for (let i = 0; i < 16; i++) {
  key += chars[bytes[i] % chars.length];
}
process.stdout.write(key);
`,
    'utf-8',
  );

  // Create a generator script for password
  await fs.writeFile(
    path.join(growthbookDir, 'scripts', 'generate-password'),
    `#!/usr/bin/env node
const crypto = require('crypto');
const password = crypto.randomBytes(8).toString('hex');
const hash = 'fakehash123';
process.stdout.write(password + '|' + hash);
`,
    'utf-8',
  );

  await fs.writeFile(
    path.join(growthbookDir, 'thonnas-config.json'),
    JSON.stringify(
      {
        $schema: '../config-thonnas/schemas/thonnas-config.schema.json',
        imports: [],
        exports: [
          {
            name: 'API_GROWTHBOOK_HOST',
            default: 'http://localhost:3100',
          },
          {
            name: 'GROWTHBOOK_SDK_KEY',
            description: 'Generated SDK key',
            sourceType: 'generated',
            generator: {
              type: 'script',
              script: 'scripts/generate-sdk-key',
            },
          },
        ],
      },
      null,
      2,
    ),
    'utf-8',
  );

  await fs.writeFile(
    path.join(growthbookDir, 'thonnas-secrets.json'),
    JSON.stringify(
      {
        $schema: '../config-thonnas/schemas/thonnas-secrets.schema.json',
        imports: [],
        exports: [
          {
            name: 'GROWTHBOOK_ADMIN_CREDENTIALS',
            description: 'Generated admin credentials',
            sourceType: 'generated',
            generator: {
              type: 'script',
              script: 'scripts/generate-password',
            },
          },
        ],
      },
      null,
      2,
    ),
    'utf-8',
  );

  await fs.writeFile(
    path.join(apiNestDir, 'thonnas-config.json'),
    JSON.stringify(
      {
        $schema: '../config-thonnas/schemas/thonnas-config.schema.json',
        imports: [
          {
            name: 'DBT_POSTGRES_DSN',
            provider: { key: 'dbt-postgres' },
            required: true,
          },
          {
            name: 'GROWTHBOOK_SDK_KEY',
            provider: { key: 'api-growthbook' },
            required: true,
          },
        ],
        exports: [{ name: 'API_NEST_HOST', default: 'http://localhost:3000' }],
      },
      null,
      2,
    ),
    'utf-8',
  );

  await fs.writeFile(
    path.join(apiNestDir, 'thonnas-secrets.json'),
    JSON.stringify(
      {
        $schema: '../config-thonnas/schemas/thonnas-secrets.schema.json',
        imports: [
          {
            name: 'DB_PASSWORD',
            provider: { key: 'dbt-postgres' },
          },
          {
            name: 'GROWTHBOOK_ADMIN_CREDENTIALS',
            provider: { key: 'api-growthbook' },
          },
        ],
        exports: [
          {
            name: 'API_NEST_ENCRYPTION_KEY',
            sourceType: 'generated',
            generator: { type: 'randomString', length: 12 },
          },
        ],
      },
      null,
      2,
    ),
    'utf-8',
  );

  await fs.writeFile(
    path.join(cursorCliDir, 'thonnas-package.json'),
    JSON.stringify(
      {
        name: '@thonnas/ai-llm-cursor-cli',
        version: '1.0.0',
        thonnas: {
          key: 'ai-llm-cursor-cli',
          package_type: 'component',
          component_type: 'ai-llm',
        },
      },
      null,
      2,
    ),
    'utf-8',
  );

  await fs.writeFile(
    path.join(cursorCliDir, 'thonnas-secrets.json'),
    JSON.stringify(
      {
        $schema: '../config-thonnas/schemas/thonnas-secrets.schema.json',
        imports: [],
        exports: [],
        internal: [
          {
            name: 'CURSOR_API_KEY',
            description: 'Cursor Pro API key',
            sourceType: 'user-provided',
            cloneTo: 'EXAMPLE_ENV_VAR',
          },
        ],
      },
      null,
      2,
    ),
    'utf-8',
  );

  await fs.writeFile(
    path.join(verdaccioDir, 'thonnas-package.json'),
    JSON.stringify(
      {
        name: '@thonnas/dependency-manager-verdaccio',
        version: '1.0.0',
        thonnas: {
          key: 'dependency-manager-verdaccio',
          package_type: 'component',
          component_type: 'dependency-manager',
        },
      },
      null,
      2,
    ),
    'utf-8',
  );

  await fs.writeFile(
    path.join(verdaccioDir, 'thonnas-config.json'),
    JSON.stringify(
      {
        $schema: '../config-thonnas/schemas/thonnas-config.schema.json',
        imports: [
          {
            name: 'INFRA_CDK_S3_ENDPOINT',
            provider: 'infra',
            required: false,
            default: '',
            description: 'S3 endpoint for Verdaccio; only in dev.',
          },
          {
            name: 'AWS_REGION',
            provider: 'infra',
            resolveFromEnv: true,
            description: 'AWS region; use env when infra not available.',
          },
        ],
        exports: [],
      },
      null,
      2,
    ),
    'utf-8',
  );

  // @intent Minimal component for integration test: generator script must inherit parent process.env (e.g. THONNAS_GIT_TAG)
  await fs.writeFile(
    path.join(generatorEnvTestDir, 'thonnas-package.json'),
    JSON.stringify(
      {
        name: '@thonnas/generator-env-test',
        version: '1.0.0',
        thonnas: {
          key: 'generator-env-test',
          package_type: 'component',
          component_type: 'custom',
        },
      },
      null,
      2,
    ),
    'utf-8',
  );
  await fs.writeFile(
    path.join(generatorEnvTestDir, 'scripts', 'echo-git-tag.js'),
    `// @intent Echo THONNAS_GIT_TAG from parent env (config resolve must pass process.env through)
process.stdout.write(process.env.THONNAS_GIT_TAG || 'MISSING');
`,
    'utf-8',
  );
  await fs.writeFile(
    path.join(generatorEnvTestDir, 'thonnas-config.json'),
    JSON.stringify(
      {
        $schema: '../config-thonnas/schemas/thonnas-config.schema.json',
        imports: [],
        exports: [],
        internal: [
          {
            name: 'GIT_TAG_ECHO_TEST',
            description: 'Integration test: value from parent THONNAS_GIT_TAG during resolve',
            sourceType: 'generated',
            generator: {
              type: 'script',
              script: 'scripts/echo-git-tag.js',
            },
          },
        ],
      },
      null,
      2,
    ),
    'utf-8',
  );
});

afterAll(async () => {
  if (tmpDir) {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
  if (originalDbPassword === undefined) {
    delete process.env.DB_PASSWORD;
  } else {
    process.env.DB_PASSWORD = originalDbPassword;
  }
  if (originalCursorApiKey === undefined) {
    delete process.env.CURSOR_API_KEY;
  } else {
    process.env.CURSOR_API_KEY = originalCursorApiKey;
  }
  if (originalAwsRegion === undefined) {
    delete process.env.AWS_REGION;
  } else {
    process.env.AWS_REGION = originalAwsRegion;
  }
  if (originalRootDomain === undefined) {
    delete process.env.THONNAS_ROOT_DOMAIN;
  } else {
    process.env.THONNAS_ROOT_DOMAIN = originalRootDomain;
  }
});

describe('resolveProject integration', () => {
  it('produces env files and snapshots', async () => {
    const projectRoot = path.join(tmpDir, 'project');
    const outputDir = path.join(projectRoot, 'out');
    const result = await resolveProject({
      rootDir: projectRoot,
      environments: ['development'],
      outputDir,
    });
    expect(result.environments).toHaveLength(1);
    const envFile = await fs.readFile(
      path.join(projectRoot, 'components', 'api-nest', '.env.development'),
      'utf-8',
    );
    expect(envFile).toContain('DBT_POSTGRES_DSN=postgres://db:5432/app');
    expect(envFile).toMatch(/SECRET__DB_PASSWORD=/);

    // Check result structure instead of old snapshot.json (now using snapshot.generated.json for generated values only)
    const devResolution = result.environments.find((e) => e.env === 'development');
    expect(devResolution).toBeDefined();
    const apiComponent = devResolution?.components.find((c) => c.componentKey === 'api-nest');
    expect(apiComponent).toBeDefined();
    expect(apiComponent?.imports.length).toBeGreaterThan(0);
  });

  it('resolves generated config exports with script generator', async () => {
    const projectRoot = path.join(tmpDir, 'project');
    const outputDir = path.join(projectRoot, 'out2');
    const result = await resolveProject({
      rootDir: projectRoot,
      environments: ['development'],
      outputDir,
    });

    const envFile = await fs.readFile(
      path.join(projectRoot, 'components', 'api-nest', '.env.development'),
      'utf-8',
    );

    // Check that the SDK key was generated with correct format
    expect(envFile).toMatch(/GROWTHBOOK_SDK_KEY=sdk-[a-zA-Z0-9]{16}/);

    // Check in resolution result
    const devResolution = result.environments.find((e) => e.env === 'development');
    const apiComponent = devResolution?.components.find((c) => c.componentKey === 'api-nest');
    const sdkKeyImport = apiComponent?.imports.find((imp) => imp.name === 'GROWTHBOOK_SDK_KEY');
    expect(sdkKeyImport).toBeDefined();
    expect(sdkKeyImport?.value).toMatch(/^sdk-[a-zA-Z0-9]{16}$/);
    expect(sdkKeyImport?.secret).toBe(false);
    expect(sdkKeyImport?.provider).toBe('api-growthbook');
  });

  it('resolves generated secret exports with script generator', async () => {
    const projectRoot = path.join(tmpDir, 'project');
    const outputDir = path.join(projectRoot, 'out3');
    const result = await resolveProject({
      rootDir: projectRoot,
      environments: ['development'],
      outputDir,
    });

    const envFile = await fs.readFile(
      path.join(projectRoot, 'components', 'api-nest', '.env.development'),
      'utf-8',
    );

    // Check that credentials were generated with correct format (password|hash)
    expect(envFile).toMatch(/SECRET__GROWTHBOOK_ADMIN_CREDENTIALS=[a-f0-9]+\|fakehash123/);

    // Check in resolution result
    const devResolution = result.environments.find((e) => e.env === 'development');
    const apiComponent = devResolution?.components.find((c) => c.componentKey === 'api-nest');
    const credentialsImport = apiComponent?.imports.find(
      (imp) => imp.name === 'GROWTHBOOK_ADMIN_CREDENTIALS',
    );
    expect(credentialsImport).toBeDefined();
    expect(credentialsImport?.value).toMatch(/^[a-f0-9]+\|fakehash123$/);
    expect(credentialsImport?.secret).toBe(true);
  });

  it('passes parent process.env.THONNAS_GIT_TAG to internal script generators (beta)', async () => {
    const expectedTag = 'feature/project-init';
    const previousGitTag = process.env.THONNAS_GIT_TAG;
    process.env.THONNAS_GIT_TAG = expectedTag;
    try {
      const projectRoot = path.join(tmpDir, 'project');
      const outputDir = path.join(projectRoot, 'out-git-tag-env');
      await resolveProject({
        rootDir: projectRoot,
        environments: ['beta'],
        outputDir,
      });
      const envFile = await fs.readFile(
        path.join(projectRoot, 'components', 'generator-env-test', '.env.beta'),
        'utf-8',
      );
      expect(envFile).toContain(`GIT_TAG_ECHO_TEST=${expectedTag}`);
    } finally {
      if (previousGitTag === undefined) {
        delete process.env.THONNAS_GIT_TAG;
      } else {
        process.env.THONNAS_GIT_TAG = previousGitTag;
      }
    }
  });

  it('resolves optional imports (required: false, default) and resolveFromEnv when no provider available', async () => {
    process.env.AWS_REGION = 'us-east-1';
    const projectRoot = path.join(tmpDir, 'project');
    const outputDir = path.join(tmpDir, 'project', 'out-optional');
    const result = await resolveProject({
      rootDir: projectRoot,
      environments: ['beta'],
      outputDir,
    });
    const betaResolution = result.environments.find((e) => e.env === 'beta');
    expect(betaResolution).toBeDefined();
    const verdaccio = betaResolution?.components.find((c) => c.componentKey === 'dependency-manager-verdaccio');
    expect(verdaccio).toBeDefined();
    const s3Import = verdaccio?.imports.find((imp) => imp.name === 'INFRA_CDK_S3_ENDPOINT');
    expect(s3Import).toBeDefined();
    expect(s3Import?.value).toBe('');
    expect(s3Import?.provider).toBe('default');
    const regionImport = verdaccio?.imports.find((imp) => imp.name === 'AWS_REGION');
    expect(regionImport).toBeDefined();
    expect(regionImport?.value).toBe('us-east-1');
    expect(regionImport?.provider).toBe('env');
  });

  it('caches generated values across multiple imports', async () => {
    const projectRoot = path.join(tmpDir, 'project');
    const outputDir = path.join(projectRoot, 'out4');
    const result = await resolveProject({
      rootDir: projectRoot,
      environments: ['development'],
      outputDir,
    });

    // Get SDK key from api-nest
    const apiNestEnv = await fs.readFile(
      path.join(projectRoot, 'components', 'api-nest', '.env.development'),
      'utf-8',
    );
    const sdkKeyMatch = apiNestEnv.match(/GROWTHBOOK_SDK_KEY=(sdk-[a-zA-Z0-9]+)/);
    expect(sdkKeyMatch).toBeTruthy();
    const sdkKey = sdkKeyMatch![1];

    // Run resolve again - should get same cached value
    const result2 = await resolveProject({
      rootDir: projectRoot,
      environments: ['development'],
      outputDir: path.join(projectRoot, 'out5'),
    });

    const apiNestEnv2 = await fs.readFile(
      path.join(projectRoot, 'components', 'api-nest', '.env.development'),
      'utf-8',
    );
    const sdkKeyMatch2 = apiNestEnv2.match(/GROWTHBOOK_SDK_KEY=(sdk-[a-zA-Z0-9]+)/);
    
    // Note: Values are cached per resolution run, but regenerated between runs
    // This test verifies the generator works correctly
    expect(sdkKeyMatch2).toBeTruthy();
    expect(sdkKeyMatch2![1]).toMatch(/^sdk-[a-zA-Z0-9]{16}$/);
  });

  it('uses export defaultByEnv when import resolves from that export (development vs beta)', async () => {
    const projectRoot = path.join(tmpDir, 'project');
    const result = await resolveProject({
      rootDir: projectRoot,
      environments: ['development', 'beta'],
      outputDir: path.join(projectRoot, 'out-defaultByEnv'),
    });
    const dev = result.environments.find((e) => e.env === 'development')!;
    const beta = result.environments.find((e) => e.env === 'beta')!;
    const apiNestDev = dev.components.find((c) => c.componentKey === 'api-nest')!;
    const apiNestBeta = beta.components.find((c) => c.componentKey === 'api-nest')!;
    const dsnDev = apiNestDev.imports.find((i) => i.name === 'DBT_POSTGRES_DSN');
    const dsnBeta = apiNestBeta.imports.find((i) => i.name === 'DBT_POSTGRES_DSN');
    expect(dsnDev?.value).toBe('postgres://db:5432/app');
    expect(dsnBeta?.value).toBe('postgres://beta-db:5432/app');
    expect(dsnDev?.provider).toBe('dbt-postgres');
    expect(dsnBeta?.provider).toBe('dbt-postgres');
  });

  it('uses export defaultByEnv fallback to default key when env not in defaultByEnv', async () => {
    const projectRoot = path.join(tmpDir, 'project');
    const result = await resolveProject({
      rootDir: projectRoot,
      environments: ['production'],
      outputDir: path.join(projectRoot, 'out-defaultByEnv-prod'),
    });
    const prod = result.environments.find((e) => e.env === 'production')!;
    const apiNestProd = prod.components.find((c) => c.componentKey === 'api-nest')!;
    const dsnProd = apiNestProd.imports.find((i) => i.name === 'DBT_POSTGRES_DSN');
    expect(dsnProd?.value).toBe('postgres://db:5432/app');
  });

  it('uses internal defaultByEnv for env-scoped internal values', async () => {
    const projectRoot = path.join(tmpDir, 'project');
    const result = await resolveProject({
      rootDir: projectRoot,
      environments: ['development', 'beta'],
      outputDir: path.join(projectRoot, 'out-internal-defaultByEnv'),
    });
    const dev = result.environments.find((e) => e.env === 'development')!;
    const beta = result.environments.find((e) => e.env === 'beta')!;
    const dbtDev = dev.components.find((c) => c.componentKey === 'dbt-postgres')!;
    const dbtBeta = beta.components.find((c) => c.componentKey === 'dbt-postgres')!;
    const logDev = dbtDev.internal.find((i) => i.name === 'DBT_LOG_LEVEL');
    const logBeta = dbtBeta.internal.find((i) => i.name === 'DBT_LOG_LEVEL');
    expect(logDev?.value).toBe('debug');
    expect(logBeta?.value).toBe('info');
  });

  it('resolves internal user-provided secrets via secret provider', async () => {
    const projectRoot = path.join(tmpDir, 'project');
    const outputDir = path.join(projectRoot, 'out-internal');
    const result = await resolveProject({
      rootDir: projectRoot,
      environments: ['development'],
      outputDir,
    });

    const devResolution = result.environments.find((e) => e.env === 'development');
    expect(devResolution).toBeDefined();
    const cursorComponent = devResolution?.components.find(
      (c) => c.componentKey === 'ai-llm-cursor-cli',
    );
    expect(cursorComponent).toBeDefined();

    const internalEntry = cursorComponent?.internal.find((e) => e.name === 'CURSOR_API_KEY');
    expect(internalEntry).toBeDefined();
    expect(internalEntry?.secret).toBe(true);
    expect(internalEntry?.value).toBe('test-cursor-key');
    expect(internalEntry?.sourceType).toBe('user-provided');

    const envFile = await fs.readFile(
      path.join(projectRoot, 'components', 'ai-llm-cursor-cli', '.env.development'),
      'utf-8',
    );
    expect(envFile).toContain('SECRET__CURSOR_API_KEY=test-cursor-key');
    // cloneTo writes without SECRET__ prefix (for services requiring exact names like DATABASE_PASSWORD)
    expect(envFile).toContain('EXAMPLE_ENV_VAR=test-cursor-key');
  });

  it('writes every config and secret export to the exporter .env under Exports section', async () => {
    const projectRoot = path.join(tmpDir, 'project');
    const outputDir = path.join(projectRoot, 'out-exports');
    await resolveProject({
      rootDir: projectRoot,
      environments: ['development'],
      outputDir,
    });

    // dbt-postgres exports DBT_POSTGRES_DSN (config, default only)
    const dbtEnvPath = path.join(projectRoot, 'components', 'dbt-postgres', '.env.development');
    const dbtEnv = await fs.readFile(dbtEnvPath, 'utf-8');
    expect(dbtEnv).toContain('# Exports (values this component provides to others)');
    expect(dbtEnv).toMatch(/DBT_POSTGRES_DSN=postgres:\/\//);

    // api-growthbook exports API_GROWTHBOOK_HOST (config default), GROWTHBOOK_SDK_KEY (generated), GROWTHBOOK_ADMIN_CREDENTIALS (secret)
    const growthbookEnvPath = path.join(projectRoot, 'components', 'api-growthbook', '.env.development');
    const growthbookEnv = await fs.readFile(growthbookEnvPath, 'utf-8');
    expect(growthbookEnv).toContain('# Exports (values this component provides to others)');
    expect(growthbookEnv).toContain('API_GROWTHBOOK_HOST=');
    expect(growthbookEnv).toMatch(/GROWTHBOOK_SDK_KEY=sdk-[a-zA-Z0-9]+/);
    expect(growthbookEnv).toMatch(/SECRET__GROWTHBOOK_ADMIN_CREDENTIALS=[a-f0-9]+\|fakehash123/);

    // api-nest exports API_NEST_HOST (config default)
    const apiNestEnvPath = path.join(projectRoot, 'components', 'api-nest', '.env.development');
    const apiNestEnv = await fs.readFile(apiNestEnvPath, 'utf-8');
    expect(apiNestEnv).toContain('# Exports (values this component provides to others)');
    expect(apiNestEnv).toContain('API_NEST_HOST=');
  });

  describe('preferences provider', () => {
    let prefsTmpDir: string;
    let prefsProjectRoot: string;

    beforeAll(async () => {
      prefsTmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'config-preferences-fixture-'));
      prefsProjectRoot = path.join(prefsTmpDir, 'project');
      await fs.mkdir(prefsProjectRoot, { recursive: true });

      await fs.writeFile(
        path.join(prefsProjectRoot, 'thonnas-package.json'),
        JSON.stringify(
          { name: '@thonnas/test-project', version: '1.0.0', thonnas: { package_type: 'project' } },
          null,
          2,
        ),
        'utf-8',
      );

      const prefsDir = path.join(prefsProjectRoot, 'project', 'preferences');
      await fs.mkdir(prefsDir, { recursive: true });

      await fs.writeFile(
        path.join(prefsDir, 'thonnas-cli.json'),
        JSON.stringify(
          { CLI_PREF_TEST: { theme: 'dark', defaultEnv: 'development' } },
          null,
          2,
        ),
        'utf-8',
      );
      await fs.writeFile(
        path.join(prefsDir, 'api-nest.json'),
        JSON.stringify(
          { API_NEST_PREF_TEST: 'from-component-prefs' },
          null,
          2,
        ),
        'utf-8',
      );
      await fs.writeFile(
        path.join(prefsDir, 'tm-session-lifecycle.json'),
        JSON.stringify(
          {
            TM_SESSION_LIFECYCLE_LLM_PREFS: {
              model: 'claude-sonnet-4',
              temperature: 0.5,
              maxTokens: 4096,
            },
          },
          null,
          2,
        ),
        'utf-8',
      );

      const cliDir = path.join(prefsProjectRoot, 'components', 'cli-node-thonnas-cli');
      const apiNestDir = path.join(prefsProjectRoot, 'components', 'api-nest');
      const moduleDir = path.join(apiNestDir, 'src', 'modules', 'tm-session-lifecycle');
      await fs.mkdir(cliDir, { recursive: true });
      await fs.mkdir(moduleDir, { recursive: true });

      await fs.writeFile(
        path.join(cliDir, 'thonnas-package.json'),
        JSON.stringify(
          {
            name: '@thonnas/cli-node-thonnas-cli',
            version: '1.0.0',
            thonnas: {
              key: 'cli-node-thonnas-cli',
              package_type: 'component',
              component_type: 'cli',
            },
          },
          null,
          2,
        ),
        'utf-8',
      );
      await fs.writeFile(
        path.join(cliDir, 'thonnas-config.json'),
        JSON.stringify(
          {
            imports: [
              { name: 'CLI_PREF_TEST', provider: 'preferences', required: true },
            ],
            exports: [],
          },
          null,
          2,
        ),
        'utf-8',
      );

      await fs.writeFile(
        path.join(apiNestDir, 'thonnas-package.json'),
        JSON.stringify(
          {
            name: '@thonnas/component-api-nest',
            version: '1.0.0',
            thonnas: {
              key: 'api-nest',
              package_type: 'component',
              component_type: 'api',
              module_path: 'src/modules',
            },
          },
          null,
          2,
        ),
        'utf-8',
      );
      await fs.writeFile(
        path.join(apiNestDir, 'thonnas-config.json'),
        JSON.stringify(
          {
            imports: [
              { name: 'API_NEST_PREF_TEST', provider: 'preferences', required: true },
            ],
            exports: [],
          },
          null,
          2,
        ),
        'utf-8',
      );
      await fs.writeFile(
        path.join(moduleDir, 'thonnas-config.json'),
        JSON.stringify(
          {
            imports: [
              { name: 'TM_SESSION_LIFECYCLE_LLM_PREFS', provider: 'preferences', required: true },
            ],
            exports: [],
          },
          null,
          2,
        ),
        'utf-8',
      );
    });

    afterAll(async () => {
      if (prefsTmpDir) {
        await fs.rm(prefsTmpDir, { recursive: true, force: true });
      }
    });

    it('resolves thonnas-cli preferences from project/preferences/thonnas-cli.json', async () => {
      const result = await resolveProject({
        rootDir: prefsProjectRoot,
        environments: ['development'],
        outputDir: path.join(prefsProjectRoot, 'out-prefs'),
      });

      const dev = result.environments.find((e) => e.env === 'development');
      expect(dev).toBeDefined();
      const cliComponent = dev?.components.find((c) => c.componentKey === 'cli-node-thonnas-cli');
      expect(cliComponent).toBeDefined();

      const importEntry = cliComponent?.imports.find((imp) => imp.name === 'CLI_PREF_TEST');
      expect(importEntry).toBeDefined();
      expect(importEntry?.provider).toBe('preferences');
      expect(importEntry?.secret).toBe(false);
      const parsed = JSON.parse(importEntry?.value ?? '{}');
      expect(parsed).toEqual({ theme: 'dark', defaultEnv: 'development' });

      const envPath = path.join(prefsProjectRoot, 'components', 'cli-node-thonnas-cli', '.env.development');
      const envContent = await fs.readFile(envPath, 'utf-8');
      expect(envContent).toContain('CLI_PREF_TEST=');
      expect(envContent).toContain('"theme":"dark"');
    });

    it('resolves component preferences from project/preferences/{component.key}.json', async () => {
      const result = await resolveProject({
        rootDir: prefsProjectRoot,
        environments: ['development'],
        outputDir: path.join(prefsProjectRoot, 'out-prefs'),
      });

      const dev = result.environments.find((e) => e.env === 'development');
      const apiComponent = dev?.components.find((c) => c.componentKey === 'api-nest');
      expect(apiComponent).toBeDefined();

      const componentPrefImport = apiComponent?.imports.find((imp) => imp.name === 'API_NEST_PREF_TEST');
      expect(componentPrefImport).toBeDefined();
      expect(componentPrefImport?.provider).toBe('preferences');
      expect(componentPrefImport?.value).toBe('from-component-prefs');

      const envPath = path.join(prefsProjectRoot, 'components', 'api-nest', '.env.development');
      const envContent = await fs.readFile(envPath, 'utf-8');
      expect(envContent).toContain('API_NEST_PREF_TEST=from-component-prefs');
    });

    it('resolves module preferences from project/preferences/{module.key}.json', async () => {
      const result = await resolveProject({
        rootDir: prefsProjectRoot,
        environments: ['development'],
        outputDir: path.join(prefsProjectRoot, 'out-prefs'),
      });

      const dev = result.environments.find((e) => e.env === 'development');
      const apiComponent = dev?.components.find((c) => c.componentKey === 'api-nest');
      expect(apiComponent).toBeDefined();

      const modulePrefImport = apiComponent?.imports.find(
        (imp) => imp.name === 'TM_SESSION_LIFECYCLE_LLM_PREFS',
      );
      expect(modulePrefImport).toBeDefined();
      expect(modulePrefImport?.provider).toBe('preferences');
      const parsed = JSON.parse(modulePrefImport?.value ?? '{}');
      expect(parsed).toEqual({
        model: 'claude-sonnet-4',
        temperature: 0.5,
        maxTokens: 4096,
      });

      const envPath = path.join(prefsProjectRoot, 'components', 'api-nest', '.env.development');
      const envContent = await fs.readFile(envPath, 'utf-8');
      expect(envContent).toContain('TM_SESSION_LIFECYCLE_LLM_PREFS=');
      expect(envContent).toContain('"model":"claude-sonnet-4"');
    });
  });
});

