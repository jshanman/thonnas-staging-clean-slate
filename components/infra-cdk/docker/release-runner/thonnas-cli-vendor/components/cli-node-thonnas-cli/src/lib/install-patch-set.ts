/**
 * Choose patches/initial vs patches/update at install time from a single published package.
 */
import * as path from 'path';
import { Logger } from './logger';
import type { CopyArtifactManifestEntry } from './package-artifacts';
import type { PatchManifest, PatchManifestEntry } from './package-loader';

export type PatchSetKind = 'initial' | 'update';

export interface SelectedPatchSet {
  kind: PatchSetKind;
  patches: PatchManifestEntry[];
  copyFiles: CopyArtifactManifestEntry[];
  fromVersion?: string;
}

export interface SelectInstallPatchSetArgs {
  packageName: string;
  packageVersion: string;
  manifest: PatchManifest;
  /** Installed version of this package name, or null when it is not present. */
  installedVersion: string | null;
}

// @intent Resolve a manifest patch file under patches/initial or patches/update
export function resolvePatchFilePath(extractedPath: string, patchFile: string): string {
  const normalized = patchFile.replace(/\\/g, '/');
  if (normalized.startsWith('initial/') || normalized.startsWith('update/')) {
    return path.join(extractedPath, 'patches', ...normalized.split('/'));
  }
  if (normalized.startsWith('patches/')) {
    return path.join(extractedPath, ...normalized.split('/'));
  }
  return path.join(extractedPath, 'patches', 'initial', ...normalized.split('/'));
}

// @intent Pick create-all patches for a fresh host and diffs when the package is already present
export function selectInstallPatchSet(args: SelectInstallPatchSetArgs): SelectedPatchSet {
  const { packageName, packageVersion, manifest, installedVersion } = args;

  if (!installedVersion) {
    return {
      kind: 'initial',
      patches: manifest.patches ?? [],
      copyFiles: manifest.copy_files ?? [],
    };
  }

  if (installedVersion === packageVersion) {
    return {
      kind: 'update',
      patches: [],
      copyFiles: [],
      fromVersion: manifest.from_version,
    };
  }

  if (manifest.update_patches === undefined) {
    throw new Error(
      `Cannot update ${packageName} from ${installedVersion} to ${packageVersion}: ` +
        'this package was built without a patches/update set (for example with --no-update-set, or by an older CLI). ' +
        'Rebuild it with `thonnas module|component|lib build`, which builds the update set against the previous ' +
        'release tag by default (use --prev-ref <version|ref> or --prev-version <path> to choose another baseline), ' +
        'or uninstall and install this version fresh.',
    );
  }

  if (manifest.from_version && manifest.from_version !== installedVersion) {
    throw new Error(
      `Installed ${packageName}@${installedVersion} does not match this package's previous version ` +
        `${manifest.from_version}. Install ${manifest.from_version} first, or uninstall and install ` +
        `${packageVersion} as a fresh install (patches/initial).`,
    );
  }

  Logger.info(
    `  Applying update patch set (${installedVersion} → ${packageVersion}` +
      (manifest.from_version ? `, built from ${manifest.from_version}` : '') +
      ')',
  );

  return {
    kind: 'update',
    patches: manifest.update_patches,
    copyFiles: manifest.update_copy_files ?? [],
    fromVersion: manifest.from_version,
  };
}

