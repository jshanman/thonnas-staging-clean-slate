import * as crypto from 'crypto';
import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from './logger';
import { isProbablyBinaryBuffer, MAX_PATCH_SOURCE_BYTES } from './patch-source-files';
import { assertUnixScriptUsesLf, ensureFileUsesLfIfNeeded, normalizeTextToLf } from './text-eol';

export interface PackageFileRules {
  lockFiles: Set<string>;
  sizeLimitExemptFiles: Set<string>;
  copyFiles: Set<string>;
}

export interface SkippedPackageFile {
  path: string;
  size: number;
  limit?: number;
  package_root: string;
  reason: string;
}

export interface CopyArtifactManifestEntry {
  file: string;
  source_path: string;
  target_path: string;
  operation: 'copy';
  mode: 'overwrite';
  size: number;
  sha256: string;
  binary: boolean;
  auto_detected_binary?: boolean;
  component?: string;
  description?: string;
}

export interface CopyArtifactApplyResult {
  success: boolean;
  file_path: string;
  artifact_file: string;
  operation: 'copy';
  applied: boolean;
  status: 'success' | 'failed';
  method: 'raw-copy';
  error?: string;
}

const PACKAGE_FILE_FIELDS = ['lock_files', 'size_limit_exempt_files', 'copy_files'] as const;
type PackageFileField = (typeof PACKAGE_FILE_FIELDS)[number];

const LOCKFILE_NAMES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'poetry.lock',
  'Pipfile.lock',
  'composer.lock',
  'Gemfile.lock',
  'Cargo.lock',
]);

// @intent Normalize package metadata paths and reject path traversal.
export function normalizePackageRelativePath(value: string, fieldName: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`thonnas.${fieldName} entries must be non-empty strings.`);
  }

  const raw = value.replace(/\\/g, '/');
  if (path.isAbsolute(value) || raw.startsWith('/') || /^[A-Za-z]:\//.test(raw)) {
    throw new Error(`thonnas.${fieldName} must use package-relative paths: ${value}`);
  }

  const normalized = path.posix.normalize(raw);
  if (normalized === '.' || normalized.startsWith('../') || normalized.split('/').includes('..')) {
    throw new Error(`thonnas.${fieldName} cannot escape the package root: ${value}`);
  }

  return normalized;
}

// @intent Treat common package manager lockfiles as explicitly declared package assets.
export function isCommonLockFile(relativePath: string): boolean {
  return LOCKFILE_NAMES.has(path.posix.basename(relativePath.replace(/\\/g, '/')));
}

// @intent Read copy/lock/size metadata from the owning thonnas-package.json.
export async function readPackageFileRules(packageRoot: string): Promise<PackageFileRules> {
  const packagePath = path.join(packageRoot, 'thonnas-package.json');
  if (!(await fs.pathExists(packagePath))) {
    return {
      lockFiles: new Set(),
      sizeLimitExemptFiles: new Set(),
      copyFiles: new Set(),
    };
  }

  const pkg = await fs.readJson(packagePath);
  const thonnas = pkg.thonnas ?? {};
  const values = new Map<PackageFileField, string[]>();

  for (const field of PACKAGE_FILE_FIELDS) {
    const raw = thonnas[field] ?? [];
    if (!Array.isArray(raw)) {
      throw new Error(`thonnas.${field} must be an array of package-relative paths.`);
    }
    values.set(field, raw.map((entry) => normalizePackageRelativePath(entry, field)));
  }

  validateNoDuplicateConfiguredPaths(values);

  const rules: PackageFileRules = {
    lockFiles: new Set(values.get('lock_files')),
    sizeLimitExemptFiles: new Set(values.get('size_limit_exempt_files')),
    copyFiles: new Set(values.get('copy_files')),
  };

  await validateConfiguredPackageFiles(packageRoot, rules);
  return rules;
}

// @intent Fail fast when metadata fields claim the same path without precedence.
function validateNoDuplicateConfiguredPaths(values: Map<PackageFileField, string[]>): void {
  const seen = new Map<string, PackageFileField>();
  for (const [field, paths] of values.entries()) {
    for (const relativePath of paths) {
      const previous = seen.get(relativePath);
      if (previous) {
        throw new Error(
          `Path "${relativePath}" appears in both thonnas.${previous} and thonnas.${field}; keep it in one field.`,
        );
      }
      seen.set(relativePath, field);
    }
  }
}

