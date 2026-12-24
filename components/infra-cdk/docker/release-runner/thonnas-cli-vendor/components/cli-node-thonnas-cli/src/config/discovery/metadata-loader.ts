import path from 'node:path';
import fs from 'node:fs/promises';
import { validateConfigFile, validateSecretsFile } from '../lib/validator';
import type { ThonnasConfigFile, ThonnasSecretsFile, ConfigImportEntry, ThonnasSecretImport, ThonnasSecretExport, ConfigExportEntry } from '../types';
import { ComponentRegistry } from './component-registry';
import { pathExists, normalizePath } from '../utils/fs-helpers';

export interface ComponentConfigMetadata {
  componentKey: string;
  componentAlias?: string;
  filePath: string;
  data: ThonnasConfigFile;
  moduleAlias?: string;
}

export interface ComponentSecretsMetadata {
  componentKey: string;
  componentAlias?: string;
  filePath: string;
  data: ThonnasSecretsFile;
  moduleAlias?: string;
}

const CONFIG_FILE_NAME = 'thonnas-config.json';
const CONFIG_GENERATED_FILE_NAME = 'thonnas-config.generated.json';
const SECRETS_FILE_NAME = 'thonnas-secrets.json';
const SECRETS_GENERATED_FILE_NAME = 'thonnas-secrets.generated.json';

// @intent Load and validate every thonnas-config.json so the resolver can reason about imports/exports.
// @intent Read every thonnas-config.json (plus generated override) and return structured metadata per component/module alias
export const loadConfigMetadata = async (
  registry: ComponentRegistry,
  rootDir: string,
): Promise<ComponentConfigMetadata[]> => {
  const filePairs = await collectFilePairs(
    registry,
    [CONFIG_FILE_NAME, CONFIG_GENERATED_FILE_NAME],
  );
  const results: ComponentConfigMetadata[] = [];
  const sortedKeys = Array.from(filePairs.keys()).sort();
  for (const key of sortedKeys) {
    const pair = filePairs.get(key)!;
    const sourcePath = pair.primary ?? pair.generated;
    if (!sourcePath) {
      continue;
    }
    const owner = registry.findOwnerByPath(sourcePath);
    if (!owner) {
      continue;
    }
    const moduleAlias = deriveModuleAlias(owner, sourcePath);
    if (moduleAlias) {
      registry.addAlias(owner.key, moduleAlias);
    }
    const generatedData = pair.generated ? await loadValidatedConfigFile(pair.generated) : undefined;
    const primaryData = pair.primary ? await loadValidatedConfigFile(pair.primary) : undefined;
    const merged = mergeConfigFiles(generatedData, primaryData);
    if (!merged) {
      continue;
    }
    results.push({
      componentKey: owner.key,
      componentAlias: owner.componentAlias,
      filePath: sourcePath,
      data: merged,
      moduleAlias,
    });
  }
  return results;
};

// @intent Load and validate every thonnas-secrets.json to capture secret imports/exports.
// @intent Read every thonnas-secrets.json (plus generated override) and capture secret metadata per component/module alias
export const loadSecretsMetadata = async (
  registry: ComponentRegistry,
  rootDir: string,
): Promise<ComponentSecretsMetadata[]> => {
  const filePairs = await collectFilePairs(
    registry,
    [SECRETS_FILE_NAME, SECRETS_GENERATED_FILE_NAME],
  );
  const results: ComponentSecretsMetadata[] = [];
  const sortedKeys = Array.from(filePairs.keys()).sort();
  for (const key of sortedKeys) {
    const pair = filePairs.get(key)!;
    const sourcePath = pair.primary ?? pair.generated;
    if (!sourcePath) {
      continue;
    }
    const owner = registry.findOwnerByPath(sourcePath);
    if (!owner) {
      continue;
    }
    const moduleAlias = deriveModuleAlias(owner, sourcePath);
    if (moduleAlias) {
      registry.addAlias(owner.key, moduleAlias);
    }
    const generatedData = pair.generated ? await loadValidatedSecretsFile(pair.generated) : undefined;
    const primaryData = pair.primary ? await loadValidatedSecretsFile(pair.primary) : undefined;
    const merged = mergeSecretsFiles(generatedData, primaryData);
    if (!merged) {
      continue;
    }
    results.push({
      componentKey: owner.key,
      componentAlias: owner.componentAlias,
      filePath: sourcePath,
      data: merged,
      moduleAlias,
    });
  }
  return results;
};

