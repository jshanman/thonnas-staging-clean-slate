/**
 * Package dependency policy helpers.
 */
import type { LoadedPackage, PackageLoader } from './package-loader';
import type { VersionResolver } from './version-resolver';

export function getLoadedPackageType(loaded: LoadedPackage): string {
  const thonnasSection = loaded.thonnasPackage.thonnas || loaded.thonnasPackage || {};
  return thonnasSection.package_type || thonnasSection.type || 'component';
}

// @intent Keep lib→component/module (and one-of) edges so authoring can install a lib's full graph
export async function filterDependenciesForPackageType(
  _loaded: LoadedPackage,
  dependencies: Record<string, string>,
  _packageLoader: PackageLoader,
  _versionResolver: VersionResolver,
): Promise<Record<string, string>> {
  return dependencies;
}

// @intent Keep one-of groups on libs so mixed lib graphs can resolve component/module choices
export function filterOneOfDependenciesForPackageType(
  _loaded: LoadedPackage,
  oneOfDependencies: Record<string, string[]>,
): Record<string, string[]> {
  return oneOfDependencies;
}

