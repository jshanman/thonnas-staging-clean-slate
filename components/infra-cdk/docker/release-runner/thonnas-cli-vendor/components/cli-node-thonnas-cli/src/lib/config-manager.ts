/**
 * Configuration manager for user preferences
 * Preferences and .thonnas state are always under the thonnas project root (traverse up from cwd).
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { UserPreferences } from './types';
import { Logger } from './logger';
import { findThonnasProjectRoot } from './thonnas-project-root';
import { DEFAULT_REGISTRY_URL } from '../generated/default-preferences.generated';

class ConfigManagerClass {
  private cachedPreferences: UserPreferences | null = null;

  /**
   * Get the directory containing thonnas-cli preferences (project/preferences).
   * Uses thonnas project root (traverse up from cwd so running from components/compA
   * still uses {project-root}).
   */
  private getConfigDirPath(): string {
    const projectRoot = findThonnasProjectRoot(process.cwd());
    return path.join(projectRoot, 'project', 'preferences');
  }

  /** CLI preferences filename: thonnas-cli.json (in project/preferences/) */
  private static readonly PREFERENCES_FILE = 'thonnas-cli.json';

  /**
   * Get the config file path (project/preferences/thonnas-cli.json under project root)
   */
  private getConfigFilePath(): string {
    return path.join(this.getConfigDirPath(), ConfigManagerClass.PREFERENCES_FILE);
  }

  /**
   * Get default preferences (used when creating project/preferences/thonnas-cli.json on thonnas init).
   * registry_url comes from default-preferences.generated.ts (built from thonnas-config.json per THONNAS_ENV).
   */
  // @intent Use build-time generated default registry so init matches deployed env (beta vs production)
  private getDefaultPreferences(): UserPreferences {
    return {
      lifecycle_stage: 'dev',
      data_migration_strategy: 'manual-review',
      breaking_changes_policy: 'review',
      prompter_type: 'tech',
      default_selections: {},
      mode: 'project',
      componentsDir: './components',
      registry_url: DEFAULT_REGISTRY_URL,
      auto_update_check: true,
      telemetry_enabled: false,
    };
  }

  // @intent Remove legacy secrets so preferences never expose auth tokens
  private sanitizePreferences(preferences: UserPreferences): UserPreferences {
    const { registry_auth_token: _legacyRegistryAuthToken, ...safePreferences } = preferences;
    return safePreferences;
  }

  /**
   * Load user preferences from disk
   * Creates default preferences if file doesn't exist
   */
  async loadPreferences(): Promise<UserPreferences> {
    // Return cached if available
    if (this.cachedPreferences) {
      return this.cachedPreferences;
    }

    try {
      const configFile = this.getConfigFilePath();
      
      // Check if file exists
      if (await fs.pathExists(configFile)) {
        Logger.debug(`Loading preferences from: ${configFile}`);
        
        const content = await fs.readFile(configFile, 'utf-8');
        const preferences = JSON.parse(content) as UserPreferences;
        
        // Validate and merge with defaults
        this.cachedPreferences = this.sanitizePreferences({
          ...this.getDefaultPreferences(),
          ...preferences,
        });
        
        return this.cachedPreferences;
      } else {
        Logger.debug('Preferences file not found, using defaults');
        
        // Return defaults (don't create file yet)
        this.cachedPreferences = this.getDefaultPreferences();
        return this.cachedPreferences;
      }
    } catch (error) {
      Logger.warn(`Failed to load preferences: ${(error as Error).message}`);
      Logger.debug('Using default preferences');
      
      // Return defaults on error
      this.cachedPreferences = this.getDefaultPreferences();
      return this.cachedPreferences;
    }
  }

  /**
   * Save user preferences to disk
   */
  async savePreferences(preferences: UserPreferences): Promise<void> {
    try {
      const safePreferences = this.sanitizePreferences(preferences);
      const configDir = this.getConfigDirPath();
      const configFile = this.getConfigFilePath();
      
      // Ensure .thonnas directory exists
      await fs.ensureDir(configDir);
      
      // Write preferences file
      await fs.writeFile(
        configFile,
        JSON.stringify(safePreferences, null, 2) + '\n',
        'utf-8'
      );

      // Update cache
      this.cachedPreferences = safePreferences;
      
      Logger.debug(`Preferences saved to: ${configFile}`);
    } catch (error) {
      Logger.error(`Failed to save preferences: ${(error as Error).message}`);
      throw error;
    }
  }

  /**
   * Update specific preference values
   */
  async updatePreferences(updates: Partial<UserPreferences>): Promise<void> {
    const current = await this.loadPreferences();
    const updated = { ...current, ...updates };
    await this.savePreferences(updated);
  }

  /**
   * Get a specific preference value
   */
  async getPreference<K extends keyof UserPreferences>(
    key: K
  ): Promise<UserPreferences[K]> {
    const preferences = await this.loadPreferences();
    return preferences[key];
  }

  /**
   * Set a specific preference value
   */
  async setPreference<K extends keyof UserPreferences>(
    key: K,
    value: UserPreferences[K]
  ): Promise<void> {
    await this.updatePreferences({ [key]: value } as Partial<UserPreferences>);
  }

  /**
   * Get a preference value using dot-notation for nested keys.
   * Example: getNestedPreference('default_provider_inputs.ai-provider-ollama.base_url')
   */
  // @intent Support dot-notation reads for deeply nested preference keys
  async getNestedPreference(dotPath: string): Promise<unknown> {
    const preferences = await this.loadPreferences();
    const keys = dotPath.split('.');
    let current: unknown = preferences;
    for (const key of keys) {
      if (current === null || current === undefined || typeof current !== 'object') {
        return undefined;
      }
      current = (current as Record<string, unknown>)[key];
    }
    return current;
  }

  /**
   * Set a preference value using dot-notation for nested keys.
   * Creates intermediate objects as needed.
   * Example: setNestedPreference('default_provider_inputs.ai-provider-ollama.base_url', 'http://localhost:11434')
   */
  // @intent Support dot-notation writes, creating intermediate objects automatically
  async setNestedPreference(dotPath: string, value: unknown): Promise<void> {
    const preferences = await this.loadPreferences();
    const keys = dotPath.split('.');
    const lastKey = keys.pop();

    if (!lastKey) {
      throw new Error('Invalid preference path: empty key');
    }

    let current: Record<string, unknown> = preferences as Record<string, unknown>;
    for (const key of keys) {
      if (current[key] === undefined || current[key] === null || typeof current[key] !== 'object') {
        current[key] = {};
      }
      current = current[key] as Record<string, unknown>;
    }

    current[lastKey] = value;
    await this.savePreferences(preferences);
  }

  /**
   * Check if CLI preferences file exists (project/preferences/thonnas-cli.json)
   */
  async isInitialized(): Promise<boolean> {
    return fs.pathExists(this.getConfigFilePath());
  }

  /**
   * Get the config directory path
   */
  getConfigDir(): string {
    return this.getConfigDirPath();
  }

  /**
   * Get the config file path
   */
  getConfigFile(): string {
    return this.getConfigFilePath();
  }

  /**
   * Clear cached preferences (for testing)
   */
  clearCache(): void {
    this.cachedPreferences = null;
  }

  /**
   * Get project root directory (git top-level or cwd)
   */
  async getProjectRoot(): Promise<string> {
    try {
      const { execSync } = require('child_process');
      return execSync('git rev-parse --show-toplevel', {
        encoding: 'utf8',
        cwd: process.cwd(),
      }).trim();
    } catch {
      return process.cwd();
    }
  }

  // @intent Remove legacy registry auth token from committed preferences file
  async removeLegacyRegistryAuthToken(): Promise<boolean> {
    const configFile = this.getConfigFilePath();

    if (!(await fs.pathExists(configFile))) {
      return false;
    }

    const content = await fs.readFile(configFile, 'utf-8');
    const preferences = JSON.parse(content) as UserPreferences;

    if (!Object.prototype.hasOwnProperty.call(preferences, 'registry_auth_token')) {
      return false;
    }

    delete preferences.registry_auth_token;
    await this.savePreferences(preferences);
    return true;
  }
}

// Export singleton instance
export const ConfigManager = new ConfigManagerClass();


