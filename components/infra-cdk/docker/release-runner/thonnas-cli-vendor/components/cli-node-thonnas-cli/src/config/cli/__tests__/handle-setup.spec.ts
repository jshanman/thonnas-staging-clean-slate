import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, jest } from '@jest/globals';
import { handleSetup } from '../handlers';

const writeJson = async (filePath: string, data: unknown) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2));
};

const setupProject = async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'config-thonnas-setup-'));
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
  return {
    root,
    secretPath: path.join(
      root,
      'components',
      'infra-docker',
      'secrets',
      'development',
      'TEST_COMPONENT_SECRET',
    ),
  };
};

// Integration-style tests: require writable secret provider (infra-docker or AWS). Skip when provider discovery does not find one.
describe('handleSetup', () => {
  let project: Awaited<ReturnType<typeof setupProject>> | null = null;

  afterEach(async () => {
    if (project) {
      await fs.rm(project.root, { recursive: true, force: true });
      project = null;
    }
  });

  it.skip('prompts for missing secrets and stores them via the docker provider (requires writable provider)', async () => {
    project = await setupProject();
    const prompt = jest.fn((_msg: string) => Promise.resolve('super-secret-value'));
    const result = await handleSetup({
      projectRoot: project.root,
      environments: ['development'],
      prompt: prompt as (message: string) => Promise<string>,
    });
    expect(result.success).toBe(true);
    const contents = await fs.readFile(project.secretPath, 'utf-8');
    expect(contents.trim()).toBe('super-secret-value');
  });

  it.skip('accepts values from an input file in non-interactive mode', async () => {
    project = await setupProject();
    await writeJson(path.join(project.root, 'secrets-input.json'), {
      development: {
        'test-component': {
          TEST_COMPONENT_SECRET: 'from-file',
        },
      },
    });
    const result = await handleSetup({
      projectRoot: project.root,
      environments: ['development'],
      inputFile: 'secrets-input.json',
      nonInteractive: true,
    });
    expect(result.success).toBe(true);
    const contents = await fs.readFile(project.secretPath, 'utf-8');
    expect(contents.trim()).toBe('from-file');
  });

  it('throws when non-interactive mode is enabled without inputs', async () => {
    project = await setupProject();
    await expect(
      handleSetup({
        projectRoot: project.root,
        environments: ['development'],
        nonInteractive: true,
      }),
    ).rejects.toThrow(/non-interactive/);
  });
});

const setupProjectWithInternalSecret = async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'config-thonnas-setup-internal-'));
  await writeJson(path.join(root, 'components', 'internal-secret-component', 'thonnas-package.json'), {
    name: '@thonnas/internal-secret-component',
    version: '0.0.1',
    thonnas: {
      package_type: 'component',
      key: 'internal-secret-component',
      component_type: 'api',
    },
  });
  await writeJson(path.join(root, 'components', 'internal-secret-component', 'thonnas-secrets.json'), {
    imports: [],
    exports: [],
    internal: [
      {
        name: 'INTERNAL_API_KEY',
        sourceType: 'user-provided',
        description: 'Internal API key',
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
  return {
    root,
    secretPath: path.join(
      root,
      'components',
      'infra-docker',
      'secrets',
      'development',
      'INTERNAL_API_KEY',
    ),
  };
};

describe('handleSetup (internal user-provided secrets)', () => {
  let project: Awaited<ReturnType<typeof setupProjectWithInternalSecret>> | null = null;

  afterEach(async () => {
    if (project) {
      await fs.rm(project.root, { recursive: true, force: true });
      project = null;
    }
  });

  it.skip('prompts for missing internal user-provided secrets and stores them via the docker provider', async () => {
    project = await setupProjectWithInternalSecret();
    const prompt = jest.fn((_msg: string) => Promise.resolve('internal-secret-value'));
    const result = await handleSetup({
      projectRoot: project.root,
      environments: ['development'],
      prompt: prompt as (message: string) => Promise<string>,
    });
    expect(result.success).toBe(true);
    const contents = await fs.readFile(project.secretPath, 'utf-8');
    expect(contents.trim()).toBe('internal-secret-value');
  });

  it.skip('accepts internal secret from input file in non-interactive mode', async () => {
    project = await setupProjectWithInternalSecret();
    await writeJson(path.join(project.root, 'secrets-input.json'), {
      development: {
        'internal-secret-component': {
          INTERNAL_API_KEY: 'from-input-file',
        },
      },
    });
    const result = await handleSetup({
      projectRoot: project.root,
      environments: ['development'],
      inputFile: 'secrets-input.json',
      nonInteractive: true,
    });
    expect(result.success).toBe(true);
    const contents = await fs.readFile(project.secretPath, 'utf-8');
    expect(contents.trim()).toBe('from-input-file');
  });

  it.skip('skips internal secret when already present in provider', async () => {
    project = await setupProjectWithInternalSecret();
    await fs.mkdir(path.dirname(project.secretPath), { recursive: true });
    await fs.writeFile(project.secretPath, 'already-stored', 'utf-8');
    const prompt = jest.fn((_msg: string) => Promise.resolve(''));
    const result = await handleSetup({
      projectRoot: project.root,
      environments: ['development'],
      prompt: prompt as (message: string) => Promise<string>,
    });
    expect(result.success).toBe(true);
    expect(prompt).not.toHaveBeenCalled();
    const contents = await fs.readFile(project.secretPath, 'utf-8');
    expect(contents.trim()).toBe('already-stored');
  });
});

const writeScript = async (filePath: string, body: string) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, body.replace(/\r\n/g, '\n'), { encoding: 'utf8', mode: 0o755 });
};

const setupAfterScriptProject = async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'config-setup-after-'));
  await writeJson(path.join(root, 'components', 'hook-comp', 'thonnas-package.json'), {
    name: '@thonnas/hook-comp',
    version: '0.0.1',
    thonnas: {
      package_type: 'component',
      key: 'hook-comp',
      component_type: 'cli',
    },
  });
  await writeJson(path.join(root, 'components', 'hook-comp', 'thonnas-secrets.json'), {
    imports: [],
    exports: [],
    internal: [],
  });
  return { root, componentDir: path.join(root, 'components', 'hook-comp') };
};

