import * as fs from 'fs-extra';
import * as path from 'path';
import { LoadedPackage } from './package-loader';

export interface NestedManifestEntry {
  dependencies: Record<string, string>;
}

type ComponentManifestsIndex = Record<string, NestedManifestEntry>;

const COMPONENT_MANIFESTS_FILENAME = 'component-manifests.json';

/**
 * @intent Read a selected host component's nested thonnas-package.json dependencies out of a
 * module package's install-time-only component-manifests.json index (written by
 * ModulePackageGenerator.writeComponentManifestsIndex at build time). Never applied as a patch,
 * never written into a target project -- this is the installer's own lookup, consulted only once
 * a host+modulePath variant is actually selected for installation.
 */
export async function readSelectedHostNestedManifest(
  loaded: LoadedPackage,
  hostComponentKey: string,
): Promise<NestedManifestEntry | undefined> {
  const indexPath = path.join(loaded.extractedPath, COMPONENT_MANIFESTS_FILENAME);
  let index: ComponentManifestsIndex;
  try {
    index = await fs.readJson(indexPath);
  } catch {
    return undefined;
  }
  const entry = index?.[hostComponentKey];
  if (!entry || typeof entry !== 'object') return undefined;
  return { dependencies: entry.dependencies ?? {} };
}

/** @intent Every host component key this module ships a nested manifest entry for. */
export async function listModuleHostComponentKeys(loaded: LoadedPackage): Promise<string[]> {
  const indexPath = path.join(loaded.extractedPath, COMPONENT_MANIFESTS_FILENAME);
  try {
    const index: ComponentManifestsIndex = await fs.readJson(indexPath);
    return Object.keys(index ?? {});
  } catch {
    return [];
  }
}

