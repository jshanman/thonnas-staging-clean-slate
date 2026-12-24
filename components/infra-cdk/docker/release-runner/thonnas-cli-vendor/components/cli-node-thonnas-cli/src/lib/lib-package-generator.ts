/**
 * Helpers for building and packing Thonnas lib packages.
 */
import * as crypto from 'crypto';
import * as fs from 'fs-extra';
import * as path from 'path';
import { execSync } from 'child_process';
import { PackageParser } from './package-parser';
import { ThonnasPackage } from './types';
import { getPackageDistParts } from './package-naming';
import { readThonnasPackageVersion } from './patch-diff';
import { checkPackageDocs, formatPackageDocsError } from './package-docs-validator';
import { readPackageMonetization } from './package-monetization-source';

export const LIB_UPDATE_MANIFEST = 'thonnas-update.json';

export interface LibUpdateManifest {
  from_version?: string;
  to_version: string;
  added: string[];
  modified: string[];
  deleted: string[];
}

export interface LibBuildResult {
  packageDir: string;
  fileCount: number;
  fromVersion?: string;
  update?: {
    added: number;
    modified: number;
    deleted: number;
  };
}

export interface LibPackResult {
  tarballPath: string;
  metaPath: string;
}

const EXCLUDED_DIRS = new Set([
  '.git',
  '.github',
  '.hg',
  '.svn',
  'node_modules',
  '.thonnas',
  '.turbo',
  '.next',
  '.cache',
  'coverage',
]);

const EXCLUDED_FILES = new Set([
  '.DS_Store',
  'Thumbs.db',
  'npm-debug.log',
  'yarn-error.log',
  'pnpm-debug.log',
]);

// @intent Treat only package-root dist/ as pack staging; nested dist/ is package content
function isRootDistPath(parts: string[]): boolean {
  return parts[0] === 'dist';
}

function shouldExclude(src: string, root: string): boolean {
  const rel = path.relative(root, src);
  if (!rel) return false;
  const parts = rel.split(path.sep);
  if (isRootDistPath(parts)) return true;
  if (parts.some((part) => EXCLUDED_DIRS.has(part))) return true;
  const base = path.basename(src);
  if (EXCLUDED_FILES.has(base)) return true;
  if (base.endsWith('.tmp') || base.endsWith('.temp') || base.endsWith('.log')) return true;
  return false;
}

async function countFiles(dir: string): Promise<number> {
  let count = 0;
  const visit = async (current: string): Promise<void> => {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await visit(fullPath);
      } else if (entry.isFile()) {
        count += 1;
      }
    }
  };
  await visit(dir);
  return count;
}

async function directorySize(dir: string): Promise<number> {
  let total = 0;
  const visit = async (current: string): Promise<void> => {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await visit(fullPath);
      } else if (entry.isFile()) {
        total += (await fs.stat(fullPath)).size;
      }
    }
  };
  await visit(dir);
  return total;
}

async function copyCompiledDistArtifacts(libRoot: string, destination: string): Promise<void> {
  const srcDist = path.join(libRoot, 'dist');
  if (!(await fs.pathExists(srcDist))) return;

  const destDist = path.join(destination, 'dist');
  await fs.ensureDir(destDist);

  const entries = await fs.readdir(srcDist, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('@')) continue;
    const src = path.join(srcDist, entry.name);
    const dest = path.join(destDist, entry.name);
    await fs.copy(src, dest, { overwrite: true, errorOnExist: false });
  }
}

async function copyLibContents(root: string, destination: string): Promise<void> {
  const entries = await fs.readdir(root);
  for (const entry of entries) {
    const src = path.join(root, entry);
    if (shouldExclude(src, root)) continue;
    await fs.copy(src, path.join(destination, entry), {
      overwrite: true,
      errorOnExist: false,
      filter: (candidate) => !shouldExclude(candidate, root),
    });
  }
  // @intent Copy tsc output from dist/ without recursive pack-staging under dist/@scope/
  await copyCompiledDistArtifacts(root, destination);
}

// @intent List package-relative files using the same exclusions as lib copy
async function listLibRelativeFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const visit = async (current: string): Promise<void> => {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (shouldExclude(fullPath, root)) continue;
      if (entry.isDirectory()) {
        await visit(fullPath);
      } else if (entry.isFile()) {
        files.push(path.relative(root, fullPath).replace(/\\/g, '/'));
      }
    }
  };
  await visit(root);
  return files.sort();
}

