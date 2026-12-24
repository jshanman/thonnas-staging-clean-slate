import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from './logger';
import { LoadedPackage } from './package-loader';
import { CopyArtifactManifestEntry } from './package-artifacts';
import { parseScopedPackageName } from './package-naming';
import { InstallDependencyNode } from './install-dependency-graph';

/**
 * @intent Shared "which host component keys are available for this install run" definition --
 * disk-scanned components already in the project, unioned with any component packages already
 * planned in this same run. Originally lived only in commands/install.ts; module-level dependency
 * gating (module/install.ts) needs the identical definition so patch filtering and nested-manifest
 * dependency resolution never disagree about which hosts are "available."
 */
export async function resolveInstallPlanComponentKeys(
  allNodes: InstallDependencyNode[],
  projectRoot: string,
): Promise<Set<string>> {
  const componentKeys = new Set<string>();
  const componentsDir = path.join(projectRoot, 'components');

  if (await fs.pathExists(componentsDir)) {
    try {
      const entries = await fs.readdir(componentsDir, { withFileTypes: true });
      if (Array.isArray(entries)) {
        for (const entry of entries) {
          if (entry.isDirectory?.()) {
            componentKeys.add(entry.name);
          }
        }
      }
    } catch (error: any) {
      Logger.debug(`Skipping installed component discovery: ${error.message}`);
    }
  }

  for (const node of allNodes) {
    if (node.packageType !== 'component') {
      continue;
    }
    componentKeys.add(parseScopedPackageName(node.name).bareName);
  }

  return componentKeys;
}

export function isModulePackage(loaded: LoadedPackage): boolean {
  return loaded.thonnasPackage.thonnas?.package_type === 'module'
    || loaded.thonnasPackage.package_type === 'module';
}

// @intent Resolve component metadata for legacy component-relative module manifests.
export function resolveModulePatchComponentKey(loaded: LoadedPackage, patch: any): string | undefined {
  if (!isModulePackage(loaded)) {
    return undefined;
  }
  if (typeof patch.component === 'string' && patch.component.trim()) {
    return patch.component.trim();
  }
  const normalizedTargetPath = String(patch.target_path ?? '').replace(/\\/g, '/');
  if (normalizedTargetPath.startsWith('components/')) {
    return normalizedTargetPath.split('/')[1];
  }
  return undefined;
}

// @intent Apply module patches only for installed or planned components.
export function filterModuleArtifactsForAvailableComponents(
  loaded: LoadedPackage,
  sourcePatches: LoadedPackage['manifest']['patches'],
  sourceCopyFiles: CopyArtifactManifestEntry[],
  installPlanComponentKeys: Set<string>,
): {
  patches: any[];
  copyFiles: CopyArtifactManifestEntry[];
} {
  const patches = sourcePatches.filter((patch) => {
    const componentKey = resolveModulePatchComponentKey(loaded, patch);
    if (!componentKey) {
      return true;
    }
    return installPlanComponentKeys.has(componentKey);
  });

  const copyFiles = sourceCopyFiles.filter((copyFile) => {
    if (typeof copyFile.component === 'string' && copyFile.component.trim()) {
      return installPlanComponentKeys.has(copyFile.component.trim());
    }
    const normalizedTargetPath = String(copyFile.target_path ?? '').replace(/\\/g, '/');
    if (!normalizedTargetPath.startsWith('components/')) {
      return true;
    }
    const componentKey = normalizedTargetPath.split('/')[1];
    return componentKey ? installPlanComponentKeys.has(componentKey) : false;
  });

  const skippedPatchCount = sourcePatches.length - patches.length;
  const skippedCopyCount = sourceCopyFiles.length - copyFiles.length;
  if (skippedPatchCount > 0 || skippedCopyCount > 0) {
    Logger.verbose(
      `Skipping ${skippedPatchCount} module patch(es) and ${skippedCopyCount} copy artifact(s) ` +
        `for components not in this project: ${[...installPlanComponentKeys].sort().join(', ') || '(none)'}`,
    );
  }

  return { patches, copyFiles };
}