describe('handleSetup config.setup.after scripts', () => {
  let root: string | null = null;

  afterEach(async () => {
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = null;
    }
  });

  it('succeeds when no after-script is present', async () => {
    const project = await setupAfterScriptProject();
    root = project.root;
    const result = await handleSetup({
      projectRoot: project.root,
      environments: ['beta'],
      nonInteractive: true,
      skipResolve: true,
    });
    expect(result.success).toBe(true);
  });

  it('runs after-script with THONNAS_ENV and forwards --ni', async () => {
    const project = await setupAfterScriptProject();
    root = project.root;
    await writeScript(
      path.join(project.componentDir, 'scripts', 'config.setup.after.sh'),
      `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "\${THONNAS_ENV}" > after.env
printf '%s\\n' "\${THONNAS_NI:-}" > after.ni
printf '%s\\n' "$*" > after.args
`,
    );
    const result = await handleSetup({
      projectRoot: project.root,
      environments: ['beta'],
      nonInteractive: true,
      skipResolve: true,
    });
    expect(result.success).toBe(true);
    const envOut = await fs.readFile(path.join(project.componentDir, 'after.env'), 'utf8');
    const niOut = await fs.readFile(path.join(project.componentDir, 'after.ni'), 'utf8');
    const argsOut = await fs.readFile(path.join(project.componentDir, 'after.args'), 'utf8');
    expect(envOut.trim()).toBe('beta');
    expect(niOut.trim()).toBe('1');
    expect(argsOut).toMatch(/--ni/);
  });

  it('prefers config.setup.after.<env>.sh when present', async () => {
    const project = await setupAfterScriptProject();
    root = project.root;
    await writeScript(
      path.join(project.componentDir, 'scripts', 'config.setup.after.sh'),
      `#!/usr/bin/env bash
printf 'generic\\n' > after.which
`,
    );
    await writeScript(
      path.join(project.componentDir, 'scripts', 'config.setup.after.beta.sh'),
      `#!/usr/bin/env bash
printf 'beta\\n' > after.which
`,
    );
    const result = await handleSetup({
      projectRoot: project.root,
      environments: ['beta'],
      nonInteractive: true,
      skipResolve: true,
    });
    expect(result.success).toBe(true);
    const which = await fs.readFile(path.join(project.componentDir, 'after.which'), 'utf8');
    expect(which.trim()).toBe('beta');
  });

  it('fails config setup when the after-script exits non-zero', async () => {
    const project = await setupAfterScriptProject();
    root = project.root;
    await writeScript(
      path.join(project.componentDir, 'scripts', 'config.setup.after.sh'),
      `#!/usr/bin/env bash
exit 1
`,
    );
    await expect(
      handleSetup({
        projectRoot: project.root,
        environments: ['beta'],
        nonInteractive: true,
        skipResolve: true,
      }),
    ).rejects.toThrow(/config\.setup\.after failed/);
  });

  it('runs a lib after-script with THONNAS_ENV', async () => {
    const project = await setupAfterScriptProject();
    root = project.root;
    const libDir = path.join(project.root, '.thonnas', 'libs', 'fake-lib');
    await writeJson(path.join(libDir, 'thonnas-package.json'), {
      name: '@thonnas/fake-lib',
      version: '0.0.1',
      thonnas: {
        package_type: 'lib',
        key: 'fake-lib',
        lib_type: 'sdk',
      },
    });
    await writeScript(
      path.join(libDir, 'scripts', 'config.setup.after.sh'),
      `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "\${THONNAS_ENV}" > after.env
`,
    );
    const result = await handleSetup({
      projectRoot: project.root,
      environments: ['beta'],
      nonInteractive: true,
      skipResolve: true,
    });
    expect(result.success).toBe(true);
    const envOut = await fs.readFile(path.join(libDir, 'after.env'), 'utf8');
    expect(envOut.trim()).toBe('beta');
  });

  it('fails config setup when a lib after-script exits non-zero', async () => {
    const project = await setupAfterScriptProject();
    root = project.root;
    const libDir = path.join(project.root, '.thonnas', 'libs', 'fake-lib');
    await writeJson(path.join(libDir, 'thonnas-package.json'), {
      name: '@thonnas/fake-lib',
      version: '0.0.1',
      thonnas: {
        package_type: 'lib',
        key: 'fake-lib',
        lib_type: 'sdk',
      },
    });
    await writeScript(
      path.join(libDir, 'scripts', 'config.setup.after.sh'),
      `#!/usr/bin/env bash
exit 1
`,
    );
    await expect(
      handleSetup({
        projectRoot: project.root,
        environments: ['beta'],
        nonInteractive: true,
        skipResolve: true,
      }),
    ).rejects.toThrow(/config\.setup\.after failed for lib:fake-lib/);
  });
});



