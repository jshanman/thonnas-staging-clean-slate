/**
 * Package Source Configuration
 *
 * Determines where packages are loaded from:
 * - Local mock registry (.thonnas/packages/mocks/) for testing
 * - Remote marketplace registry (from preferences, .env, or env) for production
 *
 * Configuration priority for registry URL:
 * 1. process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL
 * 2. CLI_NODE_THONNAS_CLI_REGISTRY_URL from .env.{THONNAS_ENV} or .env.development (from config resolve)
 * 3. registry_url from project/preferences/thonnas-cli.json (same URL thonnas init wrote)
 * 4. Default: DEFAULT_REGISTRY_URL from generated default-preferences (build-time per THONNAS_ENV)
 *
 * For `thonnas publish`, use {@link resolveRegistryUrlForPublish} so env overrides preferences.
 */

import * as path from 'path';
import * as fs from 'fs-extra';
import { Logger } from './logger';
import { DEFAULT_REGISTRY_URL } from '../generated/default-preferences.generated';
import { findThonnasProjectRoot } from './thonnas-project-root';

const PREFERENCES_FILE = 'thonnas-cli.json';

// @intent Find project root by walking up for project/preferences/thonnas-cli.json (same layout thonnas init creates)
function findProjectRootForPreferences(startDir: string): string | null {
  let current = path.resolve(startDir);
  while (true) {
    const prefsPath = path.join(current, 'project', 'preferences', PREFERENCES_FILE);
    if (fs.pathExistsSync(prefsPath)) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

// @intent Read registry_url from project/preferences/thonnas-cli.json if present
function loadRegistryUrlFromPreferences(cwd: string): string | null {
  const root = findProjectRootForPreferences(cwd);
  if (!root) return null;
  const prefsPath = path.join(root, 'project', 'preferences', PREFERENCES_FILE);
  try {
    if (!fs.pathExistsSync(prefsPath)) return null;
    const content = fs.readFileSync(prefsPath, 'utf8');
    const prefs = JSON.parse(content) as { registry_url?: string };
    if (typeof prefs?.registry_url === 'string' && prefs.registry_url.trim()) {
      return prefs.registry_url.trim();
    }
  } catch {
    // ignore parse/read errors
  }
  return null;
}

// @intent Strip trailing slashes for stable registry base URLs
function normalizeRegistryBase(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * Resolve marketplace base URL for `thonnas publish` / login-style flows.
 * Env overrides project/preferences (unlike PackageSourceConfigManager load order for legacy install).
 *
 * Priority: cliOverride → CLI_NODE_THONNAS_CLI_REGISTRY_URL → THONNAS_REGISTRY_URL → same keys in
 * .env.{THONNAS_ENV} under project root → registry_url in project/preferences/thonnas-cli.json → default.
 */
export function resolveRegistryUrlForPublish(options: {
  cwd?: string;
  cliOverride?: string;
}): string {
  const cwd = options.cwd ?? process.cwd();
  if (options.cliOverride?.trim()) {
    return normalizeRegistryBase(options.cliOverride);
  }
  const envName = process.env.THONNAS_ENV || 'development';
  const projectRoot = findThonnasProjectRoot(cwd);
  const resolvedEnv = loadResolvedEnvFile(projectRoot, envName);
  const fromProcessOrFile =
    process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL ||
    process.env.THONNAS_REGISTRY_URL ||
    resolvedEnv.CLI_NODE_THONNAS_CLI_REGISTRY_URL ||
    resolvedEnv.THONNAS_REGISTRY_URL;
  if (fromProcessOrFile?.trim()) {
    return normalizeRegistryBase(fromProcessOrFile);
  }
  const fromPrefs = loadRegistryUrlFromPreferences(cwd);
  if (fromPrefs?.trim()) {
    return normalizeRegistryBase(fromPrefs);
  }
  return normalizeRegistryBase(DEFAULT_REGISTRY_URL);
}

// @intent Load KEY=VALUE from .env.{env} in dir (written by thonnas config resolve)
function loadResolvedEnvFile(dir: string, envName: string): Record<string, string> {
  const filePath = path.join(dir, `.env.${envName}`);
  try {
    if (!fs.pathExistsSync(filePath)) return {};
    const content = fs.readFileSync(filePath, 'utf8');
    const out: Record<string, string> = {};
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (match) {
        let val = match[2].trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
          val = val.slice(1, -1);
        out[match[1]] = val;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export type PackageSource = 'local' | 'remote';

export interface PackageSourceConfig {
  source: PackageSource;
  registryUrl?: string;
  localRegistryPath?: string;
}

export class PackageSourceConfigManager {
  private static instance: PackageSourceConfigManager;
  private config: PackageSourceConfig;

  private constructor() {
    // @intent Initialize with default configuration
    this.config = this.loadConfiguration();
  }

  /**
   * Get singleton instance
   */
  static getInstance(): PackageSourceConfigManager {
    if (!PackageSourceConfigManager.instance) {
      PackageSourceConfigManager.instance = new PackageSourceConfigManager();
    }
    return PackageSourceConfigManager.instance;
  }

  /**
   * Load configuration from environment, .env.{env} (from config resolve), and defaults
   */
  private loadConfiguration(): PackageSourceConfig {
    const useLocalEnv = process.env.THONNAS_USE_LOCAL_PACKAGES;
    const envName = process.env.THONNAS_ENV || 'development';
    const resolvedEnv = loadResolvedEnvFile(process.cwd(), envName);
    const registryUrl =
      process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL ||
      resolvedEnv.CLI_NODE_THONNAS_CLI_REGISTRY_URL ||
      loadRegistryUrlFromPreferences(process.cwd()) ||
      DEFAULT_REGISTRY_URL;

    if (useLocalEnv) {
      // @intent Support both boolean and path string
      const localPath = useLocalEnv === 'true' 
        ? '.thonnas/packages/mocks/@thonnas' 
        : useLocalEnv;
      
      Logger.debug(`Package source: LOCAL (from environment variable, path: ${localPath})`);
      return {
        source: 'local',
        localRegistryPath: localPath,
      };
    }

    Logger.debug(`Package source: REMOTE (${registryUrl})`);
    return {
      source: 'remote',
      registryUrl,
    };
  }

  /**
   * Get current configuration
   */
  getConfig(): PackageSourceConfig {
    return { ...this.config };
  }

  /**
   * Override configuration (for command-line flags)
   * @param overrides Configuration overrides
   */
  setConfig(overrides: Partial<PackageSourceConfig>): void {
    this.config = { ...this.config, ...overrides };
    
    Logger.debug(`Package source updated: ${this.config.source.toUpperCase()}`);
    if (this.config.source === 'remote' && this.config.registryUrl) {
      Logger.debug(`Registry URL: ${this.config.registryUrl}`);
    }
  }

  /**
   * Force local package source (for testing)
   */
  useLocalPackages(localPath?: string): void {
    this.config = {
      source: 'local',
      localRegistryPath: localPath || '.thonnas/packages/mocks/@thonnas',
    };
    Logger.debug('Package source: LOCAL (forced)');
  }

  /**
   * Force remote package source (marketplace registry)
   */
  useRemoteRegistry(registryUrl?: string): void {
    this.config = {
      source: 'remote',
      registryUrl: registryUrl || DEFAULT_REGISTRY_URL,
    };
    Logger.debug(`Package source: REMOTE (${this.config.registryUrl})`);
  }

  /**
   * Reset to default configuration
   */
  reset(): void {
    this.config = this.loadConfiguration();
  }

  /**
   * Check if using local packages
   */
  isLocal(): boolean {
    return this.config.source === 'local';
  }

  /**
   * Check if using remote registry
   */
  isRemote(): boolean {
    return this.config.source === 'remote';
  }

  /**
   * Get registry URL (for remote source — marketplace)
   */
  getRegistryUrl(): string {
    if (this.config.source === 'remote' && this.config.registryUrl) {
      return this.config.registryUrl;
    }
    return DEFAULT_REGISTRY_URL;
  }

  /**
   * Get local registry path (for local source)
   */
  getLocalRegistryPath(): string {
    if (this.config.source === 'local' && this.config.localRegistryPath) {
      return this.config.localRegistryPath;
    }
    return '.thonnas/packages/mocks/@thonnas';
  }
}

/**
 * Helper function to get package source configuration
 */
export function getPackageSourceConfig(): PackageSourceConfig {
  return PackageSourceConfigManager.getInstance().getConfig();
}

/**
 * Helper function to check if using local packages
 */
export function isUsingLocalPackages(): boolean {
  return PackageSourceConfigManager.getInstance().isLocal();
}

/**
 * Helper function to check if using remote registry
 */
export function isUsingRemoteRegistry(): boolean {
  return PackageSourceConfigManager.getInstance().isRemote();
}


