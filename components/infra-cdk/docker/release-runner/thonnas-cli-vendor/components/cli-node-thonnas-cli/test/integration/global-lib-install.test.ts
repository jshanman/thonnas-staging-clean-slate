/**
 * Integration: install -g -> lib list -g -> re-install (update) -> lib remove -g round trip
 * against a temp THONNAS_GLOBAL_HOME (FEAT-017 Phase 1). The real ~/.thonnas must stay untouched.
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { LibInstallCommand } from '../../src/commands/lib/install';
import { LibListCommand } from '../../src/commands/lib/list';
import { LibRemoveCommand } from '../../src/commands/lib/remove';
import { Logger } from '../../src/lib/logger';
import { LoadedPackage, PackageLoader } from '../../src/lib/package-loader';
import { VersionResolver } from '../../src/lib/version-resolver';
import { tryFindThonnasProjectRoot } from '../../src/lib/thonnas-project-root';

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'global-lib');

async function realHomeSnapshot(): Promise<string> {
  const real = path.join(os.homedir(), '.thonnas');
  if (!(await fs.pathExists(real))) return 'absent';
  const entries: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const stat = await fs.stat(full).catch(() => null);
      entries.push(`${full}:${stat?.size ?? 0}:${stat?.mtimeMs ?? 0}`);
      if (entry.isDirectory()) await walk(full);
    }
  };
  await walk(real);
  return entries.sort().join('\n');
}

describe('Integration: global lib install round trip', () => {
  let tmp: string;
  let globalRoot: string;
  let savedGlobalHome: string | undefined;
  let realBefore: string;
  let currentVersion: Record<string, string>;
  let logSpy: jest.SpyInstance;

  // @intent Build a LoadedPackage from a fixture dir, stamping the requested version
  async function loadFixture(name: string, version: string): Promise<LoadedPackage> {
    const key = name.replace('@thonnas/', '');
    const extractedPath = path.join(tmp, 'extracted', `${key}-${version}`);
    await fs.remove(extractedPath);
    await fs.copy(path.join(FIXTURES, key), extractedPath);
    const manifestPath = path.join(extractedPath, 'thonnas-package.json');
    const thonnasPackage = await fs.readJson(manifestPath);
    thonnasPackage.version = version;
    await fs.writeJson(manifestPath, thonnasPackage);
    if (version !== '1.0.0') await fs.writeFile(path.join(extractedPath, 'UPDATED.md'), `# ${key} ${version}`);
    return {
      name,
      version,
      metadata: { name, version, dist: { tarball: '' } } as any,
      manifest: { version: '1.0', package: name, package_version: version, patches: [] },
      extractedPath,
      thonnasPackage,
    };
  }

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-global-it-'));
    globalRoot = path.join(tmp, 'home');
    await fs.ensureDir(globalRoot);
    savedGlobalHome = process.env.THONNAS_GLOBAL_HOME;
    process.env.THONNAS_GLOBAL_HOME = globalRoot;
    realBefore = await realHomeSnapshot();
    currentVersion = { '@thonnas/fx-lib': '1.0.0', '@thonnas/fx-dep': '1.0.0', '@thonnas/fx-comp': '1.0.0' };

    jest.spyOn(Logger, 'info').mockImplementation();
    jest.spyOn(Logger, 'warn').mockImplementation();
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest
      .spyOn(VersionResolver.prototype, 'resolveVersion')
      .mockImplementation(async (name: string, range: string) =>
        range === 'latest' ? currentVersion[name] : currentVersion[name] ?? '1.0.0',
      );
    jest
      .spyOn(PackageLoader.prototype, 'loadPackage')
      .mockImplementation(async (name: string, version: string) => loadFixture(name, version));
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    if (savedGlobalHome === undefined) delete process.env.THONNAS_GLOBAL_HOME;
    else process.env.THONNAS_GLOBAL_HOME = savedGlobalHome;
    await fs.remove(tmp);
  });

  it('installs, lists, updates and removes a lib with its dependency, leaving the real home untouched', async () => {
    const libs = path.join(globalRoot, '.thonnas', 'libs');

    await new LibInstallCommand({ global: true, quiet: true, yes: true } as any, ['@thonnas/fx-lib@latest']).execute();

    // AC-1.1, AC-1.2: lib and sibling dependency under the global libs dir
    expect(await fs.pathExists(path.join(libs, 'fx-lib', 'thonnas-package.json'))).toBe(true);
    expect(await fs.pathExists(path.join(libs, 'fx-dep', 'thonnas-package.json'))).toBe(true);
    // AC-1.3: no project files in the global root, global manifest recorded
    expect((await fs.readdir(globalRoot)).sort()).toEqual(['.thonnas']);
    const manifest = await fs.readJson(path.join(globalRoot, '.thonnas', 'installed-packages.json'));
    expect(manifest.packages['@thonnas/fx-lib'].direct).toBe(true);
    expect(manifest.packages['@thonnas/fx-dep'].direct).toBe(false);
    expect(await fs.pathExists(path.join(globalRoot, '.thonnas', '.lock'))).toBe(false);

    // AC-2.1: list
    const lister = new LibListCommand({ global: true, quiet: true } as any);
    expect((await lister.getInstalledLibs()).map((lib) => lib.key)).toEqual(['fx-dep', 'fx-lib']);

    // AC-2.2: re-install a newer version replaces the files
    currentVersion['@thonnas/fx-lib'] = '2.0.0';
    await new LibInstallCommand({ global: true, quiet: true, yes: true } as any, ['@thonnas/fx-lib@latest']).execute();
    expect(await fs.pathExists(path.join(libs, 'fx-lib', 'UPDATED.md'))).toBe(true);

    // AC-5.5: a cwd under the global root is not a project
    const cwd = path.join(globalRoot, 'work', 'scratch');
    await fs.ensureDir(cwd);
    expect(tryFindThonnasProjectRoot(cwd)).toBeNull();

    // AC-2.3: remove prunes the orphaned dependency
    await new LibRemoveCommand({ global: true, quiet: true } as any, ['fx-lib']).execute();
    expect(await fs.pathExists(path.join(libs, 'fx-lib'))).toBe(false);
    expect(await fs.pathExists(path.join(libs, 'fx-dep'))).toBe(false);

    // AC-2.5: removing again fails naming the key and the searched path
    await expect(new LibRemoveCommand({ global: true, quiet: true } as any, ['fx-lib']).execute()).rejects.toThrow(
      /fx-lib.*not installed globally/,
    );

    // The real home was never touched
    expect(await realHomeSnapshot()).toBe(realBefore);
  });

  it('rejects a component with -g and installs nothing (AC-1.4)', async () => {
    await expect(
      new LibInstallCommand({ global: true, quiet: true, yes: true } as any, ['@thonnas/fx-comp@1.0.0']).execute(),
    ).rejects.toThrow(/Only libs can be installed globally/);
    expect(await fs.pathExists(path.join(globalRoot, '.thonnas', 'libs'))).toBe(false);
  });

  it('--dry-run writes no install tree or manifest (AC-1.5)', async () => {
    await new LibInstallCommand(
      { global: true, dryRun: true, json: true, yes: true } as any,
      ['@thonnas/fx-lib@latest'],
    ).execute();
    expect(await fs.pathExists(path.join(globalRoot, '.thonnas', 'libs'))).toBe(false);
    expect(await fs.pathExists(path.join(globalRoot, '.thonnas', 'installed-packages.json'))).toBe(false);
    const payload = JSON.parse(logSpy.mock.calls[0][0]);
    expect(payload.libs.map((lib: { name: string }) => lib.name).sort()).toEqual(['@thonnas/fx-dep', '@thonnas/fx-lib']);
  });
});

