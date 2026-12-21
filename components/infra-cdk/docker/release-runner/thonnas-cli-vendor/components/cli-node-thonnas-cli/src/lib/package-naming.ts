import { ThonnasPackage } from './types';

export interface ScopedPackageName {
  scope: string;
  bareName: string;
  fullName: string;
}

export interface PackageDistParts extends ScopedPackageName {
  scopeDir: string;
  packageDirName: string;
}

export function parseScopedPackageName(packageName: string): ScopedPackageName {
  const scopedMatch = packageName.match(/^@([^/]+)\/(.+)$/);
  if (!scopedMatch || !scopedMatch[1] || !scopedMatch[2]) {
    throw new Error(`Invalid package name "${packageName}". Expected @scope/name.`);
  }
  const bareName = scopedMatch[2];
  if (bareName.includes('/') || bareName === '.' || bareName === '..') {
    throw new Error(`Invalid package name "${packageName}". Expected @scope/name.`);
  }
  return {
    scope: scopedMatch[1],
    bareName,
    fullName: packageName,
  };
}

// @intent Derive dist folder names from package metadata so package scope is not hardcoded.
export function getPackageDistParts(pkg: Pick<ThonnasPackage, 'name' | 'version'>): PackageDistParts {
  const parsed = parseScopedPackageName(pkg.name);
  return {
    ...parsed,
    scopeDir: `@${parsed.scope}`,
    packageDirName: `${parsed.bareName}-${pkg.version}`,
  };
}

/** @intent No default scope (AC-4.6): a generator that is not given a scoped name stops instead of inventing @thonnas/<name>. */
export function requireScopedPackageName(name: string | undefined, what: string): string {
  if (typeof name !== 'string' || !/^@[^/]+\/[^/]+$/.test(name)) {
    throw new Error(`The ${what} has no scoped package name (@scope/name) in its thonnas-package.json. Add one that uses a namespace you own.`);
  }
  return name;
}

export function defaultScopedPackageName(scope: string, bareName: string): string {
  return `@${scope}/${bareName}`;
}