// @intent Validate configured files exist and text-only fields are not binary.
async function validateConfiguredPackageFiles(packageRoot: string, rules: PackageFileRules): Promise<void> {
  const root = path.resolve(packageRoot);
  const configured = [
    ...Array.from(rules.lockFiles).map((relativePath) => ({ relativePath, field: 'lock_files', textOnly: true })),
    ...Array.from(rules.sizeLimitExemptFiles).map((relativePath) => ({
      relativePath,
      field: 'size_limit_exempt_files',
      textOnly: true,
    })),
    ...Array.from(rules.copyFiles).map((relativePath) => ({ relativePath, field: 'copy_files', textOnly: false })),
  ];

  for (const entry of configured) {
    const fullPath = path.resolve(packageRoot, ...entry.relativePath.split('/'));
    if (fullPath !== root && !fullPath.startsWith(root + path.sep)) {
      throw new Error(`thonnas.${entry.field} escapes package root: ${entry.relativePath}`);
    }
    if (!(await fs.pathExists(fullPath))) {
      throw new Error(`thonnas.${entry.field} path does not exist: ${entry.relativePath}`);
    }
    const stat = await fs.stat(fullPath);
    if (!stat.isFile()) {
      throw new Error(`thonnas.${entry.field} path must be a file: ${entry.relativePath}`);
    }
    if (entry.textOnly && isProbablyBinaryBuffer(await fs.readFile(fullPath))) {
      throw new Error(`thonnas.${entry.field} must reference text files only: ${entry.relativePath}`);
    }
  }
}

// @intent Write a raw copy artifact and return install/audit manifest metadata.
export async function writeCopyArtifact(params: {
  sourceFile: string;
  filesDir: string;
  artifactRelativePath: string;
  sourcePath: string;
  targetPath: string;
  binary: boolean;
  autoDetectedBinary?: boolean;
  component?: string;
}): Promise<CopyArtifactManifestEntry> {
  const artifactFile = params.artifactRelativePath.replace(/\\/g, '/');
  const destination = path.join(params.filesDir, ...artifactFile.split('/'));
  await fs.ensureDir(path.dirname(destination));
  await fs.copy(params.sourceFile, destination, { overwrite: true, errorOnExist: false });

  let buffer = await fs.readFile(params.sourceFile);
  if (!params.binary) {
    const text = normalizeTextToLf(buffer.toString('utf8'));
    assertUnixScriptUsesLf(params.targetPath, text);
    await fs.writeFile(destination, text, 'utf-8');
    buffer = Buffer.from(text, 'utf8');
  }
  return {
    file: artifactFile,
    source_path: params.sourcePath.replace(/\\/g, '/'),
    target_path: params.targetPath.replace(/\\/g, '/'),
    operation: 'copy',
    mode: 'overwrite',
    size: buffer.length,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    binary: params.binary,
    auto_detected_binary: params.autoDetectedBinary || undefined,
    component: params.component,
    description: `Copy ${path.posix.basename(params.targetPath.replace(/\\/g, '/'))}`,
  };
}

// @intent Apply raw copy artifacts with overwrite semantics for install.
export async function applyCopyArtifacts(params: {
  projectRoot: string;
  packageRoot: string;
  copyFiles: CopyArtifactManifestEntry[];
}): Promise<CopyArtifactApplyResult[]> {
  const results: CopyArtifactApplyResult[] = [];
  if (params.copyFiles.length === 0) {
    return results;
  }

  for (const copyFile of params.copyFiles) {
    try {
      const normalizedTarget = normalizePackageRelativePath(copyFile.target_path, 'copy_files.target_path');
      const sourcePath = path.join(params.packageRoot, 'files', ...copyFile.file.replace(/\\/g, '/').split('/'));
      const targetPath = path.join(params.projectRoot, ...normalizedTarget.split('/'));
      await fs.ensureDir(path.dirname(targetPath));
      await fs.copy(sourcePath, targetPath, { overwrite: true, errorOnExist: false });
      if (!copyFile.binary) {
        await ensureFileUsesLfIfNeeded(targetPath);
      }
      results.push({
        success: true,
        file_path: normalizedTarget,
        artifact_file: copyFile.file,
        operation: 'copy',
        applied: true,
        status: 'success',
        method: 'raw-copy',
      });
    } catch (error) {
      results.push({
        success: false,
        file_path: copyFile.target_path,
        artifact_file: copyFile.file,
        operation: 'copy',
        applied: false,
        status: 'failed',
        method: 'raw-copy',
        error: (error as Error).message,
      });
    }
  }

  Logger.info(`Copied files: ${results.filter((result) => result.success).length}/${params.copyFiles.length}`);
  return results;
}

// @intent Emit prominent build warning for large text skipped from patch packaging.
export function warnSkippedLargeFile(file: SkippedPackageFile): void {
  Logger.warn(
    [
      `WARNING: Skipping large text file from package: ${file.path}`,
      `  Size: ${file.size} bytes`,
      `  Limit: ${file.limit ?? MAX_PATCH_SOURCE_BYTES} bytes`,
      `  Package root: ${file.package_root}`,
      '  Suggested fix: add the path to thonnas.lock_files or thonnas.size_limit_exempt_files.',
    ].join('\n'),
  );
}

