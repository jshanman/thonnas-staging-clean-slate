/**
 * Config Manager unit tests
 */

import { ConfigManager } from '../config-manager';
import { UserPreferences } from '../types';
import * as fs from 'fs-extra';
import * as path from 'path';

// Mock fs-extra
jest.mock('fs-extra');

// Use cwd as project root so path assertions (mockConfigDir under cwd) hold
jest.mock('../thonnas-project-root', () => ({ findThonnasProjectRoot: (dir: string) => dir }));

const mockedFs = fs as jest.Mocked<typeof fs> & {
  pathExists: jest.MockedFunction<(path: string) => Promise<boolean>>;
  readFile: jest.MockedFunction<(path: string, encoding: string) => Promise<string>>;
  writeFile: jest.MockedFunction<(path: string, data: string, encoding: string) => Promise<void>>;
  ensureDir: jest.MockedFunction<(path: string) => Promise<void>>;
};

describe('ConfigManager', () => {
  const mockConfigDir = path.join(process.cwd(), 'project', 'preferences');
  const mockConfigFile = path.join(mockConfigDir, 'thonnas-cli.json');

  beforeEach(() => {
    jest.clearAllMocks();
    ConfigManager.clearCache();
  });

  describe('loadPreferences', () => {
    it('should return default preferences when file does not exist', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      const prefs = await ConfigManager.loadPreferences();

      // registry_url comes from default-preferences.generated.ts (thonnas-config per THONNAS_ENV at build time)
      expect(prefs.registry_url).toBeDefined();
      expect(typeof prefs.registry_url).toBe('string');
      expect(prefs.registry_url!.length).toBeGreaterThan(0);
      expect(prefs).toMatchObject({
        lifecycle_stage: 'dev',
        data_migration_strategy: 'manual-review',
        breaking_changes_policy: 'review',
        prompter_type: 'tech',
        default_selections: {},
        mode: 'project',
        componentsDir: './components',
        auto_update_check: true,
        telemetry_enabled: false,
      });
    });

    it('should load preferences from file when it exists', async () => {
      const savedPrefs: UserPreferences = {
        lifecycle_stage: 'production',
        default_ai_provider_lib: 'ai-provider-cursor',
        anthropic_api_key: 'test-key',
      };

      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify(savedPrefs));

      const prefs = await ConfigManager.loadPreferences();

      expect(prefs.lifecycle_stage).toBe('production');
      expect(prefs.default_ai_provider_lib).toBe('ai-provider-cursor');
      expect(prefs.anthropic_api_key).toBe('test-key');
    });

    it('should merge loaded preferences with defaults', async () => {
      const savedPrefs: Partial<UserPreferences> = {
        lifecycle_stage: 'beta',
      };

      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify(savedPrefs));

      const prefs = await ConfigManager.loadPreferences();

      expect(prefs.lifecycle_stage).toBe('beta');
      expect(prefs.default_ai_provider_lib).toBeUndefined(); // Not in defaults
      expect(prefs.prompter_type).toBe('tech'); // Default value
    });

    it('should cache preferences after loading', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      await ConfigManager.loadPreferences();
      await ConfigManager.loadPreferences();

      // Should only check path once due to caching
      expect(mockedFs.pathExists).toHaveBeenCalledTimes(1);
    });

    it('should return defaults on JSON parse error', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue('invalid json{');

      const prefs = await ConfigManager.loadPreferences();

      expect(prefs.lifecycle_stage).toBe('dev');
      expect(prefs.mode).toBe('project');
    });

    it('should return defaults on file read error', async () => {
      mockedFs.pathExists.mockRejectedValue(new Error('Permission denied'));

      const prefs = await ConfigManager.loadPreferences();

      expect(prefs.lifecycle_stage).toBe('dev');
    });
  });

  describe('savePreferences', () => {
    it('should create project/preferences directory if it does not exist', async () => {
      const prefs: UserPreferences = {
        lifecycle_stage: 'production',
        default_ai_provider_lib: 'ai-provider-cursor',
      };

      mockedFs.ensureDir.mockResolvedValue(undefined);
      mockedFs.writeFile.mockResolvedValue(undefined);

      await ConfigManager.savePreferences(prefs);

      expect(mockedFs.ensureDir).toHaveBeenCalledWith(mockConfigDir);
    });

    it('should write preferences to file', async () => {
      const prefs: UserPreferences = {
        lifecycle_stage: 'beta',
        default_ai_provider_lib: 'ai-provider-ollama',
        openai_api_key: 'test-key',
      };

      mockedFs.ensureDir.mockResolvedValue(undefined);
      mockedFs.writeFile.mockResolvedValue(undefined);

      await ConfigManager.savePreferences(prefs);

      expect(mockedFs.writeFile).toHaveBeenCalledWith(
        mockConfigFile,
        expect.stringContaining('"lifecycle_stage": "beta"'),
        'utf-8'
      );
    });

    it('should not write legacy registry_auth_token to preferences file', async () => {
      const prefs: UserPreferences = {
        lifecycle_stage: 'beta',
        registry_auth_token: 'secret-token',
      };

      mockedFs.ensureDir.mockResolvedValue(undefined);
      mockedFs.writeFile.mockResolvedValue(undefined);

      await ConfigManager.savePreferences(prefs);

      const writeCall = mockedFs.writeFile.mock.calls[0][1] as string;
      const saved = JSON.parse(writeCall);

      expect(saved.registry_auth_token).toBeUndefined();
    });

    it('should update cache after saving', async () => {
      const prefs: UserPreferences = {
        lifecycle_stage: 'production',
      };

      mockedFs.ensureDir.mockResolvedValue(undefined);
      mockedFs.writeFile.mockResolvedValue(undefined);
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify(prefs));

      await ConfigManager.savePreferences(prefs);
      
      // Load again - should use cache
      await ConfigManager.loadPreferences();

      expect(mockedFs.pathExists).not.toHaveBeenCalled();
    });

    it('should throw error on write failure', async () => {
      const prefs: UserPreferences = { lifecycle_stage: 'dev' };

      mockedFs.ensureDir.mockResolvedValue(undefined as any);
      mockedFs.writeFile.mockRejectedValue(new Error('Disk full'));

      await expect(ConfigManager.savePreferences(prefs)).rejects.toThrow('Disk full');
    });
  });

  describe('updatePreferences', () => {
    it('should update specific preference values', async () => {
      mockedFs.pathExists.mockResolvedValue(false);
      mockedFs.ensureDir.mockResolvedValue(undefined);
      mockedFs.writeFile.mockResolvedValue(undefined);

      await ConfigManager.updatePreferences({ lifecycle_stage: 'production' });

      expect(mockedFs.writeFile).toHaveBeenCalledWith(
        mockConfigFile,
        expect.stringContaining('"lifecycle_stage": "production"'),
        'utf-8'
      );
    });

    it('should preserve existing values when updating', async () => {
      const existing: UserPreferences = {
        lifecycle_stage: 'beta',
        default_ai_provider_lib: 'ai-provider-cursor',
        anthropic_api_key: 'existing-key',
      };

      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify(existing));
      mockedFs.ensureDir.mockResolvedValue(undefined);
      mockedFs.writeFile.mockResolvedValue(undefined);

      await ConfigManager.updatePreferences({ lifecycle_stage: 'production' });

      const writeCall = mockedFs.writeFile.mock.calls[0][1] as string;
      const saved = JSON.parse(writeCall);

      expect(saved.lifecycle_stage).toBe('production');
      expect(saved.default_ai_provider_lib).toBe('ai-provider-cursor');
      expect(saved.anthropic_api_key).toBe('existing-key');
    });
  });

  describe('getPreference', () => {
    it('should get specific preference value', async () => {
      const prefs: UserPreferences = {
        lifecycle_stage: 'production',
        default_ai_provider_lib: 'ai-provider-ollama',
      };

      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify(prefs));

      const value = await ConfigManager.getPreference('lifecycle_stage');

      expect(value).toBe('production');
    });

    it('should return undefined for unset preference', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      const value = await ConfigManager.getPreference('anthropic_api_key');

      expect(value).toBeUndefined();
    });
  });

  describe('removeLegacyRegistryAuthToken', () => {
    it('should remove legacy registry_auth_token when present', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify({
        mode: 'project',
        registry_auth_token: 'secret-token',
      }));
      mockedFs.ensureDir.mockResolvedValue(undefined);
      mockedFs.writeFile.mockResolvedValue(undefined);

      const didRemove = await ConfigManager.removeLegacyRegistryAuthToken();

      expect(didRemove).toBe(true);
      const writeCall = mockedFs.writeFile.mock.calls[0][1] as string;
      const saved = JSON.parse(writeCall);
      expect(saved.registry_auth_token).toBeUndefined();
      expect(saved.mode).toBe('project');
    });

    it('should not rewrite preferences when no legacy token exists', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify({ mode: 'project' }));

      const didRemove = await ConfigManager.removeLegacyRegistryAuthToken();

      expect(didRemove).toBe(false);
      expect(mockedFs.writeFile).not.toHaveBeenCalled();
    });
  });

  describe('setPreference', () => {
    it('should set specific preference value', async () => {
      mockedFs.pathExists.mockResolvedValue(false);
      mockedFs.ensureDir.mockResolvedValue(undefined);
      mockedFs.writeFile.mockResolvedValue(undefined);

      await ConfigManager.setPreference('default_ai_provider_lib', 'ai-provider-cursor');

      const writeCall = mockedFs.writeFile.mock.calls[0][1] as string;
      const saved = JSON.parse(writeCall);

      expect(saved.default_ai_provider_lib).toBe('ai-provider-cursor');
    });
  });

  describe('isInitialized', () => {
    it('should return true when project/preferences/thonnas-cli.json exists', async () => {
      mockedFs.pathExists.mockResolvedValue(true);

      const initialized = await ConfigManager.isInitialized();

      expect(initialized).toBe(true);
      expect(mockedFs.pathExists).toHaveBeenCalledWith(mockConfigFile);
    });

    it('should return false when preferences file does not exist', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      const initialized = await ConfigManager.isInitialized();

      expect(initialized).toBe(false);
    });
  });

  describe('path getters', () => {
    it('should return config directory path', () => {
      expect(ConfigManager.getConfigDir()).toBe(mockConfigDir);
    });

    it('should return config file path', () => {
      expect(ConfigManager.getConfigFile()).toBe(mockConfigFile);
    });
  });
});