// @intent Read a JSON file and parse it into the desired metadata shape.
// @intent Convenience helper to parse JSON files into typed objects with consistent error handling
const importJson = async <T>(filePath: string): Promise<T> => {
  const raw = await fs.readFile(filePath, 'utf-8');
  return JSON.parse(raw) as T;
};

// @intent Infer the module alias from module_path when the file resides in a tm-config-thonnas module.
// @intent Infer module alias (when metadata lives under module_path) so downstream resolution scopes config/secrets correctly
const deriveModuleAlias = (
  component: { directory: string; modulePath?: string },
  absolutePath: string,
): string | undefined => {
  if (!component.modulePath) {
    return undefined;
  }
  const relative = normalizePath(path.relative(component.directory, absolutePath));
  const normalizedModulePath = normalizePath(path.join(component.directory, component.modulePath));
  const moduleRelativeBase = normalizePath(path.relative(component.directory, normalizedModulePath));
  if (!relative.startsWith(moduleRelativeBase)) {
    return undefined;
  }
  const remainder = relative.slice(moduleRelativeBase.length).replace(/^\/+/, '');
  const alias = remainder.split('/')[0];
  return alias || undefined;
};

type FilePair = {
  primary?: string;
  generated?: string;
};

// @intent Return only component roots and module roots (module_path/<name>) so config is not read from nested dirs.
export const getAllowedConfigDirectories = async (
  registry: ComponentRegistry,
  includeLibs = false,
): Promise<string[]> => {
  const dirs: string[] = [];
  for (const entry of includeLibs ? registry.listConfigOwners() : registry.list()) {
    dirs.push(entry.directory);
    if (!entry.modulePath) {
      continue;
    }
    const moduleBase = path.join(entry.directory, entry.modulePath);
    if (!(await pathExists(moduleBase))) {
      continue;
    }
    const children = await fs.readdir(moduleBase, { withFileTypes: true });
    for (const dirent of children) {
      if (dirent.isDirectory()) {
        dirs.push(path.join(moduleBase, dirent.name));
      }
    }
  }
  return dirs;
};

const INFRA_FILE_NAME = 'thonnas-infra.json';

// @intent Discover all thonnas-infra.json paths under component and module roots for pre-derivation validation.
export const getInfraFilePaths = async (
  registry: ComponentRegistry,
): Promise<string[]> => {
  const allowedDirs = await getAllowedConfigDirectories(registry);
  const paths: string[] = [];
  for (const dir of allowedDirs) {
    const infraPath = path.join(dir, INFRA_FILE_NAME);
    if (await pathExists(infraPath)) {
      paths.push(infraPath);
    }
  }
  return paths;
};

// @intent Discover pairs of manual + generated metadata files only from component roots and module roots.
// Generated files may live in dir or in dir/generated/ (convention).
const collectFilePairs = async (
  registry: ComponentRegistry,
  [primaryName, generatedName]: [string, string],
): Promise<Map<string, FilePair>> => {
  const allowedDirs = await getAllowedConfigDirectories(registry, true);
  const componentRoots = new Set(registry.listConfigOwners().map((e) => normalizePath(e.directory)));
  const pairs = new Map<string, FilePair>();
  for (const dir of allowedDirs) {
    const primaryPath = path.join(dir, primaryName);
    let generatedPath = path.join(dir, generatedName);
    const generatedInSubdir = path.join(dir, 'generated', generatedName);
    const primaryExists = await pathExists(primaryPath);
    let generatedExists = await pathExists(generatedPath);
    if (!generatedExists && componentRoots.has(normalizePath(dir))) {
      generatedExists = await pathExists(generatedInSubdir);
      if (generatedExists) {
        generatedPath = generatedInSubdir;
      }
    }
    if (!primaryExists && !generatedExists) {
      continue;
    }
    const key = normalizePath(path.join(dir, primaryName));
    const entry: FilePair = {};
    if (primaryExists) {
      entry.primary = primaryPath;
    }
    if (generatedExists) {
      entry.generated = generatedPath;
    }
    pairs.set(key, entry);
  }
  return pairs;
};

