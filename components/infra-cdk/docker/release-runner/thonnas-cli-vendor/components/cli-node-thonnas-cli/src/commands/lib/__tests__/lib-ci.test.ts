import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { LibCiCommand } from '../ci';
import { CommandBase } from '../../../lib/command-base';
import { PackageLoader } from '../../../lib/package-loader';
import * as libInstaller from '../../../lib/lib-installer';

describe('LibCiCommand', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-lib-ci-cmd-'));
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await fs.remove(tempDir);
    jest.restoreAllMocks();
  });

  it('rejects package arguments', async () => {
    const cmd = new LibCiCommand({ quiet: true, projectRoot: tempDir } as any, ['@thonnas/sdk-thonnas']);
    await expect(cmd.execute()).rejects.toThrow(/does not take a package argument/);
  });

  it('fails when dependencies exist and the lock is missing', async () => {
    await fs.writeJson(path.join(tempDir, 'thonnas-package.json'), {
      name: 'demo',
      version: '1.0.0',
      dependencies: { '@thonnas/sdk-thonnas': '^1.0.0' },
    });
    const cmd = new LibCiCommand({ quiet: true, projectRoot: tempDir } as any);
    await expect(cmd.execute()).rejects.toThrow(/thonnas-package-lock.json is missing/);
  });

  it('succeeds with zero work when there are no deps and no lock', async () => {
    await fs.writeJson(path.join(tempDir, 'thonnas-package.json'), {
      name: 'demo',
      version: '1.0.0',
      dependencies: {},
    });
    const cmd = new LibCiCommand({ quiet: true, json: true, projectRoot: tempDir } as any);
    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    await cmd.execute();
    const payload = JSON.parse(String(logSpy.mock.calls[0][0]));
    expect(payload.ok).toBe(true);
    expect(payload.count).toBe(0);
  });

  it('fails when thonnas-package.json is missing', async () => {
    const cmd = new LibCiCommand({ quiet: true, projectRoot: tempDir } as any);
    await expect(cmd.execute()).rejects.toThrow(/No thonnas-package.json/);
  });

  it('fails when the lock does not match the manifest', async () => {
    await fs.writeJson(path.join(tempDir, 'thonnas-package.json'), {
      name: 'demo',
      version: '1.0.0',
      dependencies: { '@thonnas/sdk-thonnas': '^2.0.0' },
    });
    await fs.writeJson(path.join(tempDir, 'thonnas-package-lock.json'), {
      lockfileVersion: 1,
      name: 'demo',
      version: '1.0.0',
      packages: {
        '@thonnas/sdk-thonnas': {
          version: '1.0.0',
          package_type: 'lib',
          key: 'sdk-thonnas',
          direct: true,
        },
      },
    });
    const cmd = new LibCiCommand({ quiet: true, projectRoot: tempDir } as any);
    await expect(cmd.execute()).rejects.toThrow(/does not match/);
  });

  it('emits missing_peers JSON then throws', async () => {
    await fs.writeJson(path.join(tempDir, 'thonnas-package.json'), {
      name: 'demo',
      version: '1.0.0',
      dependencies: { '@thonnas/sdk-thonnas': '^1.0.0' },
    });
    await fs.writeJson(path.join(tempDir, 'thonnas-package-lock.json'), {
      lockfileVersion: 1,
      name: 'demo',
      version: '1.0.0',
      packages: {
        '@thonnas/sdk-thonnas': {
          version: '1.0.0',
          package_type: 'lib',
          key: 'sdk-thonnas',
          direct: true,
          dependencies: { '@thonnas/api-nest': '^1.0.0' },
        },
        '@thonnas/api-nest': {
          version: '1.0.0',
          package_type: 'component',
          key: 'api-nest',
          direct: false,
        },
      },
    });
    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    const cmd = new LibCiCommand({ quiet: true, json: true, projectRoot: tempDir } as any);
    await expect(cmd.execute()).rejects.toThrow(/peers are missing/);
    const payload = JSON.parse(String(logSpy.mock.calls[0][0]));
    expect(payload.ok).toBe(false);
    expect(payload.missing_peers[0].name).toBe('@thonnas/api-nest');
  });

  it('dry-run lists locked libs without wiping or copying', async () => {
    await fs.writeJson(path.join(tempDir, 'thonnas-package.json'), {
      name: 'demo',
      version: '1.0.0',
      dependencies: { '@thonnas/sdk-thonnas': '^1.0.0' },
    });
    await fs.writeJson(path.join(tempDir, 'thonnas-package-lock.json'), {
      lockfileVersion: 1,
      name: 'demo',
      version: '1.0.0',
      packages: {
        '@thonnas/sdk-thonnas': {
          version: '1.2.3',
          package_type: 'lib',
          key: 'sdk-thonnas',
          direct: true,
        },
      },
    });
    const stale = path.join(tempDir, '.thonnas', 'libs', 'stale-lib');
    await fs.ensureDir(stale);
    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    const cmd = new LibCiCommand({ quiet: true, json: true, dryRun: true, projectRoot: tempDir } as any);
    await cmd.execute();
    const payload = JSON.parse(String(logSpy.mock.calls[0][0]));
    expect(payload.libs).toEqual(['@thonnas/sdk-thonnas']);
    expect(await fs.pathExists(stale)).toBe(true);
  });

  async function writeMatchingLock(): Promise<void> {
    await fs.writeJson(path.join(tempDir, 'thonnas-package.json'), {
      name: 'demo',
      version: '1.0.0',
      dependencies: { '@thonnas/sdk-thonnas': '^1.0.0' },
    });
    await fs.writeJson(path.join(tempDir, 'thonnas-package-lock.json'), {
      lockfileVersion: 1,
      name: 'demo',
      version: '1.0.0',
      packages: {
        '@thonnas/sdk-thonnas': {
          version: '1.2.3',
          package_type: 'lib',
          key: 'sdk-thonnas',
          direct: true,
        },
      },
    });
  }

  it('wipes unrecorded copies and recopies locked libs', async () => {
    await writeMatchingLock();
    await fs.ensureDir(path.join(tempDir, '.thonnas', 'libs', 'stale-lib'));
    jest.spyOn(PackageLoader.prototype, 'loadPackage').mockResolvedValue({
      name: '@thonnas/sdk-thonnas',
      version: '1.2.3',
      thonnasPackage: {
        name: '@thonnas/sdk-thonnas',
        version: '1.2.3',
        thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
      },
    } as any);
    jest.spyOn(libInstaller, 'installLoadedLib').mockResolvedValue({
      name: '@thonnas/sdk-thonnas',
      version: '1.2.3',
      key: 'sdk-thonnas',
      path: path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas'),
    });

    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    const cmd = new LibCiCommand({ quiet: true, json: true, projectRoot: tempDir } as any);
    await cmd.execute();
    const payload = JSON.parse(String(logSpy.mock.calls[0][0]));
    expect(payload.ok).toBe(true);
    expect(payload.libs).toEqual(['sdk-thonnas']);
    expect(await fs.pathExists(path.join(tempDir, '.thonnas', 'libs', 'stale-lib'))).toBe(false);
  });

  it('records skipped dest-linked libs and rejects a non-lib lock artifact', async () => {
    await writeMatchingLock();
    jest.spyOn(PackageLoader.prototype, 'loadPackage').mockResolvedValue({
      name: '@thonnas/sdk-thonnas',
      version: '1.2.3',
      thonnasPackage: {
        name: '@thonnas/sdk-thonnas',
        version: '1.2.3',
        thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
      },
    } as any);
    jest.spyOn(libInstaller, 'installLoadedLib').mockResolvedValue({
      name: '@thonnas/sdk-thonnas',
      version: '1.2.3',
      key: 'sdk-thonnas',
      path: path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas'),
      skipped: true,
      skipReason: 'dest-linked',
    });
    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    await new LibCiCommand({ quiet: true, json: true, projectRoot: tempDir } as any).execute();
    expect(JSON.parse(String(logSpy.mock.calls[0][0])).skipped).toEqual(['sdk-thonnas']);

    jest.spyOn(PackageLoader.prototype, 'loadPackage').mockResolvedValue({
      name: '@thonnas/sdk-thonnas',
      version: '1.2.3',
      thonnasPackage: {
        name: '@thonnas/sdk-thonnas',
        version: '1.2.3',
        thonnas: { package_type: 'component', key: 'sdk-thonnas' },
      },
    } as any);
    await expect(
      new LibCiCommand({ quiet: true, projectRoot: tempDir } as any).execute(),
    ).rejects.toThrow(/package_type=/);
  });

  it('uses local packages and prints skipped dest-links in text mode', async () => {
    await writeMatchingLock();
    jest.spyOn(PackageLoader.prototype, 'loadPackage').mockResolvedValue({
      name: '@thonnas/sdk-thonnas',
      version: '1.2.3',
      thonnasPackage: {
        name: '@thonnas/sdk-thonnas',
        version: '1.2.3',
        thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
      },
    } as any);
    jest.spyOn(libInstaller, 'installLoadedLib').mockResolvedValue({
      name: '@thonnas/sdk-thonnas',
      version: '1.2.3',
      key: 'sdk-thonnas',
      path: path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas'),
      skipped: true,
      skipReason: 'dest-linked',
    });
    const cmd = new LibCiCommand({
      projectRoot: tempDir,
      useLocalPackages: path.join(tempDir, 'local'),
    } as any);
    expect(cmd.getCommandName()).toBe('lib ci');
    await cmd.execute();
  });

  it('exposes a transaction id and accepts boolean useLocalPackages', async () => {
    await writeMatchingLock();
    jest.spyOn(PackageLoader.prototype, 'loadPackage').mockResolvedValue({
      name: '@thonnas/sdk-thonnas',
      version: '1.2.3',
      thonnasPackage: {
        name: '@thonnas/sdk-thonnas',
        version: '1.2.3',
        thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
      },
    } as any);
    jest.spyOn(libInstaller, 'installLoadedLib').mockResolvedValue({
      name: '@thonnas/sdk-thonnas',
      version: '1.2.3',
      key: 'sdk-thonnas',
      path: path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas'),
    });
    const cmd = new LibCiCommand({
      projectRoot: tempDir,
      json: true,
      useLocalPackages: true,
    } as any);
    expect(cmd.getTransactionId()).toMatch(/^lib-ci-\d+$/);
    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    await cmd.execute();
    expect(JSON.parse(String(logSpy.mock.calls[0][0])).ok).toBe(true);
  });

  it('defaults projectRoot to the current working directory', () => {
    const cmd = new LibCiCommand({ quiet: true, json: true } as any);
    expect(cmd.getCommandName()).toBe('lib ci');
    expect(cmd.getTransactionId()).toMatch(/^lib-ci-/);
  });
});

