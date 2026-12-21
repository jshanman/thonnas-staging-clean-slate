/**
 * removeInstalledLib: project and global scope, orphan pruning, dependents, dry-run (FEAT-017 Phase 1)
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import {
  LibHasDependentsError,
  LibNotInstalledError,
  removeInstalledLib,
  removeRootLibDependency,
} from '../lib-installer';
import { InstallationTracker } from '../installation-tracker';

async function writeLib(
  root: string,
  key: string,
  dependencies: Record<string, string> = {},
): Promise<void> {
  const dir = path.join(root, '.thonnas', 'libs', key);
  await fs.ensureDir(dir);
  await fs.writeJson(path.join(dir, 'thonnas-package.json'), {
    name: `@thonnas/${key}`,
    version: '1.0.0',
    dependencies,
    thonnas: { package_type: 'lib', key, lib_type: 'sdk' },
  });
}

async function track(root: string, key: string, extra: Record<string, unknown> = {}): Promise<void> {
  await new InstallationTracker(root).recordInstallation({
    name: `@thonnas/${key}`,
    version: '1.0.0',
    installedAt: new Date().toISOString(),
    ...extra,
  } as never);
}

describe('removeInstalledLib', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-remover-'));
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  describe('global scope', () => {
    it('removes the lib dir and tracker entry', async () => {
      await writeLib(root, 'sdk');
      await track(root, 'sdk');

      const result = await removeInstalledLib('sdk', { root, global: true });

      expect(result.removed.map((e) => e.key)).toEqual(['sdk']);
      expect(await fs.pathExists(path.join(root, '.thonnas', 'libs', 'sdk'))).toBe(false);
      expect(await new InstallationTracker(root).getInstalled('@thonnas/sdk')).toBeNull();
    });

    it('prunes an orphaned dependency that was not requested directly', async () => {
      await writeLib(root, 'sdk', { '@thonnas/dep': '^1.0.0' });
      await writeLib(root, 'dep');
      await track(root, 'sdk', { direct: true });
      await track(root, 'dep', { direct: false });

      const result = await removeInstalledLib('sdk', { root, global: true });

      expect(result.removed.map((e) => e.key).sort()).toEqual(['dep', 'sdk']);
      expect(await fs.pathExists(path.join(root, '.thonnas', 'libs', 'dep'))).toBe(false);
    });

    it('keeps a dependency shared with another remaining lib', async () => {
      await writeLib(root, 'a', { '@thonnas/shared': '^1.0.0' });
      await writeLib(root, 'b', { '@thonnas/shared': '^1.0.0' });
      await writeLib(root, 'shared');
      await track(root, 'a', { direct: true });
      await track(root, 'b', { direct: true });
      await track(root, 'shared', { direct: false });

      const result = await removeInstalledLib('a', { root, global: true });

      expect(result.removed.map((e) => e.key)).toEqual(['a']);
      expect(result.kept.map((e) => e.key)).toEqual(['shared']);
      expect(await fs.pathExists(path.join(root, '.thonnas', 'libs', 'shared'))).toBe(true);
    });

    it('keeps a dependency that was also requested directly', async () => {
      await writeLib(root, 'sdk', { '@thonnas/dep': '^1.0.0' });
      await writeLib(root, 'dep');
      await track(root, 'sdk', { direct: true });
      await track(root, 'dep', { direct: true });

      const result = await removeInstalledLib('sdk', { root, global: true });

      expect(result.removed.map((e) => e.key)).toEqual(['sdk']);
    });

    it('prunes a chain of orphans to a fixed point', async () => {
      await writeLib(root, 'a', { '@thonnas/b': '^1.0.0' });
      await writeLib(root, 'b', { '@thonnas/c': '^1.0.0' });
      await writeLib(root, 'c');
      await track(root, 'a', { direct: true });
      await track(root, 'b', { direct: false });
      await track(root, 'c', { direct: false });

      const result = await removeInstalledLib('a', { root, global: true });

      expect(result.removed.map((e) => e.key).sort()).toEqual(['a', 'b', 'c']);
    });

    it('keeps a dependency that an installed component depends on', async () => {
      await writeLib(root, 'sdk', { '@thonnas/dep': '^1.0.0' });
      await writeLib(root, 'dep');
      await track(root, 'sdk', { direct: true });
      await track(root, 'dep', { direct: false });
      await new InstallationTracker(root).recordInstallation({
        name: '@thonnas/some-component',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
        dependencies: { '@thonnas/dep': '^1.0.0' },
      });

      const result = await removeInstalledLib('sdk', { root, global: true });

      expect(result.removed.map((e) => e.key)).toEqual(['sdk']);
    });

    it('fails naming dependents when another lib depends on the lib, unless forced', async () => {
      await writeLib(root, 'base');
      await writeLib(root, 'top', { '@thonnas/base': '^1.0.0' });
      await track(root, 'base');
      await track(root, 'top');

      await expect(removeInstalledLib('base', { root, global: true })).rejects.toThrow(LibHasDependentsError);
      await expect(removeInstalledLib('base', { root, global: true })).rejects.toThrow(/@thonnas\/top/);

      const forced = await removeInstalledLib('base', { root, global: true, force: true });
      expect(forced.removed.map((e) => e.key)).toEqual(['base']);
    });

    it('errors naming the key and searched path when the lib is not installed', async () => {
      await expect(removeInstalledLib('ghost', { root, global: true })).rejects.toThrow(LibNotInstalledError);
      await expect(removeInstalledLib('ghost', { root, global: true })).rejects.toThrow(
        new RegExp(`ghost.*globally.*${path.join(root, '.thonnas', 'libs').replace(/\\/g, '\\\\')}`),
      );
    });

    it('dry-run changes nothing', async () => {
      await writeLib(root, 'sdk');
      await track(root, 'sdk');

      const result = await removeInstalledLib('sdk', { root, global: true, dryRun: true });

      expect(result.dryRun).toBe(true);
      expect(result.removed.map((e) => e.key)).toEqual(['sdk']);
      expect(await fs.pathExists(path.join(root, '.thonnas', 'libs', 'sdk'))).toBe(true);
      expect(await new InstallationTracker(root).getInstalled('@thonnas/sdk')).not.toBeNull();
    });

    it('does not write a project thonnas-package.json or lock into the root', async () => {
      await writeLib(root, 'sdk');
      await track(root, 'sdk');
      await removeInstalledLib('sdk', { root, global: true });
      expect(await fs.pathExists(path.join(root, 'thonnas-package.json'))).toBe(false);
      expect(await fs.pathExists(path.join(root, 'thonnas-package-lock.json'))).toBe(false);
    });
  });

  describe('project scope', () => {
    it('updates root thonnas-package.json and the lock', async () => {
      await writeLib(root, 'sdk');
      await track(root, 'sdk');
      await fs.writeJson(path.join(root, 'thonnas-package.json'), {
        name: 'proj',
        version: '1.0.0',
        dependencies: { '@thonnas/sdk': '^1.0.0', '@thonnas/other': '^1.0.0' },
      });
      await fs.writeJson(path.join(root, 'thonnas-package-lock.json'), {
        lockfileVersion: 1,
        name: 'proj',
        version: '1.0.0',
        packages: {
          '@thonnas/sdk': { version: '1.0.0', package_type: 'lib', key: 'sdk', direct: true },
          '@thonnas/other': { version: '1.0.0', package_type: 'lib', key: 'other', direct: true },
        },
      });

      await removeInstalledLib('sdk', { root });

      const pkg = await fs.readJson(path.join(root, 'thonnas-package.json'));
      expect(pkg.dependencies).toEqual({ '@thonnas/other': '^1.0.0' });
      const lock = await fs.readJson(path.join(root, 'thonnas-package-lock.json'));
      expect(Object.keys(lock.packages)).toEqual(['@thonnas/other']);
    });

    it('keeps a dependency that is a root dependency of the project', async () => {
      await writeLib(root, 'sdk', { '@thonnas/dep': '^1.0.0' });
      await writeLib(root, 'dep');
      await fs.writeJson(path.join(root, 'thonnas-package.json'), {
        name: 'proj',
        version: '1.0.0',
        dependencies: { '@thonnas/sdk': '^1.0.0', '@thonnas/dep': '^1.0.0' },
      });

      const result = await removeInstalledLib('sdk', { root });

      expect(result.removed.map((e) => e.key)).toEqual(['sdk']);
    });

    it('removeRootLibDependency is a no-op without a manifest', async () => {
      expect(await removeRootLibDependency(root, '@thonnas/sdk')).toBe(false);
    });

    it.each(['..', '.', '../outside', 'a/b', 'a\\b', ''])('rejects the unsafe key %j without touching the filesystem', async (badKey) => {
      await fs.ensureDir(path.join(root, '.thonnas', 'libs'));
      await fs.writeFile(path.join(root, '.thonnas', 'keep.txt'), 'keep');
      await expect(removeInstalledLib(badKey, { root, global: true })).rejects.toThrow(/Invalid lib key/);
      expect(await fs.pathExists(path.join(root, '.thonnas', 'keep.txt'))).toBe(true);
    });

    it('error message says "in this project"', async () => {
      await expect(removeInstalledLib('ghost', { root })).rejects.toThrow(/in this project/);
    });
  });

  it('unlinks a dev-link symlink without touching its target', async () => {
    const target = path.join(root, 'elsewhere', 'sdk-src');
    await fs.ensureDir(target);
    await fs.writeJson(path.join(target, 'thonnas-package.json'), {
      name: '@thonnas/sdk',
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: 'sdk' },
    });
    await fs.writeFile(path.join(target, 'keep.txt'), 'keep');
    const libsDir = path.join(root, '.thonnas', 'libs');
    await fs.ensureDir(libsDir);
    try {
      await fs.symlink(target, path.join(libsDir, 'sdk'), 'junction');
    } catch {
      return; // symlinks unavailable on this host
    }

    await removeInstalledLib('sdk', { root, global: true });

    expect(await fs.pathExists(path.join(libsDir, 'sdk'))).toBe(false);
    expect(await fs.pathExists(path.join(target, 'keep.txt'))).toBe(true);
  });
});