// @intent Validate + parse a config metadata file before merging it into the aggregated data set
const loadValidatedConfigFile = async (filePath: string): Promise<ThonnasConfigFile> => {
  await validateConfigFile(filePath);
  return importJson<ThonnasConfigFile>(filePath);
};

// @intent Validate + parse a secrets metadata file before merging it into the aggregated data set
const loadValidatedSecretsFile = async (filePath: string): Promise<ThonnasSecretsFile> => {
  await validateSecretsFile(filePath);
  return importJson<ThonnasSecretsFile>(filePath);
};

// @intent Combine generated + hand-authored config metadata so overrides win but generated scaffolding still loads
const mergeConfigFiles = (
  generated?: ThonnasConfigFile,
  primary?: ThonnasConfigFile,
): ThonnasConfigFile | undefined => {
  if (!generated && !primary) {
    return undefined;
  }
  const config = mergeObjects(generated?.config, primary?.config);
  return {
    config,
    imports: mergeEntries(generated?.imports, primary?.imports),
    exports: mergeEntries(generated?.exports, primary?.exports),
    internal: mergeEntries(generated?.internal, primary?.internal),
  };
};

// @intent Merge generated + hand-authored secrets metadata, keeping explicit overrides while preserving machine output
const mergeSecretsFiles = (
  generated?: ThonnasSecretsFile,
  primary?: ThonnasSecretsFile,
): ThonnasSecretsFile | undefined => {
  if (!generated && !primary) {
    return undefined;
  }
  const config = mergeObjects(generated?.config, primary?.config);
  return {
    config,
    imports: mergeEntries(generated?.imports, primary?.imports),
    exports: mergeEntries(generated?.exports, primary?.exports),
    internal: mergeEntries(generated?.internal, primary?.internal),
  };
};

// @intent Merge two arrays of named entries (imports/exports) so later declarations override earlier ones by name
const mergeEntries = <T extends { name: string }>(
  baseEntries?: T[],
  overrideEntries?: T[],
): T[] => {
  const map = new Map<string, T>();
  (baseEntries ?? []).forEach((entry) => map.set(entry.name, cloneEntry(entry)));
  (overrideEntries ?? []).forEach((entry) => map.set(entry.name, cloneEntry(entry)));
  return Array.from(map.values());
};

// @intent Deep-merge config objects so environment blocks and nested structures compose predictably
const mergeObjects = (
  base?: Record<string, unknown>,
  override?: Record<string, unknown>,
): Record<string, unknown> | undefined => {
  if (!base && !override) {
    return undefined;
  }
  const target = cloneValue(base ?? {}) as Record<string, unknown>;
  if (override) {
    Object.entries(override).forEach(([key, value]) => {
      const existing = target[key];
      if (isPlainObject(existing) && isPlainObject(value)) {
        target[key] = mergeObjects(existing as Record<string, unknown>, value as Record<string, unknown>)!;
      } else {
        target[key] = cloneValue(value);
      }
    });
  }
  return target;
};

// @intent Safely duplicate metadata entries to avoid accidental mutation when merging arrays
const cloneEntry = <T extends Record<string, unknown>>(entry: T): T => {
  const cloned: Record<string, unknown> = {};
  Object.entries(entry).forEach(([key, value]) => {
    cloned[key] = cloneValue(value);
  });
  return cloned as T;
};

// @intent Recursively clone arrays/objects so merged metadata cannot mutate original JSON structures
const cloneValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => cloneValue(item));
  }
  if (isPlainObject(value)) {
    const result: Record<string, unknown> = {};
    Object.entries(value as Record<string, unknown>).forEach(([key, inner]) => {
      result[key] = cloneValue(inner);
    });
    return result;
  }
  return value;
};

// @intent Type guard: determine whether a value is a simple object that can be merged recursively
const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  return Object.prototype.toString.call(value) === '[object Object]';
};


