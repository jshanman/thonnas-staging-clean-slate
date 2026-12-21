// @intent Resolve required environment variables by discovering which component exports them and reading from .env files
// @intent This is a utility for other components (like dbmigrate-thonnas) to resolve env vars at runtime
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadProjectConfig, getProjectConfigValue } from '../utils/project-config';
import { ComponentRegistry } from '../discovery/component-registry';
import { getAllowedConfigDirectories } from '../discovery/metadata-loader';
import { pathExists } from '../utils/fs-helpers';
import { buildComponentInstanceKey } from '../utils/component-instance';
import { SecretProviderRegistry } from './secret-provider-registry';

export interface EnvResolutionResult {
  /** Map of variable name to resolved value */
  resolved: Map<string, string>;
  /** Variables that were not found in any component exports */
  missing: string[];
  /** Warning messages for non-critical issues */
  warnings: string[];
}

export interface ExportInfo {
  componentKey: string;
  componentDir: string;
  isSecret: boolean;
  /** Phase 5 (P13): the owning instance (componentKey, or componentKey::alias for an aliased install). */
  componentInstanceKey?: string;
  componentAlias?: string;
  /** Other instances that export the same secret name: the owner is ambiguous, so the secret manager is not asked to guess. */
  otherOwners?: string[];
}

