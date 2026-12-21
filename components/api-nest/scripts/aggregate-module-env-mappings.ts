#!/usr/bin/env ts-node
/**
 * Aggregates module environment variable mappings into custom-environment-variables.json
 * 
 * This script:
 * 1. Merges imports/exports/internal from component-root thonnas-config.json at top level
 * 2. Scans src/modules/ for thonnas-config/thonnas-secrets with exports
 * 3. Also supports legacy module.env-mappings.json files for backward compatibility
 * 4. Merges module mappings with base custom-environment-variables.json
 * 5. Each module's mappings are namespaced under its module name
 * 6. The config library auto-merges both files at runtime
 * 
 * File Strategy:
 *   - Reads: config/custom-environment-variables.json (base app-level mappings in repo)
 *   - Merges: Module mappings from module.config.json files
 *   - Writes: Updated custom-environment-variables.json (base + modules)
 * 
 * Unified Format Example (module.config.json):
 *   {
 *     "config": { "jwt": { "secret": "default" } },
 *     "exports": [
 *       { "name": "JWT_SECRET", "selfImportPath": "jwt.secret" }
 *     ]
 *   }
 *   -> Results in config.tm-auth.jwt.secret mapped to JWT_SECRET env var
 * 
 * This allows modules to declare both config defaults and env mappings in a single file
 * without modifying the centralized custom-environment-variables.json file.
 */

import * as fs from 'fs';
import * as path from 'path';
import { extractModuleNamespaceFromConfigPath } from './lib/extract-module-namespace';

interface ModuleEnvMappings {
  [key: string]: any;
}

interface AggregatedEnvMappings {
  [moduleName: string]: ModuleEnvMappings;
}

type MappingSourceType = 'config' | 'secret' | 'legacy';

interface MappingSource {
  fullPath: string;
  type: MappingSourceType;
}

// @intent Deep-merge env mapping trees so root thonnas-config does not clobber base keys
function isPlainRecord(v: unknown): v is Record<string, any> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function deepMergeEnvMappings(base: Record<string, any>, patch: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = { ...base };
  for (const key of Object.keys(patch)) {
    const b = base[key];
    const p = patch[key];
    if (isPlainRecord(b) && isPlainRecord(p)) {
      out[key] = deepMergeEnvMappings(b, p);
    } else {
      out[key] = p;
    }
  }
  return out;
}

const CONFIG_FILENAMES = new Set(['thonnas-config.json']);
const SECRET_FILENAMES = new Set(['thonnas-secrets.json']);

/**
 * Recursively finds all module config files that contain environment mappings
 * 
 * Searches for:
 * - thonnas-config.json files with exports
 * - thonnas-secrets.json files (to map secret exports)
 * - module.env-mappings.json files (legacy format)
 */
function findModuleEnvMappings(dir: string): MappingSource[] {
  const results: MappingSource[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    
    if (entry.isDirectory()) {
      // Recursively search subdirectories
      results.push(...findModuleEnvMappings(fullPath));
    } else if (
      CONFIG_FILENAMES.has(entry.name) ||
      SECRET_FILENAMES.has(entry.name) ||
      entry.name === 'module.env-mappings.json'
    ) {
      // Check if this file has exports (unified format) or is a legacy mapping file
      try {
        const content = fs.readFileSync(fullPath, 'utf-8');
        const parsed = JSON.parse(content);
        const type: MappingSourceType =
          entry.name === 'module.env-mappings.json'
            ? 'legacy'
            : CONFIG_FILENAMES.has(entry.name)
              ? 'config'
              : 'secret';
        
        if (
          type === 'legacy' ||
          (parsed && Array.isArray(parsed.exports))
        ) {
          results.push({ fullPath, type });
        }
      } catch (error) {
        // Skip files that can't be parsed
        console.warn(`Skipping ${fullPath}: ${error}`);
      }
    }
  }

  return results;
}

/**
 * Loads and validates a module env mappings
 * Extracts from new unified module.config.json format or legacy separate file
 */
function buildMappingFromPath(target: ModuleEnvMappings, moduleName: string, fullPath: string, envVar: string): void {
  let relativePath = fullPath;
  const modulePrefix = `${moduleName}.`;
  if (relativePath.startsWith(modulePrefix)) {
    relativePath = relativePath.slice(modulePrefix.length);
  }
  const parts = relativePath.split('.').filter(Boolean);
  if (parts.length === 0) {
    return;
  }
  let cursor: ModuleEnvMappings = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const segment = parts[i];
    if (!cursor[segment] || typeof cursor[segment] !== 'object') {
      cursor[segment] = {};
    }
    cursor = cursor[segment];
  }
  cursor[parts[parts.length - 1]] = envVar;
}