async function fileSha256(filePath: string): Promise<string> {
  const buf = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export class LibPackageGenerator {
  // @intent Validate the lib package and its marketplace docs before any baseline work starts
  async validateBuildInputs(libPath: string): Promise<ThonnasPackage> {
    const root = path.resolve(libPath);
    const pkg = await this.readAndValidateLibPackage(root);
    const packageDocsCheck = await checkPackageDocs(root, pkg.version);
    if (!packageDocsCheck.valid) {
      throw new Error(formatPackageDocsError(packageDocsCheck.missing));
    }
    return pkg;
  }

  // @intent Copy package-ready lib content into dist; with --prev-version also write an increment inventory
  // The previous-version path may be supplied lazily so a caller can create its baseline snapshot only
  // after the package and marketplace docs validated (a validation failure then leaves nothing behind).
  async buildDist(
    libPath: string,
    outputDir?: string,
    prevVersionSource?: string | (() => Promise<string | undefined>),
  ): Promise<LibBuildResult> {
    const root = path.resolve(libPath);
    const pkg = await this.validateBuildInputs(root);

    const { scopeDir, packageDirName } = getPackageDistParts(pkg);
    const distRoot = path.resolve(outputDir ?? path.join(root, 'dist'));
    const packageDir = path.join(distRoot, scopeDir, packageDirName);

    await fs.remove(packageDir);
    await fs.ensureDir(path.dirname(packageDir));
    await fs.ensureDir(packageDir);
    await copyLibContents(root, packageDir);

    const prevVersionPath = typeof prevVersionSource === 'function' ? await prevVersionSource() : prevVersionSource;
    let fromVersion: string | undefined;
    let update: LibBuildResult['update'];
    if (prevVersionPath) {
      const prevRoot = path.resolve(prevVersionPath);
      if (!(await fs.pathExists(prevRoot))) {
        throw new Error(`Previous version path does not exist: ${prevRoot}`);
      }
      fromVersion = await readThonnasPackageVersion(prevRoot);
      const currentFiles = new Set(await listLibRelativeFiles(root));
      const prevFiles = new Set(await listLibRelativeFiles(prevRoot));
      const added: string[] = [];
      const modified: string[] = [];
      const deleted: string[] = [];
      for (const rel of currentFiles) {
        if (rel === LIB_UPDATE_MANIFEST) continue;
        if (!prevFiles.has(rel)) {
          added.push(rel);
          continue;
        }
        const currentHash = await fileSha256(path.join(root, ...rel.split('/')));
        const prevHash = await fileSha256(path.join(prevRoot, ...rel.split('/')));
        if (currentHash !== prevHash) {
          modified.push(rel);
        }
      }
      for (const rel of prevFiles) {
        if (!currentFiles.has(rel) && rel !== LIB_UPDATE_MANIFEST) {
          deleted.push(rel);
        }
      }
      const manifest: LibUpdateManifest = {
        from_version: fromVersion,
        to_version: pkg.version,
        added,
        modified,
        deleted,
      };
      await fs.writeJson(path.join(packageDir, LIB_UPDATE_MANIFEST), manifest, { spaces: 2 });
      update = { added: added.length, modified: modified.length, deleted: deleted.length };
    }

    return {
      packageDir,
      fileCount: await countFiles(packageDir),
      fromVersion,
      update,
    };
  }

  async packDist(packageDir: string, outputDir?: string): Promise<LibPackResult> {
    const resolvedPackageDir = path.resolve(packageDir);
    const pkg = await this.readAndValidateLibPackage(resolvedPackageDir);
    const outDir = path.resolve(outputDir ?? path.dirname(resolvedPackageDir));
    const packageDirName = path.basename(resolvedPackageDir);
    const tarballPath = path.join(outDir, `${packageDirName}.tgz`);

    await fs.ensureDir(outDir);
    execSync(
      `tar -czf "${path.basename(tarballPath)}" "${packageDirName}/"`,
      {
        cwd: path.dirname(resolvedPackageDir),
        stdio: 'pipe',
      }
    );

    // @intent Read from the publisher repo root (one level up from lib/), never from
    // resolvedPackageDir itself -- that's lib/, which is exactly what copyLibContents stages and
    // tars above.
    const monetization = await readPackageMonetization(path.resolve(resolvedPackageDir, '..'));
    const metaPath = await this.createMetadata(pkg, resolvedPackageDir, tarballPath, monetization);
    return { tarballPath, metaPath };
  }

  async readAndValidateLibPackage(packageDir: string): Promise<ThonnasPackage> {
    const pkgPath = path.join(packageDir, 'thonnas-package.json');
    const pkg = await PackageParser.parseThonnasPackage(pkgPath);
    if (pkg.thonnas?.package_type !== 'lib') {
      throw new Error(`Package ${pkg.name}@${pkg.version} is not a lib package (thonnas.package_type must be "lib").`);
    }
    return pkg;
  }

  private async createMetadata(
    pkg: ThonnasPackage,
    packageDir: string,
    tarballPath: string,
    monetization?: Record<string, unknown>
  ): Promise<string> {
    const fileBuffer = await fs.readFile(tarballPath);
    const sha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');
    const sha512 = crypto.createHash('sha512').update(fileBuffer).digest('hex');
    const integrity = `sha512-${Buffer.from(sha512, 'hex').toString('base64')}`;

    const metadata = {
      name: pkg.name,
      version: pkg.version,
      description: `Thonnas ${pkg.name} lib`,
      dist: {
        tarball: path.basename(tarballPath),
        shasum: sha256,
        integrity,
        unpackedSize: await directorySize(packageDir),
        fileCount: await countFiles(packageDir),
        patchCount: 0,
      },
      checksums: {
        sha256,
        sha512,
      },
      published: new Date().toISOString(),
      thonnas: {
        package_type: 'lib',
        lib_type: pkg.thonnas?.lib_type,
        exported_assets: pkg.thonnas?.exported_assets,
      },
      // @intent Optional, unvalidated monetization intent (see package-monetization-source.ts);
      // present only when the publisher repo root's thonnas-package.json declares one. That file
      // lives one level above the lib/ directory packDist() stages and tars, so it never ships.
      ...(monetization !== undefined ? { monetization } : {}),
    };

    const metadataPath = tarballPath.replace(/\.tgz$/, '.meta.json');
    await fs.writeJson(metadataPath, metadata, { spaces: 2 });
    return metadataPath;
  }
}

