/**
 * ConfigManager nested preference methods unit tests
 */

import { ConfigManager } from '../config-manager';
import * as fs from 'fs-extra';

jest.mock('fs-extra');

const mockedFs = fs as jest.Mocked<typeof fs> & {
  pathExists: jest.MockedFunction<(path: string) => Promise<boolean>>;
  readFile: jest.MockedFunction<(path: string, encoding: string) => Promise<string>>;
  writeFile: jest.MockedFunction<(path: string, data: string, encoding: string) => Promise<void>>;
  ensureDir: jest.MockedFunction<(path: string) => Promise<void>>;
};

describe('ConfigManager nested preferences', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    ConfigManager.clearCache();
  });

  describe('getNestedPreference', () => {
    it('should read shallow keys (single-level)', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify({ mode: 'workspace' }));

      const value = await ConfigManager.getNestedPreference('mode');
      expect(value).toBe('workspace');
    });

    it('should read deep keys (two levels)', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify({
        ai: { providers: { default: 'cursor' } },
      }));

      const value = await ConfigManager.getNestedPreference('ai.providers');
      expect(value).toEqual({ default: 'cursor' });
    });

    it('should read triple-deep keys', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify({
        ai: { providers: { module_removal: 'ollama-codellama:7b' } },
      }));

      const value = await ConfigManager.getNestedPreference('ai.providers.module_removal');
      expect(value).toBe('ollama-codellama:7b');
    });

    it('should return undefined for missing intermediate', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      const value = await ConfigManager.getNestedPreference('ai.providers.nonexistent');
      expect(value).toBeUndefined();
    });

    it('should return undefined when traversing through non-object', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify({ mode: 'project' }));

      const value = await ConfigManager.getNestedPreference('mode.sub.key');
      expect(value).toBeUndefined();
    });
  });

  describe('setNestedPreference', () => {
    beforeEach(() => {
      mockedFs.ensureDir.mockResolvedValue(undefined);
      mockedFs.writeFile.mockResolvedValue(undefined);
    });

    it('should set shallow key', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      await ConfigManager.setNestedPreference('mode', 'workspace');

      const writeCall = mockedFs.writeFile.mock.calls[0][1] as string;
      const saved = JSON.parse(writeCall);
      expect(saved.mode).toBe('workspace');
    });

    it('should create intermediate objects for deep keys', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      await ConfigManager.setNestedPreference('ai.providers.module_removal', 'ollama-deepseek-r1:8b');

      const writeCall = mockedFs.writeFile.mock.calls[0][1] as string;
      const saved = JSON.parse(writeCall);
      expect(saved.ai).toBeDefined();
      expect(saved.ai.providers).toBeDefined();
      expect(saved.ai.providers.module_removal).toBe('ollama-deepseek-r1:8b');
    });

    it('should preserve existing nested values when adding siblings', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify({
        ai: { providers: { default: 'cursor' } },
      }));

      await ConfigManager.setNestedPreference('ai.providers.module_removal', 'ollama-codellama:7b');

      const writeCall = mockedFs.writeFile.mock.calls[0][1] as string;
      const saved = JSON.parse(writeCall);
      expect(saved.ai.providers.default).toBe('cursor');
      expect(saved.ai.providers.module_removal).toBe('ollama-codellama:7b');
    });

    it('should throw on empty key', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      await expect(ConfigManager.setNestedPreference('', 'value')).rejects.toThrow('empty key');
    });

    it('should invalidate cache after set', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      // First call loads defaults (caches)
      await ConfigManager.loadPreferences();
      expect(mockedFs.pathExists).toHaveBeenCalledTimes(1);

      // setNestedPreference calls savePreferences which updates cache
      await ConfigManager.setNestedPreference('mode', 'workspace');

      // After set, cache should reflect the new value
      const mode = await ConfigManager.getNestedPreference('mode');
      expect(mode).toBe('workspace');
    });
  });
});

