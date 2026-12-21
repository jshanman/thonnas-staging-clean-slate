import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import {
  ensureLibsGitignored,
  getLibInstallKey,
  installLibDependencies,
  installLoadedLib,
  updateRootLibDependency,
} from '../lib-installer';
import { LoadedPackage } from '../package-loader';

describe('lib-installer', () => {
  let tempDir: string;
  let extractedPath: string;

  beforeEach(async () => {
    tempDir = path.join(os.tmpdir(), `thonnas-lib-installer-${Date.now()}`);
    extractedPath = path.join(tempDir, 'extracted', 'sdk-thonnas-1.0.0');
    await fs.ensureDir(extractedPath);
    await fs.writeJson(path.join(tempDir, 'thonnas-package.json'), {
      name: '@thonnas/test-project',
      version: '1.0.0',
      dependencies: {},
      thonnas: { package_type: 'project' },
    });
    await fs.writeFile(path.join(extractedPath, 'README.md'), '# SDK\n');
    await fs.writeJson(path.join(extractedPath, 'thonnas-package.json'), {
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      thonnas: {
        package_type: 'lib',
        key: 'sdk-thonnas',
        lib_type: 'sdk',
      },
    });
  });

  afterEach(async () => {
    await fs.remove(tempDir);
  });

  function loadedPackage(overrides: Partial<LoadedPackage> = {}): LoadedPackage {
    return {
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      metadata: {
        name: '@thonnas/sdk-thonnas',
        version: '1.0.0',
        dist: { tarball: '' },
      },
      manifest: {
        version: '1.0',
        package: '@thonnas/sdk-thonnas',
        package_version: '1.0.0',
        patches: [],
      },
      extractedPath,
      thonnasPackage: {
        name: '@thonnas/sdk-thonnas',
        version: '1.0.0',
        thonnas: {
          package_type: 'lib',
          key: 'sdk-thonnas',
          lib_type: 'sdk',
        },
      },
      ...overrides,
    };
  }

  it('installs libs under .thonnas/libs/{key} and updates root dependencies', async () => {
    const result = await installLoadedLib(loadedPackage(), {
      projectRoot: tempDir,
      updateRootDependency: true,
    });

    expect(result.key).toBe('sdk-thonnas');
    expect(result.path).toBe(path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas'));
    await expect(fs.pathExists(path.join(result.path, 'README.md'))).resolves.toBe(true);

    const rootPackage = await fs.readJson(path.join(tempDir, 'thonnas-package.json'));
    expect(rootPackage.dependencies).toEqual({
      '@thonnas/sdk-thonnas': '^1.0.0',
    });

    const gitignore = await fs.readFile(path.join(tempDir, '.gitignore'), 'utf-8');
    expect(gitignore).toContain('.thonnas/libs/');
    expect(gitignore).toContain('.thonnas/cache/');
    expect(gitignore).toContain('.thonnas/tmp/');
  });

  it('preserves existing .gitignore content and adds missing operational paths', async () => {
    const gitignorePath = path.join(tempDir, '.gitignore');
    await fs.writeFile(gitignorePath, 'node_modules/\n.env\n\n# Thonnas CLI\n.thonnas/libs/\n');

    await ensureLibsGitignored(tempDir);

    const gitignore = await fs.readFile(gitignorePath, 'utf-8');
    expect(gitignore).toContain('node_modules/');
    expect(gitignore).toContain('.env');
    expect(gitignore).toContain('.thonnas/libs/');
    expect(gitignore).toContain('.thonnas/cache/');
    expect(gitignore).toContain('.thonnas/tmp/');
  });

  it('does not duplicate .thonnas/tmp on repeated gitignore updates', async () => {
    const gitignorePath = path.join(tempDir, '.gitignore');

    await ensureLibsGitignored(tempDir);
    await ensureLibsGitignored(tempDir);

    const gitignore = await fs.readFile(gitignorePath, 'utf-8');
    expect(gitignore.match(/\.thonnas\/tmp\//g)).toHaveLength(1);
  });

  it('rejects non-lib packages', async () => {
    await expect(
      installLoadedLib(
        loadedPackage({
          thonnasPackage: {
            name: '@thonnas/api-nest',
            version: '1.0.0',
            thonnas: { package_type: 'component', key: 'api-nest' },
          },
        }),
        { projectRoot: tempDir },
      ),
    ).rejects.toThrow(/not a Thonnas lib/);
  });

  it('skips copy when the lib key is recorded as dest-linked', async () => {
    await fs.ensureDir(path.join(tempDir, '.thonnas'));
    await fs.writeJson(path.join(tempDir, '.thonnas', 'lib-dev-links.json'), {
      schema_version: '1.0',
      lib_dev_links: {
        'sdk-thonnas': {
          source: '/source',
          worktree_path: '.thonnas/worktrees/sdk-thonnas',
          branch: 'worktrees/sdk',
          package_root: '.',
          linked_path: '.thonnas/libs/sdk-thonnas',
        },
      },
    });

    const result = await installLoadedLib(loadedPackage(), { projectRoot: tempDir });
    expect(result.skipped).toBe(true);
    expect(result.skipReason).toBe('dest-linked');
    expect(await fs.pathExists(path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas', 'README.md'))).toBe(false);
  });

  it('derives a filesystem-safe key and rejects invalid keys', () => {
    expect(
      getLibInstallKey({
        name: '@thonnas/sdk-thonnas',
        version: '1.0.0',
        thonnas: { package_type: 'lib' },
      } as any),
    ).toBe('sdk-thonnas');
    expect(() =>
      getLibInstallKey({
        name: '@thonnas/bad',
        version: '1.0.0',
        thonnas: { package_type: 'lib', key: '../escape' },
      } as any),
    ).toThrow(/filesystem-safe/);
    expect(() =>
      getLibInstallKey({
        name: '@thonnas/bad',
        version: '1.0.0',
        thonnas: { package_type: 'lib', key: 'not safe!' },
      } as any),
    ).toThrow(/letters, numbers/);
  });

  it('creates the root dependencies object when it is missing or invalid', async () => {
    await fs.writeJson(path.join(tempDir, 'thonnas-package.json'), {
      name: '@thonnas/test-project',
      version: '1.0.0',
      dependencies: [],
    });
    await updateRootLibDependency(tempDir, '@thonnas/sdk-thonnas', '2.0.0');
    const pkg = await fs.readJson(path.join(tempDir, 'thonnas-package.json'));
    expect(pkg.dependencies).toEqual({ '@thonnas/sdk-thonnas': '^2.0.0' });
  });

  it('fails updateRootLibDependency when the project manifest is missing', async () => {
    await fs.remove(path.join(tempDir, 'thonnas-package.json'));
    await expect(updateRootLibDependency(tempDir, '@thonnas/sdk-thonnas', '1.0.0')).rejects.toThrow(
      /thonnas init/,
    );
  });

  // @intent Cover sibling lib copies, mixed-graph skips, and replace-dest-link overwrite
  it('installs sibling lib deps and skips non-lib / out-of-scope names', async () => {
    const libRoot = path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas');
    await fs.ensureDir(libRoot);
    const helperExtracted = path.join(tempDir, 'extracted', 'lib-helper');
    await fs.ensureDir(helperExtracted);
    await fs.writeFile(path.join(helperExtracted, 'index.js'), 'module.exports = 1;\n');
    await fs.ensureDir(path.join(helperExtracted, '.git'));
    await fs.writeFile(path.join(helperExtracted, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    await fs.ensureDir(path.join(helperExtracted, 'node_modules', 'left-over'));
    await fs.writeJson(path.join(helperExtracted, 'thonnas-package.json'), {
      name: '@thonnas/lib-helper',
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: 'lib-helper' },
    });

    const installed = await installLibDependencies(
      {
        ...loadedPackage(),
        thonnasPackage: {
          name: '@thonnas/sdk-thonnas',
          version: '1.0.0',
          dependencies: {
            '@thonnas/lib-helper': '^1.0.0',
            '@thonnas/api-nest': '^1.0.0',
            lodash: '^4.0.0',
          },
          thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
        },
      },
      {
        libRoot,
        resolveDep: async (name: string) => {
          if (name === '@thonnas/lib-helper') {
            return {
              name,
              version: '1.0.0',
              extractedPath: helperExtracted,
            } as LoadedPackage;
          }
          return {
            name,
            version: '1.0.0',
            extractedPath: path.join(tempDir, 'extracted', 'api-nest'),
            thonnasPackage: {
              name,
              version: '1.0.0',
              thonnas: { package_type: 'component', key: 'api-nest' },
            },
          } as LoadedPackage;
        },
      },
    );

    expect(installed).toEqual([
      expect.objectContaining({ name: '@thonnas/lib-helper', key: 'lib-helper' }),
    ]);
    const dest = path.join(tempDir, '.thonnas', 'libs', 'lib-helper');
    expect(await fs.pathExists(path.join(dest, 'index.js'))).toBe(true);
    expect(await fs.pathExists(path.join(dest, '.git'))).toBe(false);
    expect(await fs.pathExists(path.join(dest, 'node_modules'))).toBe(false);
  });

  it('reads a sibling lib manifest from disk when thonnasPackage is omitted', async () => {
    const libRoot = path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas');
    const helperExtracted = path.join(tempDir, 'extracted', 'disk-helper');
    await fs.ensureDir(helperExtracted);
    await fs.writeJson(path.join(helperExtracted, 'thonnas-package.json'), {
      name: '@thonnas/disk-helper',
      version: '3.0.0',
      thonnas: { package_type: 'lib', key: 'disk-helper' },
    });
    const installed = await installLibDependencies(
      {
        ...loadedPackage(),
        thonnasPackage: {
          name: '@thonnas/sdk-thonnas',
          version: '1.0.0',
          dependencies: { '@thonnas/disk-helper': '^3.0.0' },
          thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
        },
      },
      {
        libRoot,
        resolveDep: async () =>
          ({
            name: '@thonnas/disk-helper',
            version: '3.0.0',
            extractedPath: helperExtracted,
          }) as LoadedPackage,
      },
    );
    expect(installed[0].key).toBe('disk-helper');
  });

  it('throws when a sibling lib is missing thonnas-package.json', async () => {
    const libRoot = path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas');
    const emptyExtracted = path.join(tempDir, 'extracted', 'empty');
    await fs.ensureDir(emptyExtracted);
    await expect(
      installLibDependencies(
        {
          ...loadedPackage(),
          thonnasPackage: {
            name: '@thonnas/sdk-thonnas',
            version: '1.0.0',
            dependencies: { '@thonnas/missing-manifest': '^1.0.0' },
            thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
          },
        },
        {
          libRoot,
          resolveDep: async () =>
            ({
              name: '@thonnas/missing-manifest',
              version: '1.0.0',
              extractedPath: emptyExtracted,
            }) as LoadedPackage,
        },
      ),
    ).rejects.toThrow(/missing thonnas-package.json/);
  });

  it('replaces a recorded dest-link when replaceDevLink is set', async () => {
    const dest = path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas');
    await fs.ensureDir(dest);
    await fs.writeFile(path.join(dest, 'old.txt'), 'old');
    await fs.writeJson(path.join(tempDir, '.thonnas', 'lib-dev-links.json'), {
      schema_version: '1.0',
      lib_dev_links: {
        'sdk-thonnas': {
          source: '/source',
          worktree_path: '.thonnas/worktrees/sdk-thonnas',
          branch: 'worktrees/sdk',
          package_root: '.',
          linked_path: '.thonnas/libs/sdk-thonnas',
        },
      },
    });

    const symlink = await import('../dev-link-symlink');
    jest.spyOn(symlink, 'isSymlink').mockResolvedValue(true);
    jest.spyOn(symlink, 'removeDevLink').mockResolvedValue(undefined);

    const result = await installLoadedLib(loadedPackage(), {
      projectRoot: tempDir,
      replaceDevLink: true,
      updateRootDependency: true,
    });
    expect(result.skipped).toBeUndefined();
    expect(await fs.pathExists(path.join(dest, 'README.md'))).toBe(true);
    expect(await fs.pathExists(path.join(dest, 'old.txt'))).toBe(false);
    const links = await fs.readJson(path.join(tempDir, '.thonnas', 'lib-dev-links.json'));
    expect(links.lib_dev_links['sdk-thonnas']).toBeUndefined();
  });

  it('treats a missing dependencies map as empty', async () => {
    const libRoot = path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas');
    const resolveDep = jest.fn();
    const installed = await installLibDependencies(
      {
        ...loadedPackage(),
        thonnasPackage: {
          name: '@thonnas/sdk-thonnas',
          version: '1.0.0',
          thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
        },
      },
      { libRoot, resolveDep },
    );
    expect(installed).toEqual([]);
    expect(resolveDep).not.toHaveBeenCalled();
  });

  it('global install writes only under .thonnas/libs and never .gitignore or thonnas-package.json', async () => {
    const globalRoot = path.join(tempDir, 'global-home');
    await fs.ensureDir(globalRoot);

    const result = await installLoadedLib(loadedPackage(), {
      projectRoot: globalRoot,
      updateRootDependency: true,
      global: true,
    });

    expect(result.path).toBe(path.join(globalRoot, '.thonnas', 'libs', 'sdk-thonnas'));
    expect(await fs.pathExists(path.join(result.path, 'README.md'))).toBe(true);
    expect(await fs.pathExists(path.join(globalRoot, '.gitignore'))).toBe(false);
    expect(await fs.pathExists(path.join(globalRoot, 'thonnas-package.json'))).toBe(false);
    expect((await fs.readdir(globalRoot)).sort()).toEqual(['.thonnas']);
  });

  it('is a clean replace: installing the same lib twice, or over any older version, ignores thonnas-update.json (diamond lib graph)', async () => {
    const globalRoot = path.join(tempDir, 'global-home-diamond');
    await fs.ensureDir(globalRoot);
    await installLoadedLib(loadedPackage(), { projectRoot: globalRoot, global: true });

    const v3Path = path.join(tempDir, 'extracted', 'sdk-thonnas-3.0.0');
    await fs.ensureDir(v3Path);
    await fs.writeFile(path.join(v3Path, 'NEW.md'), '# v3');
    await fs.writeJson(path.join(v3Path, 'thonnas-package.json'), {
      name: '@thonnas/sdk-thonnas',
      version: '3.0.0',
      thonnas: { package_type: 'lib', key: 'sdk-thonnas', lib_type: 'sdk' },
    });
    // an older packer's increment inventory, built from a version that is not the installed one
    await fs.writeJson(path.join(v3Path, 'thonnas-update.json'), { from_version: '2.0.0', to_version: '3.0.0', added: [], modified: [], deleted: [] });
    const v3 = loadedPackage({ version: '3.0.0', extractedPath: v3Path });

    await installLoadedLib(v3, { projectRoot: globalRoot, global: true });
    await expect(installLoadedLib(v3, { projectRoot: globalRoot, global: true })).resolves.toBeDefined();

    const dest = path.join(globalRoot, '.thonnas', 'libs', 'sdk-thonnas');
    expect((await fs.readJson(path.join(dest, 'thonnas-package.json'))).version).toBe('3.0.0');
    expect(await fs.pathExists(path.join(dest, 'NEW.md'))).toBe(true);
    expect(await fs.pathExists(path.join(dest, 'README.md'))).toBe(false);
    expect(await fs.pathExists(path.join(dest, 'thonnas-update.json'))).toBe(false);
  });

  it('re-installing a newer version replaces the lib files (AC-2.2)', async () => {
    const globalRoot = path.join(tempDir, 'global-home');
    await fs.ensureDir(globalRoot);
    await installLoadedLib(loadedPackage(), { projectRoot: globalRoot, global: true });

    const v2Path = path.join(tempDir, 'extracted', 'sdk-thonnas-2.0.0');
    await fs.ensureDir(v2Path);
    await fs.writeFile(path.join(v2Path, 'NEW.md'), '# v2');
    await fs.writeJson(path.join(v2Path, 'thonnas-package.json'), {
      name: '@thonnas/sdk-thonnas',
      version: '2.0.0',
      thonnas: { package_type: 'lib', key: 'sdk-thonnas', lib_type: 'sdk' },
    });
    await installLoadedLib(loadedPackage({ version: '2.0.0', extractedPath: v2Path }), {
      projectRoot: globalRoot,
      global: true,
    });

    const dest = path.join(globalRoot, '.thonnas', 'libs', 'sdk-thonnas');
    expect(await fs.pathExists(path.join(dest, 'NEW.md'))).toBe(true);
    expect(await fs.pathExists(path.join(dest, 'README.md'))).toBe(false);
    expect((await fs.readJson(path.join(dest, 'thonnas-package.json'))).version).toBe('2.0.0');
  });
});

