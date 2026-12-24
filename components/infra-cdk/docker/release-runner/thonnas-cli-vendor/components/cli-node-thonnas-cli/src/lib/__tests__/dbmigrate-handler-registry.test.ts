import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { DbMigrateHandlerRegistry } from '../dbmigrate-handler-registry';

jest.mock('node:child_process', () => ({ execSync: jest.fn() }));
import { execSync } from 'node:child_process';
const mockExecSync = execSync as jest.Mock;

describe('DbMigrateHandlerRegistry.resolveComponentDir', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-dbmigrate-'));
  });

  afterEach(async () => {
    await fs.remove(tempDir);
  });

  it('prefers .thonnas/libs/{key} when both lib and component trees exist', async () => {
    const libDir = path.join(tempDir, '.thonnas', 'libs', 'dbmigrate-thonnas');
    const componentDir = path.join(tempDir, 'components', 'dbmigrate-thonnas');
    await fs.ensureDir(libDir);
    await fs.ensureDir(componentDir);
    await fs.writeJson(path.join(libDir, 'thonnas-package.json'), { name: 'lib' });
    await fs.writeJson(path.join(componentDir, 'thonnas-package.json'), { name: 'component' });

    const registry = new DbMigrateHandlerRegistry(tempDir);
    const resolved = await (registry as any).resolveComponentDir('dbmigrate-thonnas');
    expect(resolved).toBe(libDir);
  });

  it('falls back to components/{key}', async () => {
    const componentDir = path.join(tempDir, 'components', 'dbmigrate-thonnas');
    await fs.ensureDir(componentDir);
    await fs.writeJson(path.join(componentDir, 'thonnas-package.json'), { name: 'component' });

    const registry = new DbMigrateHandlerRegistry(tempDir);
    const resolved = await (registry as any).resolveComponentDir('dbmigrate-thonnas');
    expect(resolved).toBe(componentDir);
  });

  it('names both paths when neither tree has thonnas-package.json', async () => {
    const registry = new DbMigrateHandlerRegistry(tempDir);
    await expect((registry as any).resolveComponentDir('dbmigrate-thonnas')).rejects.toThrow(
      /not found at .*libs.* or .*components/,
    );
  });
});

describe('DbMigrateHandlerRegistry.getHandler -- builds on first use when the handler file is missing', () => {
  let tempDir: string;
  let componentDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-dbmigrate-'));
    componentDir = path.join(tempDir, 'components', 'dbmigrate-thonnas');
    await fs.ensureDir(componentDir);
    await fs.writeJson(path.join(componentDir, 'thonnas-package.json'), {
      name: '@thonnas/dbmigrate-thonnas',
      version: '0.1.0',
      thonnas: {
        package_type: 'component',
        'config.thonnas.handlers': { 'db-migrate': 'dist/cli/handlers.js#handleDbMigrate' },
      },
    });
    mockExecSync.mockReset();
  });

  afterEach(async () => {
    await fs.remove(tempDir);
  });

  it('runs npm install + npm run build, then loads the now-present handler -- a fresh marketplace install never ships pre-built dist/, same as every other component', async () => {
    await fs.writeJson(path.join(componentDir, 'package.json'), { scripts: { build: 'tsc' } });
    mockExecSync.mockImplementation((cmd: string) => {
      if (cmd === 'npm run build') {
        fs.ensureDirSync(path.join(componentDir, 'dist', 'cli'));
        fs.writeFileSync(
          path.join(componentDir, 'dist', 'cli', 'handlers.js'),
          'exports.handleDbMigrate = async () => ({ success: true });',
        );
      }
      return Buffer.from('');
    });

    const registry = new DbMigrateHandlerRegistry(tempDir);
    const handler = await registry.getHandler();

    expect(mockExecSync).toHaveBeenCalledWith('npm install', expect.objectContaining({ cwd: componentDir }));
    expect(mockExecSync).toHaveBeenCalledWith('npm run build', expect.objectContaining({ cwd: componentDir }));
    await expect(handler({} as any)).resolves.toEqual({ success: true });
  });

  it('raises the original clear error, without attempting a build, when the component declares no build script', async () => {
    await fs.writeJson(path.join(componentDir, 'package.json'), { scripts: {} });

    const registry = new DbMigrateHandlerRegistry(tempDir);
    await expect(registry.getHandler()).rejects.toThrow(/not found for implementation "dbmigrate-thonnas"/);
    expect(mockExecSync).not.toHaveBeenCalled();
  });

  it('still raises a clear error if the build attempt itself does not produce the handler file', async () => {
    await fs.writeJson(path.join(componentDir, 'package.json'), { scripts: { build: 'tsc' } });
    mockExecSync.mockImplementation(() => Buffer.from('')); // build "succeeds" but writes nothing

    const registry = new DbMigrateHandlerRegistry(tempDir);
    await expect(registry.getHandler()).rejects.toThrow(/even after attempting to build it/);
  });
});

