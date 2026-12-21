import { selectInstallPatchSet, resolvePatchFilePath } from '../install-patch-set';
import type { PatchManifest } from '../package-loader';

describe('selectInstallPatchSet', () => {
  const initialPatch = {
    file: 'initial/001-index.ts.patch',
    target_path: 'components/api-nest/src/index.ts',
    operation: 'create' as const,
  };
  const updatePatch = {
    file: 'update/001-index.ts.patch',
    target_path: 'components/api-nest/src/index.ts',
    operation: 'modify' as const,
  };
  const manifest: PatchManifest = {
    version: '1.0',
    package: '@thonnas/tm-user',
    package_version: '0.2.0-beta.3',
    from_version: '0.2.0-beta.2',
    patches: [initialPatch],
    update_patches: [updatePatch],
    copy_files: [{ file: 'initial/bin.dat', source_path: 'bin.dat', target_path: 'bin.dat', operation: 'copy', mode: 'overwrite', size: 1, sha256: 'ab', binary: true }],
    update_copy_files: [{ file: 'update/bin.dat', source_path: 'bin.dat', target_path: 'bin.dat', operation: 'copy', mode: 'overwrite', size: 2, sha256: 'cd', binary: true }],
  };

  it('selects initial patches when the package is not present', () => {
    const selected = selectInstallPatchSet({
      packageName: '@thonnas/tm-user',
      packageVersion: '0.2.0-beta.3',
      manifest,
      installedVersion: null,
    });
    expect(selected.kind).toBe('initial');
    expect(selected.patches).toEqual([initialPatch]);
    expect(selected.copyFiles).toEqual(manifest.copy_files);
  });

  it('selects update patches when an older version is present', () => {
    const selected = selectInstallPatchSet({
      packageName: '@thonnas/tm-user',
      packageVersion: '0.2.0-beta.3',
      manifest,
      installedVersion: '0.2.0-beta.2',
    });
    expect(selected.kind).toBe('update');
    expect(selected.patches).toEqual([updatePatch]);
    expect(selected.copyFiles).toEqual(manifest.update_copy_files);
  });

  it('errors when an upgrade tarball has no update set', () => {
    expect(() =>
      selectInstallPatchSet({
        packageName: '@thonnas/tm-user',
        packageVersion: '0.2.0-beta.3',
        manifest: { ...manifest, update_patches: undefined, from_version: undefined },
        installedVersion: '0.2.0-beta.2',
      }),
    ).toThrow(/no patches\/update set/);
  });

  it('errors when installed version does not match from_version', () => {
    expect(() =>
      selectInstallPatchSet({
        packageName: '@thonnas/tm-user',
        packageVersion: '0.2.0-beta.3',
        manifest,
        installedVersion: '0.2.0-beta.1',
      }),
    ).toThrow(/does not match this package's previous version/);
  });
});

describe('resolvePatchFilePath', () => {
  it('resolves initial/ and update/ prefixes under patches/', () => {
    expect(resolvePatchFilePath('/pkg', 'initial/001.patch').replace(/\\/g, '/')).toMatch(
      /\/pkg\/patches\/initial\/001\.patch$/,
    );
    expect(resolvePatchFilePath('/pkg', 'update/001.patch').replace(/\\/g, '/')).toMatch(
      /\/pkg\/patches\/update\/001\.patch$/,
    );
  });

  it('resolves legacy bare filenames under patches/initial/', () => {
    expect(resolvePatchFilePath('/pkg', '001.patch').replace(/\\/g, '/')).toMatch(
      /\/pkg\/patches\/initial\/001\.patch$/,
    );
  });

  it('resolves unprefixed component subdirs under patches/initial/', () => {
    expect(
      resolvePatchFilePath('/pkg', 'api-mock/001-api-mock-wire-health-module.patch').replace(
        /\\/g,
        '/',
      ),
    ).toMatch(/\/pkg\/patches\/initial\/api-mock\/001-api-mock-wire-health-module\.patch$/);
  });
});

