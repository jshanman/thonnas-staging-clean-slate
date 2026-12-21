/**
 * Module Configuration Generator for Angular
 * 
 * This script dynamically discovers thonnas-config.json files in the modules directory
 * and generates module-configs.ts with env var readers.
 * 
 * Similar pattern to api-go/scripts/aggregate-configs.go
 */
const path = require('path');
const fs = require('fs/promises');
const fsSync = require('fs');

// Load environment variables from .env.{THONNAS_ENV} file
// This ensures env vars are available at generation time to bake into the output
const componentRoot = path.join(__dirname, '..');
const thonnasEnv = process.env.THONNAS_ENV || 'development';
const envFile = path.join(componentRoot, `.env.${thonnasEnv}`);
if (fsSync.existsSync(envFile)) {
  const envContent = fsSync.readFileSync(envFile, 'utf8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex > 0) {
      const key = trimmed.slice(0, eqIndex).trim();
      const value = trimmed.slice(eqIndex + 1).trim();
      // Only set if not already in process.env (env takes precedence)
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
  console.log(`📁 Loaded environment from ${path.basename(envFile)}`);
}

class ModuleConfigGenerator {
  constructor(scriptDir) {
    this.srcDir = path.join(scriptDir, '..', 'src');
    this.modulesDir = path.join(this.srcDir, 'app', 'modules');
    this.outputPath = path.join(this.srcDir, 'environments', 'module-configs.ts');
    this.typesOutputPath = path.join(this.srcDir, 'environments', 'module-configs.types.ts');
  }

  async generate() {
    console.log('\n🔧 Generating module configurations from thonnas-config.json files...\n');

    const moduleConfigs = await this.scanModuleConfigs();
    console.log(`✓ Found ${moduleConfigs.length} module(s) with thonnas-config.json`);

    await this.generateModuleConfigsFile(moduleConfigs);
    console.log(`✓ Generated ${this.outputPath}`);

    await this.generateModuleTypesFile(moduleConfigs);
    console.log(`✓ Generated ${this.typesOutputPath}\n`);

    console.log('✅ Module configuration generation complete!\n');
  }

  async scanModuleConfigs() {
    const configs = [];

    try {
      await fs.access(this.modulesDir);
    } catch {
      console.warn('⚠️  Modules directory not found:', this.modulesDir);
      return configs;
    }

    const moduleDirs = await fs.readdir(this.modulesDir, { withFileTypes: true });

    for (const dirent of moduleDirs) {
      if (!dirent.isDirectory()) continue;

      const moduleName = dirent.name;
      const configPath = path.join(this.modulesDir, moduleName, 'thonnas-config.json');

      let thonnasConfig = null;

      // Load thonnas-config.json if exists
      try {
        await fs.access(configPath);
        const raw = await fs.readFile(configPath, 'utf8');
        thonnasConfig = JSON.parse(raw);
      } catch {
        // No thonnas-config.json for this module
      }

      if (thonnasConfig) {
        const moduleConfig = this.extractModuleConfig(moduleName, thonnasConfig);
        if (moduleConfig) {
          configs.push(moduleConfig);
          console.log(`  - ${moduleName}: ${moduleConfig.envVars.length} env var(s), ${Object.keys(moduleConfig.defaults).length} default(s)`);
        }
      }
    }

    return configs;
  }

  /**
   * Extract config info from thonnas-config.json
   * 
   * Note: Secrets (thonnas-secrets.json) are intentionally NOT processed here.
   * Client-side code should never contain secrets as they would be exposed
   * in the browser. Any values needed by the client should be public configs.
   */
  extractModuleConfig(moduleName, thonnasConfig) {
    const envVars = [];
    const defaults = {};

    // Process config imports only (no secrets for client-side code)
    if (thonnasConfig?.imports) {
      for (const imp of thonnasConfig.imports) {
        const envVarName = imp.name;
        const configPath = imp.path;
        const defaultValue = this.getDefaultForImport(imp, thonnasConfig);
        const fieldName = this.fieldNameFromImportPath(imp?.path);
        
        envVars.push({
          name: envVarName,
          path: configPath,
          fieldName,
          type: this.inferType(defaultValue, fieldName),
          default: defaultValue,
        });
      }
    }

    // Env-mapped self entries: a module may export (or keep internal) a public value that the
    // operator supplies by env name (e.g. ANALYTICS_FRONTEND_MEASUREMENT_ID with selfImportPath
    // "measurementId"). They become env readers exactly like imports; secrets never come this way.
    for (const entry of [...(thonnasConfig?.exports ?? []), ...(thonnasConfig?.internal ?? [])]) {
      const selfPath = entry?.selfImportPath ?? entry?.path;
      if (!entry?.name || !selfPath || envVars.some((ev) => ev.name === entry.name)) continue;
      const defaultValue = this.getDefaultForImport({ path: selfPath }, thonnasConfig) ?? entry.default;
      envVars.push({
        name: entry.name,
        path: selfPath,
        fieldName: this.fieldNameFromImportPath(selfPath),
        type: this.inferType(defaultValue, this.fieldNameFromImportPath(selfPath)),
        default: defaultValue,
      });
    }

    // Extract defaults from config.default, then overlay config.{env} if the module declares one
    // (e.g. tm-mqtt's useSSL: true for staging/production) -- previously only config.default was
    // ever read, so a module-declared per-env section was silently ignored no matter the build env.
    if (thonnasConfig?.config?.default) {
      Object.assign(defaults, thonnasConfig.config.default);
    }
    if (thonnasConfig?.config?.[thonnasEnv]) {
      Object.assign(defaults, thonnasConfig.config[thonnasEnv]);
    }

    if (envVars.length === 0 && Object.keys(defaults).length === 0) {
      return null;
    }

    const configKey = this.environmentKeyFromModuleName(moduleName);

    return {
      moduleName,
      configKey,
      envVars,
      defaults,
    };
  }

  /**
   * Derive environment key from module folder name (tm-user -> user).
   */
  environmentKeyFromModuleName(moduleName) {
    return moduleName
      .replace(/^tm-/, '')
      .replace(/-([a-z])/g, (_, char) => char.toUpperCase());
  }

  fieldNameFromImportPath(importPath) {
    if (!importPath) return 'value';

    const parts = String(importPath).split('.');
    return parts[parts.length - 1] || 'value';
  }

  /**
   * Get default value for an import from the config tree
   */
  getDefaultForImport(imp, thonnasConfig) {
    if (!imp.path || !thonnasConfig?.config?.default) {
      return undefined;
    }
    
    // Navigate the path in config.default
    const parts = imp.path.split('.');
    let value = thonnasConfig.config.default;
    for (const part of parts) {
      if (value && typeof value === 'object' && part in value) {
        value = value[part];
      } else {
        return undefined;
      }
    }
    return value;
  }

  /**
   * Infer TypeScript type from default value or field name
   */
  inferType(value, fieldName) {
    // If we have a value, infer from it
    if (value !== undefined && value !== null) {
      if (typeof value === 'number') return 'number';
      if (typeof value === 'boolean') return 'boolean';
      return 'string';
    }
    
    // Infer type from common field name patterns
    if (fieldName) {
      const lowerField = fieldName.toLowerCase();
      if (lowerField.includes('port') || lowerField.includes('timeout') || 
          lowerField.includes('interval') || lowerField.includes('size') ||
          lowerField.includes('count') || lowerField.includes('max')) {
        return 'number';
      }
      if (lowerField.includes('enabled') || lowerField.includes('ssl') || 
          lowerField.includes('secure') || lowerField.startsWith('is') ||
          lowerField.startsWith('use') || lowerField.startsWith('has')) {
        return 'boolean';
      }
    }
    
    return 'string';
  }

  /**
   * Generate module-configs.ts
   */
  async generateModuleConfigsFile(moduleConfigs) {
    const lines = [];

    // Header
    lines.push('/**');
    lines.push(' * GENERATED FILE - DO NOT EDIT MANUALLY');
    lines.push(' *');
    lines.push(' * This file is auto-generated by scripts/generate-module-configs.js');
    lines.push(` * Generated at: ${new Date().toISOString()}`);
    lines.push(' *');
    lines.push(' * Module configs are discovered from thonnas-config.json files in each module.');
    lines.push(' * Env vars are read from process.env at build time (via .env.{environment} files).');
    lines.push(' *');
    lines.push(' * To regenerate: npm run config:generate');
    lines.push(' */');
    lines.push('');

    // Env var reader helpers
    lines.push('type EnvMap = Record<string, string | undefined>;');
    lines.push('const env: EnvMap =');
    lines.push('  typeof process !== \'undefined\' && process.env ? process.env : {};');
    lines.push('');
    lines.push('function readEnv(name: string, fallback: string): string {');
    lines.push('  const value = env[name];');
    lines.push('  return value !== undefined && value !== null && value !== \'\' ? value : fallback;');
    lines.push('}');
    lines.push('');
    lines.push('function readNumberEnv(name: string, fallback: number): number {');
    lines.push('  const raw = readEnv(name, \'\');');
    lines.push('  if (raw === \'\') return fallback;');
    lines.push('  const parsed = Number(raw);');
    lines.push('  return Number.isFinite(parsed) ? parsed : fallback;');
    lines.push('}');
    lines.push('');
    lines.push('function readBooleanEnv(name: string, fallback: boolean): boolean {');
    lines.push('  const raw = readEnv(name, \'\');');
    lines.push('  if (raw === \'\') return fallback;');
    lines.push('  if (/^(true|1)$/i.test(raw)) return true;');
    lines.push('  if (/^(false|0)$/i.test(raw)) return false;');
    lines.push('  return fallback;');
    lines.push('}');
    lines.push('');

    // Generate config for each module
    for (const moduleConfig of moduleConfigs) {
      lines.push(`/**`);
      lines.push(` * ${this.formatModuleName(moduleConfig.moduleName)} Module Configuration`);
      lines.push(` * Source: src/app/modules/${moduleConfig.moduleName}/thonnas-config.json`);
      lines.push(` */`);
      lines.push(`const ${moduleConfig.configKey}Config = {`);
      lines.push(`  ${moduleConfig.configKey}: {`);

      // Generate env var readers (bake in values if present in current environment)
      for (const envVar of moduleConfig.envVars) {
        const fieldName = envVar.fieldName ?? this.fieldNameFromImportPath(envVar.path);
        const defaultStr = this.serializeDefault(envVar.default, envVar.type);
        const envVarName = envVar.name;
        
        // Check if env var is available at generation time - if so, bake it in
        const currentEnvValue = process.env[envVarName];
        
        if (currentEnvValue !== undefined && currentEnvValue !== '') {
          // Bake in the current value directly (works in browser without process.env)
          if (envVar.type === 'number') {
            const numVal = Number(currentEnvValue);
            lines.push(`    ${fieldName}: ${Number.isFinite(numVal) ? numVal : defaultStr},`);
          } else if (envVar.type === 'boolean') {
            const boolVal = /^(true|1)$/i.test(currentEnvValue);
            lines.push(`    ${fieldName}: ${boolVal},`);
          } else {
            lines.push(`    ${fieldName}: '${currentEnvValue.replace(/'/g, "\\'")}',`);
          }
        } else {
          // Fall back to runtime reading (for Node.js environments like SSR)
          if (envVar.type === 'number') {
            lines.push(`    ${fieldName}: readNumberEnv('${envVarName}', ${defaultStr}),`);
          } else if (envVar.type === 'boolean') {
            lines.push(`    ${fieldName}: readBooleanEnv('${envVarName}', ${defaultStr}),`);
          } else {
            lines.push(`    ${fieldName}: readEnv('${envVarName}', ${defaultStr}),`);
          }
        }
      }

      // Add static defaults that aren't env vars
      for (const [key, value] of Object.entries(moduleConfig.defaults)) {
        // Skip if already handled by an env var
        const alreadyHandled = moduleConfig.envVars.some(ev => ev.fieldName === key);
        if (!alreadyHandled) {
          lines.push(`    ${key}: ${this.serializeValue(value)},`);
        }
      }

      lines.push(`  },`);
      lines.push(`};`);
      lines.push('');
    }

    // Export aggregated configs
    lines.push('/**');
    lines.push(' * Aggregated Module Configurations');
    lines.push(' */');
    lines.push('export const moduleConfigs = {');
    for (const moduleConfig of moduleConfigs) {
      lines.push(`  ...${moduleConfig.configKey}Config,`);
    }
    lines.push('} as const;');
    lines.push('');

    await fs.writeFile(this.outputPath, lines.join('\n'), 'utf8');
  }

  /**
   * Generate module-configs.types.ts
   */
  async generateModuleTypesFile(moduleConfigs) {
    const lines = [];

    // Header
    lines.push('/**');
    lines.push(' * GENERATED FILE - DO NOT EDIT MANUALLY');
    lines.push(' *');
    lines.push(' * This file is auto-generated by scripts/generate-module-configs.js');
    lines.push(` * Generated at: ${new Date().toISOString()}`);
    lines.push(' *');
    lines.push(' * Type definitions for module configurations.');
    lines.push(' *');
    lines.push(' * To regenerate: npm run config:generate');
    lines.push(' */');
    lines.push('');

    // Generate interface for each module
    for (const moduleConfig of moduleConfigs) {
      const interfaceName = `${this.capitalize(moduleConfig.configKey)}ModuleConfig`;
      lines.push(`/**`);
      lines.push(` * ${this.formatModuleName(moduleConfig.moduleName)} Module Config Type`);
      lines.push(` */`);
      lines.push(`export interface ${interfaceName} {`);
      lines.push(`  ${moduleConfig.configKey}: {`);

      // Generate field types
      for (const envVar of moduleConfig.envVars) {
        const fieldName = envVar.fieldName ?? this.fieldNameFromImportPath(envVar.path);
        lines.push(`    ${fieldName}: ${envVar.type};`);
      }

      // Add static defaults
      for (const [key, value] of Object.entries(moduleConfig.defaults)) {
        const alreadyHandled = moduleConfig.envVars.some(ev => ev.fieldName === key);
        if (!alreadyHandled) {
          const type = this.inferType(value, key);
          lines.push(`    ${key}: ${type};`);
        }
      }

      lines.push(`  };`);
      lines.push(`}`);
      lines.push('');
    }

    // Export aggregated type
    lines.push('/**');
    lines.push(' * Aggregated Module Configuration Types');
    lines.push(' */');
    lines.push('export type ModuleConfigTypes =');
    const typeNames = moduleConfigs.map(mc => `${this.capitalize(mc.configKey)}ModuleConfig`);
    if (typeNames.length > 0) {
      lines.push(`  ${typeNames.join(' &\n  ')};`);
    } else {
      lines.push('  Record<string, never>;');
    }
    lines.push('');

    await fs.writeFile(this.typesOutputPath, lines.join('\n'), 'utf8');
  }

  formatModuleName(name) {
    // "tm-auth" -> "Auth"
    return name
      .replace(/^tm-/, '')
      .split('-')
      .map(part => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');
  }

  capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  serializeDefault(value, type) {
    if (value === undefined || value === null) {
      if (type === 'number') return '0';
      if (type === 'boolean') return 'false';
      return "''";
    }
    if (typeof value === 'string') return `'${value}'`;
    return String(value);
  }

  serializeValue(value) {
    if (typeof value === 'string') return `'${value}'`;
    if (typeof value === 'object') {
      return JSON.stringify(value, null, 2).replace(/\n/g, '\n    ');
    }
    return String(value);
  }
}

// Main entry point
const scriptDir = __dirname;
const generator = new ModuleConfigGenerator(scriptDir);

module.exports = { ModuleConfigGenerator };

if (require.main === module) {
  generator.generate().catch((err) => {
    console.error('❌ Generation failed:', err);
    process.exit(1);
  });
}