// @intent Build a map of export name -> component info from thonnas-config.json and thonnas-secrets.json
// @intent Only reads from component roots and module_path/<name> roots (no recursion into other dirs)
export async function buildExportsMap(projectRoot: string): Promise<Map<string, ExportInfo>> {
  const exportsMap = new Map<string, ExportInfo>();
  const componentsDir = path.join(projectRoot, 'components');

  const registry = await ComponentRegistry.load(projectRoot);
  const allowedDirs = await getAllowedConfigDirectories(registry);
  const configFiles: string[] = [];
  for (const dir of allowedDirs) {
    for (const name of ['thonnas-config.json', 'thonnas-secrets.json']) {
      const p = path.join(dir, name);
      if (await pathExists(p)) {
        configFiles.push(p);
      }
    }
  }

  for (const filePath of configFiles) {
    const isSecrets = filePath.endsWith('thonnas-secrets.json');
    const configDir = path.dirname(filePath);
    
    // Walk up from config file location to find the owning component
    // This handles both component-level configs and module-level configs
    const componentInfo = await findComponentInfo(configDir, componentsDir);

    if (!componentInfo) {
      continue;
    }

    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      const config = JSON.parse(raw);
      const exports = config.exports ?? [];

      for (const exp of exports) {
        if (exp.name && typeof exp.name === 'string') {
          const previous = exportsMap.get(exp.name);
          exportsMap.set(exp.name, {
            componentKey: componentInfo.key,
            // Use component directory (where .env files are), not config file directory
            componentDir: componentInfo.dir,
            isSecret: isSecrets,
            componentInstanceKey: componentInfo.instanceKey,
            componentAlias: componentInfo.alias,
          } as ExportInfo);
          const existing = previous;
          if (existing && isSecrets && existing.isSecret && existing.componentInstanceKey !== componentInfo.instanceKey) {
            const merged = exportsMap.get(exp.name)!;
            merged.otherOwners = [...(existing.otherOwners ?? []), existing.componentInstanceKey ?? existing.componentKey];
          }
        }
      }
    } catch (error) {
      // Log parsing errors but continue processing other files
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[config-thonnas] Failed to parse ${filePath}: ${message}`);
    }
  }

  return exportsMap;
}

// @intent Resolve required env vars by looking up exports and reading from component .env files
export async function resolveRequiredEnv(
  requiredEnv: string[],
  env: string,
  projectRoot: string,
  exportsMap?: Map<string, ExportInfo>,
): Promise<EnvResolutionResult> {
  const resolved = new Map<string, string>();
  const missing: string[] = [];
  const warnings: string[] = [];

  // Load project config once (checked before traversal; avoids it when all vars are in project config)
  const projectConfig = await loadProjectConfig(projectRoot);

  // Exports map built lazily when first needed (avoids traversal if project config has all vars)
  let exports = exportsMap;
  const getExports = async () => {
    if (!exports) exports = await buildExportsMap(projectRoot);
    return exports!;
  };

  // Cache for component .env files to avoid re-reading
  const envFileCache = new Map<string, Map<string, string>>();

  for (const varName of requiredEnv) {
    // First check process.env (container/shell env takes precedence)
    if (process.env[varName] !== undefined && process.env[varName] !== '') {
      resolved.set(varName, process.env[varName]!);
      continue;
    }

    // Also check for SECRET__ prefixed version in process.env
    const secretPrefixedName = `SECRET__${varName}`;
    if (process.env[secretPrefixedName] !== undefined && process.env[secretPrefixedName] !== '') {
      resolved.set(varName, process.env[secretPrefixedName]!);
      continue;
    }

    // Check project/config.json (user-provided and generated config) before traversal
    const projectValue = getProjectConfigValue(projectConfig, env, varName);
    if (projectValue !== undefined && projectValue !== '') {
      resolved.set(varName, projectValue);
      continue;
    }

    // Look up which component exports this variable (triggers traversal on first miss)
    const exportsMapResolved = await getExports();
    const exportInfo = exportsMapResolved.get(varName);

    if (!exportInfo) {
      // Variable is not an export - try to find it in any component's .env file
      // This handles clones and environment-passed variables. Try the SECRET__-prefixed form
      // first -- a derivation-based secret export (e.g. an infra resolverModule's own value,
      // not declared in any thonnas-secrets.json "exports" array) is written with that prefix
      // (see writeOutputs) even though buildExportsMap has no record of it being a secret.
      const secretFallbackValue = await scanAllEnvFilesForVar(
        projectRoot,
        env,
        `SECRET__${varName}`,
        varName,
        envFileCache,
      );
      const fallbackValue =
        secretFallbackValue ?? (await scanAllEnvFilesForVar(projectRoot, env, varName, varName, envFileCache));
      if (fallbackValue !== undefined) {
        resolved.set(varName, fallbackValue);
      } else {
        missing.push(varName);
        warnings.push(`Variable "${varName}" not found in any component exports or .env.${env} files`);
      }
      continue;
    }

    // Get or load the component's .env file
    let envVars = envFileCache.get(exportInfo.componentDir);
    if (!envVars) {
      envVars = await loadEnvFile(exportInfo.componentDir, env);
      envFileCache.set(exportInfo.componentDir, envVars);
    }

    // Look for the variable (with SECRET__ prefix for secrets)
    const lookupName = exportInfo.isSecret ? `SECRET__${varName}` : varName;
    const value = envVars.get(lookupName);

    if (value !== undefined) {
      resolved.set(varName, value);
    } else {
      // Try without prefix as fallback
      const fallbackValue = envVars.get(varName);
      if (fallbackValue !== undefined) {
        resolved.set(varName, fallbackValue);
      } else {
        // @intent Fallback: scan all component .env files for the variable
        // This handles cases where the variable is in an importer's .env file
        // (config resolve writes to importers, not exporters)
        const fallbackResult = await scanAllEnvFilesForVar(projectRoot, env, lookupName, varName, envFileCache);
        // @intent Phase 4: with a secure store the env files carry no secrets, so ask the secret manager; an unreadable backend is an error, never "missing"
        const fromManager =
          fallbackResult === undefined && exportInfo.isSecret
            ? await resolveSecretFromManager(projectRoot, env, varName, exportInfo)
            : undefined;
        if (fallbackResult || fromManager) {
          resolved.set(varName, (fallbackResult || fromManager) as string);
        } else {
          missing.push(varName);
          warnings.push(
            `Variable "${varName}" exported by "${exportInfo.componentKey}" but not found in any .env.${env}. ` +
              `Run 'thonnas config resolve' first.`,
          );
        }
      }
    }
  }

  return { resolved, missing, warnings };
}

// @intent Scan all component .env files for a variable as fallback
// This handles cases where the value is in an importer's .env file rather than the exporter's
async function scanAllEnvFilesForVar(
  projectRoot: string,
  env: string,
  lookupName: string,
  varName: string,
  envFileCache: Map<string, Map<string, string>>,
): Promise<string | undefined> {
  const componentsDir = path.join(projectRoot, 'components');

  try {
    const components = await fs.readdir(componentsDir, { withFileTypes: true });

    for (const entry of components) {
      if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name === '.git') {
        continue;
      }

      const componentDir = path.join(componentsDir, entry.name);

      // Check if already cached
      let envVars = envFileCache.get(componentDir);
      if (!envVars) {
        envVars = await loadEnvFile(componentDir, env);
        envFileCache.set(componentDir, envVars);
      }

      // Check for the variable with both prefixed and unprefixed names
      const value = envVars.get(lookupName) ?? envVars.get(varName);
      if (value !== undefined) {
        return value;
      }
    }
  } catch {
    // Ignore errors, return undefined to indicate not found
  }

  return undefined;
}

// @intent Find the owning component by walking up from a config file's directory
// @intent This handles module-level configs that are nested within components
// @intent Stops at componentsDir to avoid searching outside the components tree
async function findComponentInfo(
  startDir: string,
  componentsDir: string,
): Promise<{ key: string; dir: string; alias?: string; instanceKey: string } | undefined> {
  // Normalize paths for consistent comparison (handles Windows/Unix differences)
  let currentDir = path.normalize(startDir);
  const normalizedComponentsDir = path.normalize(componentsDir);
  
  // Walk up until we find a thonnas-package.json with a key, or hit componentsDir
  while (
    currentDir.length > normalizedComponentsDir.length &&
    currentDir.startsWith(normalizedComponentsDir)
  ) {
    const packagePath = path.join(currentDir, 'thonnas-package.json');
    try {
      const raw = await fs.readFile(packagePath, 'utf-8');
      const pkg = JSON.parse(raw);
      const key = pkg.thonnas?.key;
      if (key) {
        const alias = typeof pkg.thonnas?.alias === 'string' && pkg.thonnas.alias.trim() ? pkg.thonnas.alias.trim() : undefined;
        return { key, dir: currentDir, alias, instanceKey: buildComponentInstanceKey(key, alias) };
      }
    } catch {
      // No thonnas-package.json at this level, continue walking up
    }
    
    // Move up one directory
    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) {
      // Reached filesystem root without finding component
      break;
    }
    currentDir = parentDir;
  }
  
  return undefined;
}

// @intent Load and parse a .env.{env} file into a Map
async function loadEnvFile(componentDir: string, env: string): Promise<Map<string, string>> {
  const envVars = new Map<string, string>();
  const envFilePath = path.join(componentDir, `.env.${env}`);

  try {
    const content = await fs.readFile(envFilePath, 'utf-8');
    const lines = content.split('\n');

    for (const line of lines) {
      const trimmed = line.trim();
      // Skip comments and empty lines
      if (!trimmed || trimmed.startsWith('#')) {
        continue;
      }

      const eqIndex = trimmed.indexOf('=');
      if (eqIndex > 0) {
        const key = trimmed.slice(0, eqIndex);
        const value = trimmed.slice(eqIndex + 1);
        envVars.set(key, value);
      }
    }
  } catch {
    // .env file doesn't exist - that's okay, will report in warnings
  }

  return envVars;
}

let managerRegistry: { root: string; promise: Promise<SecretProviderRegistry> } | undefined;

// @intent One registry per project root per process (a keychain read may spawn a process; do not repeat it per variable)
async function resolveSecretFromManager(
  projectRoot: string,
  env: string,
  varName: string,
  info: ExportInfo,
): Promise<string | undefined> {
  if (!managerRegistry || managerRegistry.root !== projectRoot) {
    managerRegistry = { root: projectRoot, promise: SecretProviderRegistry.create(projectRoot) };
  }
  const registry = await managerRegistry.promise;
  // @intent Several instances export this name: asking for "the" value would read another instance's secret, so report instead of guessing
  if (info.otherOwners && info.otherOwners.length > 0) return undefined;
  const found = await registry.resolveDetailed({
    componentKey: info.componentKey,
    componentAlias: info.componentAlias,
    componentInstanceKey: info.componentInstanceKey ?? info.componentKey,
    secretName: varName,
    env,
    componentDir: info.componentDir,
  });
  if (found) return found.value;
  const degraded = registry.degradedProviders();
  if (degraded.length > 0) throw new Error(degraded[0].hint);
  return undefined;
}

/** Test hook: forget the cached registry. */
export function resetSecretManagerCache(): void {
  managerRegistry = undefined;
}

