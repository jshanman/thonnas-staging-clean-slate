import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { ConfigCommandRunner } from '../config-command';
import { OutputFormatter } from '../../../lib/output-formatter';
import * as handlers from '../../../config/cli/handlers';

describe('ConfigCommandRunner', () => {
  let tmpDir: string | null = null;

  afterEach(async () => {
    jest.restoreAllMocks();
    if (tmpDir) {
      await fs.remove(tmpDir);
      tmpDir = null;
    }
  });

  it('calls inlined handleResolve with project root and options', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-cli-config-'));
    await fs.writeFile(
      path.join(tmpDir!, 'thonnas-package.json'),
      JSON.stringify({ name: 'test-project', version: '1.0.0' }, null, 2),
    );
    const resolveSpy = jest.spyOn(handlers, 'handleResolve').mockResolvedValue({
      success: true,
      message: 'inlined-resolve',
      outputDir: '/tmp/out',
    });
    jest.spyOn(OutputFormatter, 'info').mockImplementation(() => undefined as any);

    const runner = new ConfigCommandRunner({ projectRoot: tmpDir! });
    await runner.resolve({
      environments: ['development'],
      gitTag: 'v9.9.9',
      deploySlug: 'test-slug',
    });

    expect(resolveSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        projectRoot: tmpDir,
        environments: ['development'],
        gitTag: 'v9.9.9',
        deploySlug: 'test-slug',
      }),
    );
  });

  it('calls inlined handleGet and outputs JSON', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-cli-config-'));
    await fs.writeFile(
      path.join(tmpDir!, 'thonnas-package.json'),
      JSON.stringify({ name: 'test-project', version: '1.0.0' }, null, 2),
    );
    const getSpy = jest.spyOn(handlers, 'handleGet').mockResolvedValue({
      success: true,
      resolved: { FOO: 'bar' },
      missing: [],
      warnings: [],
    });
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    const runner = new ConfigCommandRunner({ projectRoot: tmpDir! });
    await runner.get({ env: 'development', vars: 'FOO' });

    expect(getSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        projectRoot: tmpDir,
        env: 'development',
        vars: ['FOO'],
      }),
    );
    expect(logSpy).toHaveBeenCalledWith(JSON.stringify({
      success: true,
      resolved: { FOO: 'bar' },
      missing: [],
      warnings: [],
    }));
  });

  it('reads from component thonnas-config.json config section when --key and --component are used', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-cli-config-'));
    await fs.writeFile(
      path.join(tmpDir!, 'thonnas-package.json'),
      JSON.stringify({ name: 'test-project', version: '1.0.0' }, null, 2),
    );
    await fs.mkdir(path.join(tmpDir!, 'components', 'cli-node-thonnas-cli'), { recursive: true });
    await fs.writeFile(
      path.join(tmpDir!, 'components', 'cli-node-thonnas-cli', 'thonnas-config.json'),
      JSON.stringify({
        config: {
          default: { test: 'default', other: 'fallback' },
          development: { test: 'dev' },
        },
        imports: [],
        exports: [],
      }, null, 2),
    );
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    const runner = new ConfigCommandRunner({ projectRoot: tmpDir! });
    await runner.get({ env: 'development', key: 'test', component: 'cli-node-thonnas-cli' });

    expect(logSpy).toHaveBeenCalledWith('dev');
  });

  it('returns env var override when internal path maps config key (process.env then .env)', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-cli-config-'));
    await fs.writeFile(
      path.join(tmpDir!, 'thonnas-package.json'),
      JSON.stringify({ name: 'test-project', version: '1.0.0' }, null, 2),
    );
    await fs.mkdir(path.join(tmpDir!, 'components', 'cli-node-thonnas-cli'), { recursive: true });
    await fs.writeFile(
      path.join(tmpDir!, 'components', 'cli-node-thonnas-cli', 'thonnas-config.json'),
      JSON.stringify({
        config: {
          default: { registry_url: 'http://localhost:3051' },
          development: { registry_url: 'http://localhost:3051' },
        },
        imports: [],
        exports: [],
        internal: [
          { name: 'CLI_NODE_THONNAS_CLI_REGISTRY_URL', path: 'config.registry_url', description: 'Registry URL' },
        ],
      }, null, 2),
    );
    await fs.writeFile(
      path.join(tmpDir!, 'components', 'cli-node-thonnas-cli', '.env.development'),
      'CLI_NODE_THONNAS_CLI_REGISTRY_URL=http://from-env-file:3051\n',
    );
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    const runner = new ConfigCommandRunner({ projectRoot: tmpDir! });
    await runner.get({ env: 'development', key: 'registry_url', component: 'cli-node-thonnas-cli' });

    expect(logSpy).toHaveBeenCalledWith('http://from-env-file:3051');
  });

  it('outputs raw value when --var is used (single env var for piping)', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-cli-config-'));
    await fs.writeFile(
      path.join(tmpDir!, 'thonnas-package.json'),
      JSON.stringify({ name: 'test-project', version: '1.0.0' }, null, 2),
    );
    const getSpy = jest.spyOn(handlers, 'handleGet').mockResolvedValue({
      success: true,
      resolved: { MY_VAR: 'my-raw-value' },
      missing: [],
      warnings: [],
    });
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    const runner = new ConfigCommandRunner({ projectRoot: tmpDir! });
    await runner.get({ env: 'development', var: 'MY_VAR' });

    expect(getSpy).toHaveBeenCalledWith(expect.objectContaining({ var: 'MY_VAR' }));
    expect(logSpy).toHaveBeenCalledWith('my-raw-value');
  });

  it('reads from module thonnas-config.json when --key, --component, and --module are used', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-cli-config-'));
    await fs.writeFile(
      path.join(tmpDir!, 'thonnas-package.json'),
      JSON.stringify({ name: 'test-project', version: '1.0.0' }, null, 2),
    );
    const componentDir = path.join(tmpDir!, 'components', 'my-component');
    const moduleDir = path.join(componentDir, 'src', 'modules', 'tm-foo');
    await fs.mkdir(moduleDir, { recursive: true });
    await fs.writeFile(
      path.join(componentDir, 'thonnas-package.json'),
      JSON.stringify({
        name: '@thonnas/my-component',
        version: '1.0.0',
        thonnas: { key: 'my-component', package_type: 'component', component_type: 'api', module_path: 'src/modules' },
      }, null, 2),
    );
    await fs.writeFile(
      path.join(moduleDir, 'thonnas-config.json'),
      JSON.stringify({
        config: { default: { foo: 'default-foo' }, development: { foo: 'from-module' } },
        imports: [],
        exports: [],
      }, null, 2),
    );
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    const runner = new ConfigCommandRunner({ projectRoot: tmpDir! });
    await runner.get({ env: 'development', key: 'foo', component: 'my-component', module: 'tm-foo' });

    expect(logSpy).toHaveBeenCalledWith('from-module');
  });
});

