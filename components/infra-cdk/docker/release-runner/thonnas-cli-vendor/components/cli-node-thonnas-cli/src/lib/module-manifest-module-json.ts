import * as fs from 'fs-extra';
import * as path from 'path';

/**
 * @intent Module repo root manifest for universal (host-agnostic) module dependencies.
 * Per-host dependencies belong in each target's own nested thonnas-package.json instead —
 * see module-package-generator.ts's writeComponentManifestsIndex.
 */
export interface RootModuleManifest {
  requires_strategies?: unknown;
  dependencies?: Record<string, string>;
}

const ROOT_MODULE_MANIFEST_FILENAME = 'thonnas-package.module.json';

export function rootModuleManifestPath(projectRoot: string): string {
  return path.join(projectRoot, ROOT_MODULE_MANIFEST_FILENAME);
}

export async function readRootModuleManifest(projectRoot: string): Promise<RootModuleManifest | undefined> {
  const manifestPath = rootModuleManifestPath(projectRoot);
  try {
    const raw = await fs.readJson(manifestPath);
    return {
      requires_strategies: raw?.requires_strategies,
      dependencies: raw?.dependencies && typeof raw.dependencies === 'object' ? raw.dependencies : undefined,
    };
  } catch (error: any) {
    if (error?.code === 'ENOENT') {
      return undefined;
    }
    throw new Error(`Failed to read ${ROOT_MODULE_MANIFEST_FILENAME} at ${manifestPath}: ${error.message}`);
  }
}