function loadModuleEnvMappings(source: MappingSource, moduleName: string): ModuleEnvMappings {
  try {
    const content = fs.readFileSync(source.fullPath, 'utf-8');
    const parsed = JSON.parse(content);
    
    if (source.type === 'legacy') {
      return parsed;
    }

    // Derive mappings from exports (selfImportPath) and imports (path)
    const derived: ModuleEnvMappings = {};
    
    // Process exports - use selfImportPath for config key mapping
    if (Array.isArray(parsed.exports)) {
      for (const exportEntry of parsed.exports) {
        if (!exportEntry?.name || !exportEntry?.selfImportPath) {
          continue;
        }
        const envVarName = source.type === 'secret' ? `SECRET__${exportEntry.name}` : exportEntry.name;
        buildMappingFromPath(derived, moduleName, exportEntry.selfImportPath, envVarName);
      }
    }
    
    // Process imports - use path for config key mapping (module declares what config keys it needs)
    if (Array.isArray(parsed.imports)) {
      for (const importEntry of parsed.imports) {
        if (!importEntry?.name || !importEntry?.path) {
          continue;
        }
        // imports use 'path' to specify where in the module config the value should be accessible
        // @intent Mirror exports: thonnas-secrets imports map to SECRET__* env vars for node-config
        let envVarName = importEntry.name as string;
        if (
          source.type === 'secret' &&
          envVarName &&
          !envVarName.startsWith('SECRET__')
        ) {
          envVarName = `SECRET__${envVarName}`;
        }
        buildMappingFromPath(derived, moduleName, importEntry.path, envVarName);
      }
    }
    
    // Process internal entries - use path for config key mapping
    if (Array.isArray(parsed.internal)) {
      for (const internalEntry of parsed.internal) {
        if (!internalEntry?.name || !internalEntry?.path) {
          continue;
        }
        buildMappingFromPath(derived, moduleName, internalEntry.path, internalEntry.name);
      }
    }
    
    if (Object.keys(derived).length > 0) {
      return derived;
    }
    
    return {};
  } catch (error) {
    console.error(`Error loading ${source.fullPath}:`, error);
    throw error;
  }
}

/**
 * Main aggregation logic
 */
function aggregateModuleEnvMappings(): void {
  const modulesDir = path.join(process.cwd(), 'src', 'modules');
  const configDir = path.join(process.cwd(), 'config');
  const baseEnvMappingsPath = path.join(configDir, 'custom-environment-variables.json');

  // Ensure config directory exists
  if (!fs.existsSync(configDir)) {
    fs.mkdirSync(configDir, { recursive: true });
  }

  const moduleEnvMappingPaths = [...findModuleEnvMappings(modulesDir)];
  console.log(`Found ${moduleEnvMappingPaths.length} module source file(s) with environment variable mappings`);

  // Aggregate module env mappings
  const aggregatedModuleMappings: AggregatedEnvMappings = {};

  for (const mappingSource of moduleEnvMappingPaths) {
    const moduleName = extractModuleNamespaceFromConfigPath(mappingSource.fullPath);
    const moduleMappings = loadModuleEnvMappings(mappingSource, moduleName);

    console.log(`Loading environment variable mappings for module: ${moduleName}`);
    const existing = aggregatedModuleMappings[moduleName];
    aggregatedModuleMappings[moduleName] = existing
      ? deepMergeEnvMappings(existing, moduleMappings)
      : moduleMappings;
  }

  // Load base environment variable mappings
  let baseEnvMappings: any = {};
  if (fs.existsSync(baseEnvMappingsPath)) {
    const content = fs.readFileSync(baseEnvMappingsPath, 'utf-8');
    baseEnvMappings = JSON.parse(content);
  }

  // @intent Component-root thonnas-config maps env at top level (shared infra, not tm-* crawl)
  const rootThonnasPath = path.join(process.cwd(), 'thonnas-config.json');
  let rootMappings: ModuleEnvMappings = {};
  if (fs.existsSync(rootThonnasPath)) {
    try {
      const raw = fs.readFileSync(rootThonnasPath, 'utf-8');
      const parsed = JSON.parse(raw);
      const hasMappings =
        (Array.isArray(parsed.exports) && parsed.exports.length > 0) ||
        (Array.isArray(parsed.imports) && parsed.imports.length > 0) ||
        (Array.isArray(parsed.internal) && parsed.internal.length > 0);
      if (hasMappings) {
        rootMappings = loadModuleEnvMappings({ fullPath: rootThonnasPath, type: 'config' }, '');
        console.log('Loading environment variable mappings from component-root thonnas-config.json');
      }
    } catch (e) {
      console.error(`Error loading root ${rootThonnasPath}:`, e);
      throw e;
    }
  }

  // @intent Merge component-root thonnas-secrets imports (e.g. DB credentials) into top-level config paths
  const rootSecretsPath = path.join(process.cwd(), 'thonnas-secrets.json');
  if (fs.existsSync(rootSecretsPath)) {
    try {
      const raw = fs.readFileSync(rootSecretsPath, 'utf-8');
      const parsed = JSON.parse(raw);
      const hasMappings =
        (Array.isArray(parsed.exports) && parsed.exports.length > 0) ||
        (Array.isArray(parsed.imports) && parsed.imports.length > 0) ||
        (Array.isArray(parsed.internal) && parsed.internal.length > 0);
      if (hasMappings) {
        const secretRootMappings = loadModuleEnvMappings(
          { fullPath: rootSecretsPath, type: 'secret' },
          '',
        );
        rootMappings = deepMergeEnvMappings(rootMappings, secretRootMappings);
        console.log('Loading environment variable mappings from component-root thonnas-secrets.json');
      }
    } catch (e) {
      console.error(`Error loading root ${rootSecretsPath}:`, e);
      throw e;
    }
  }

  let mergedEnvMappings = deepMergeEnvMappings(baseEnvMappings, rootMappings);
  for (const [moduleName, mappings] of Object.entries(aggregatedModuleMappings)) {
    mergedEnvMappings = deepMergeEnvMappings(mergedEnvMappings, { [moduleName]: mappings });
  }

  // Write merged mappings back to base file
  // This allows base file to stay in repo with all mappings
  fs.writeFileSync(
    baseEnvMappingsPath,
    JSON.stringify(mergedEnvMappings, null, 2),
    'utf-8'
  );

  console.log('✅ Successfully aggregated module environment variable mappings');
  console.log(`Output: config/custom-environment-variables.json (updated with module mappings)`);
  console.log(`Modules configured: ${Object.keys(aggregatedModuleMappings).join(', ')}`);
}

// Run if executed directly
if (require.main === module) {
  aggregateModuleEnvMappings();
}

export { aggregateModuleEnvMappings };