describe('ConfigCommandRunner.get (mocked handleGet)', () => {
  let tmpDir: string | null = null;
  let getSpy: jest.SpyInstance;
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    getSpy = jest.spyOn(handlers, 'handleGet');
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    if (tmpDir) {
      await fs.remove(tmpDir);
      tmpDir = null;
    }
  });

  const withProjectRoot = async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-cli-config-'));
    await fs.writeFile(
      path.join(tmpDir!, 'thonnas-package.json'),
      JSON.stringify({ name: 'test-project', version: '1.0.0' }, null, 2),
    );
    return tmpDir!;
  };

  it('passes vars array and env to handleGet and outputs JSON when only --vars is used', async () => {
    const projectRoot = await withProjectRoot();
    getSpy.mockResolvedValue({
      success: true,
      resolved: { A: '1', B: '2' },
      missing: [],
      warnings: [],
    });

    const runner = new ConfigCommandRunner({ projectRoot });
    await runner.get({ env: 'beta', vars: 'A,B' });

    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(getSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        projectRoot,
        env: 'beta',
        vars: ['A', 'B'],
        key: undefined,
        component: undefined,
        module: undefined,
        var: undefined,
      }),
    );
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith(
      JSON.stringify({ success: true, resolved: { A: '1', B: '2' }, missing: [], warnings: [] }),
    );
  });

  it('passes var to handleGet and outputs only raw value when --var is used', async () => {
    const projectRoot = await withProjectRoot();
    getSpy.mockResolvedValue({
      success: true,
      resolved: { REGISTRY_URL: 'https://registry.example.com' },
      missing: [],
      warnings: [],
    });

    const runner = new ConfigCommandRunner({ projectRoot });
    await runner.get({ env: 'development', var: 'REGISTRY_URL' });

    expect(getSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        var: 'REGISTRY_URL',
        env: 'development',
        vars: [],
      }),
    );
    expect(logSpy).toHaveBeenCalledWith('https://registry.example.com');
  });

  it('outputs empty string when --var is used but value is missing', async () => {
    const projectRoot = await withProjectRoot();
    getSpy.mockResolvedValue({
      success: false,
      resolved: {},
      missing: ['MISSING_VAR'],
      warnings: ['Variable "MISSING_VAR" not found'],
    });

    const runner = new ConfigCommandRunner({ projectRoot });
    await runner.get({ var: 'MISSING_VAR' });

    expect(logSpy).toHaveBeenCalledWith('');
  });

  it('passes key and component (no module) to handleGet and outputs raw value', async () => {
    const projectRoot = await withProjectRoot();
    getSpy.mockResolvedValue({
      success: true,
      resolved: { install_url: 'https://example.com/install' },
      missing: [],
      warnings: [],
    });

    const runner = new ConfigCommandRunner({ projectRoot });
    await runner.get({ key: 'install_url', component: 'cli-node-thonnas-cli', env: 'development' });

    expect(getSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'install_url',
        component: 'cli-node-thonnas-cli',
        module: undefined,
        var: undefined,
      }),
    );
    expect(logSpy).toHaveBeenCalledWith('https://example.com/install');
  });

  it('passes key, component, and module to handleGet and outputs raw value', async () => {
    const projectRoot = await withProjectRoot();
    getSpy.mockResolvedValue({
      success: true,
      resolved: { foo: 'from-module-config' },
      missing: [],
      warnings: [],
    });

    const runner = new ConfigCommandRunner({ projectRoot });
    await runner.get({
      key: 'foo',
      component: 'web-react-docusaurus',
      module: 'tm-docs',
      env: 'beta',
    });

    expect(getSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'foo',
        component: 'web-react-docusaurus',
        module: 'tm-docs',
      }),
    );
    expect(logSpy).toHaveBeenCalledWith('from-module-config');
  });

  it('outputs empty string when --key + --component return empty resolved value', async () => {
    const projectRoot = await withProjectRoot();
    getSpy.mockResolvedValue({
      success: true,
      resolved: { optional_key: '' },
      missing: [],
      warnings: [],
    });

    const runner = new ConfigCommandRunner({ projectRoot });
    await runner.get({ key: 'optional_key', component: 'some-component' });

    expect(logSpy).toHaveBeenCalledWith('');
  });

  it('passes default env development when env not specified', async () => {
    const projectRoot = await withProjectRoot();
    getSpy.mockResolvedValue({ success: true, resolved: {}, missing: [], warnings: [] });

    const runner = new ConfigCommandRunner({ projectRoot });
    await runner.get({ vars: 'X' });

    expect(getSpy).toHaveBeenCalledWith(
      expect.objectContaining({ env: 'development' }),
    );
  });

  it('outputs JSON with warnings when no vars/key/component/var and handleGet returns warnings', async () => {
    const projectRoot = await withProjectRoot();
    getSpy.mockResolvedValue({
      success: true,
      resolved: {},
      missing: [],
      warnings: ['No variables specified. Use --vars <list>, --var <name>, or --key with --component.'],
    });

    const runner = new ConfigCommandRunner({ projectRoot });
    await runner.get({ vars: '' });

    expect(logSpy).toHaveBeenCalledWith(
      JSON.stringify({
        success: true,
        resolved: {},
        missing: [],
        warnings: ['No variables specified. Use --vars <list>, --var <name>, or --key with --component.'],
      }),
    );
  });

  it('trims vars from comma-separated string', async () => {
    const projectRoot = await withProjectRoot();
    getSpy.mockResolvedValue({ success: true, resolved: {}, missing: [], warnings: [] });

    const runner = new ConfigCommandRunner({ projectRoot });
    await runner.get({ vars: '  FOO , BAR  ' });

    expect(getSpy).toHaveBeenCalledWith(
      expect.objectContaining({ vars: ['FOO', 'BAR'] }),
    );
  });
});

