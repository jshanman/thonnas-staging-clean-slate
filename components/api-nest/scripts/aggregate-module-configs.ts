#!/usr/bin/env ts-node
/**
 * Aggregates module configuration defaults into config/default.json
 * 
 * This script:
 * 1. Merges component-root thonnas-config.json `config.default` into the base snapshot
 * 2. Scans src/modules/ for module.config.json / thonnas-config.json
 * 3. Extracts the "config" section (or entire file for legacy format)
 * 4. Merges module configs on top of component-root thonnas defaults (does not re-read prior default.json)
 * 5. Each module's config is namespaced under its module name
 * 6. Writes merged result to default.json (gitignored; regenerate via npm run config:aggregate)
 * 
 * File Strategy:
 *   - config/default.json = Base app config + module configs (lowest priority)
 *   - config/production.json = Production overrides (higher priority)
 *   - Environment variables = Highest priority
 * 
 * This ensures module configs act as defaults, not overrides
 * 
 * Unified Format Example (module.config.json):
 *   {
 *     "config": { "jwt": { "secret": "default" } }
 *   }
 *   -> Results in config.tm-auth.jwt.secret = "default" in default.json
 * 
 * Legacy Format (direct config object):
 *   { "jwt": { "secret": "default" } }
 *   -> Also supported for backward compatibility
 */

import * as fs from 'fs';
import * as path from 'path';
import { extractModuleNamespaceFromConfigPath } from './lib/extract-module-namespace';

interface ModuleConfig {
  [key: string]: any;
}

interface AggregatedConfig {
  [moduleName: string]: ModuleConfig;
}

const selectEnvBlock = (config: ModuleConfig | undefined): ModuleConfig | undefined => {
  if (!config || typeof config !== 'object') {
    return undefined;
  }
  if (config.default && typeof config.default === 'object') {
    return config.default as ModuleConfig;
  }
  return config;
};

const CONFIG_FILENAMES = new Set(['module.config.json', 'thonnas-config.json']);

/**
 * Recursively finds all module config files in a directory.
 * Supports legacy module.config.json and the new thonnas-config.json filename.
 */
function findModuleConfigs(dir: string): string[] {
  const results: string[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    
    if (entry.isDirectory()) {
      // Recursively search subdirectories
      results.push(...findModuleConfigs(fullPath));
    } else if (CONFIG_FILENAMES.has(entry.name)) {
      results.push(fullPath);
    }
  }

  return results;
}

/**
 * Loads and validates a module config file
 * Supports both legacy format (direct config object) and new format (with a top-level "config" section)
 */
function loadModuleConfig(configPath: string): ModuleConfig {
  try {
    const content = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(content);
    
    // New format: { "config": {...} }
    if (parsed.config && typeof parsed.config === 'object') {
      return selectEnvBlock(parsed.config) ?? {};
    }
    
    // Legacy format: direct config object
    return parsed;
  } catch (error) {
    console.error(`Error loading ${configPath}:`, error);
    throw error;
  }
}

/**
 * Main aggregation logic
 */
function aggregateModuleConfigs(): void {
  const modulesDir = path.join(process.cwd(), 'src', 'modules');
  const configDir = path.join(process.cwd(), 'config');
  const defaultConfigPath = path.join(configDir, 'default.json');

  // Ensure config directory exists
  if (!fs.existsSync(configDir)) {
    fs.mkdirSync(configDir, { recursive: true });
  }

  // @intent Start from empty base so removed keys (e.g. dropped from thonnas-config) do not linger in default.json
  let baseConfig: any = {};

  // @intent Fold portable component defaults from repo-root thonnas-config (not module crawl)
  const rootThonnasConfigPath = path.join(process.cwd(), 'thonnas-config.json');
  if (fs.existsSync(rootThonnasConfigPath)) {
    try {
      const rootParsed = JSON.parse(fs.readFileSync(rootThonnasConfigPath, 'utf-8'));
      const rootDefaults = selectEnvBlock(rootParsed.config);
      if (rootDefaults && typeof rootDefaults === 'object') {
        baseConfig = { ...baseConfig, ...rootDefaults };
      }
    } catch (e) {
      console.error(`Error loading root ${rootThonnasConfigPath}:`, e);
      throw e;
    }
  }

  const moduleConfigPaths = [...findModuleConfigs(modulesDir)];
  console.log(`Found ${moduleConfigPaths.length} module config files`);

  // Aggregate module configs
  const aggregatedModuleConfigs: AggregatedConfig = {};
  
  for (const configPath of moduleConfigPaths) {
    const moduleName = extractModuleNamespaceFromConfigPath(configPath);
    const moduleConfig = loadModuleConfig(configPath);
    
    console.log(`Loading config for module: ${moduleName}`);
    aggregatedModuleConfigs[moduleName] = moduleConfig;
  }

  // Merge base config with module configs
  // Base config first (app-level), then module configs
  const finalConfig = {
    ...baseConfig,
    ...aggregatedModuleConfigs,
  };

  // Write merged config back to default.json
  // This ensures module configs have lowest priority (default level)
  // production.json and ENV variables can still override
  fs.writeFileSync(
    defaultConfigPath,
    JSON.stringify(finalConfig, null, 2),
    'utf-8'
  );

  console.log('✅ Successfully aggregated module configs into default.json');
  console.log(`Modules configured: ${Object.keys(aggregatedModuleConfigs).join(', ')}`);
  console.log('📝 Note: default.json is gitignored; commit module thonnas-config / templates instead');
}

// Run if executed directly
if (require.main === module) {
  aggregateModuleConfigs();
}

export { aggregateModuleConfigs };


