/**
 * thonnas pref command unit tests
 */

import { ConfigManager } from '../../../lib/config-manager';
import * as fs from 'fs-extra';

jest.mock('fs-extra');

const mockedFs = fs as jest.Mocked<typeof fs> & {
  pathExists: jest.MockedFunction<(path: string) => Promise<boolean>>;
  readFile: jest.MockedFunction<(path: string, encoding: string) => Promise<string>>;
  writeFile: jest.MockedFunction<(path: string, data: string, encoding: string) => Promise<void>>;
  ensureDir: jest.MockedFunction<(path: string) => Promise<void>>;
};

describe('thonnas pref command', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    ConfigManager.clearCache();
  });

  describe('pref get mode', () => {
    it('should return default mode (project) when not configured', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      const value = await ConfigManager.getNestedPreference('mode');
      expect(value).toBe('project');
    });

    it('should return workspace when preferences set mode to workspace', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify({ mode: 'workspace' }));

      const value = await ConfigManager.getNestedPreference('mode');
      expect(value).toBe('workspace');
    });
  });

  describe('pref set mode workspace', () => {
    it('should persist mode=workspace to preferences', async () => {
      mockedFs.pathExists.mockResolvedValue(false);
      mockedFs.ensureDir.mockResolvedValue(undefined);
      mockedFs.writeFile.mockResolvedValue(undefined);

      await ConfigManager.setNestedPreference('mode', 'workspace');

      const writeCall = mockedFs.writeFile.mock.calls[0][1] as string;
      const saved = JSON.parse(writeCall);
      expect(saved.mode).toBe('workspace');
    });
  });

  describe('pref get ai.providers.module_removal', () => {
    it('should return nested provider value', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify({
        ai: { providers: { module_removal: 'ollama-deepseek-r1:8b' } },
      }));

      const value = await ConfigManager.getNestedPreference('ai.providers.module_removal');
      expect(value).toBe('ollama-deepseek-r1:8b');
    });
  });

  describe('pref set ai.providers.module_removal', () => {
    it('should store nested provider value and create intermediates', async () => {
      mockedFs.pathExists.mockResolvedValue(false);
      mockedFs.ensureDir.mockResolvedValue(undefined);
      mockedFs.writeFile.mockResolvedValue(undefined);

      await ConfigManager.setNestedPreference('ai.providers.module_removal', 'ollama-deepseek-r1:8b');

      const writeCall = mockedFs.writeFile.mock.calls[0][1] as string;
      const saved = JSON.parse(writeCall);
      expect(saved.ai.providers.module_removal).toBe('ollama-deepseek-r1:8b');
    });
  });

  describe('pref get ai.providers', () => {
    it('should return full providers object', async () => {
      const providers = { default: 'cursor', module_removal: 'ollama-codellama:7b' };
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(JSON.stringify({
        ai: { providers },
      }));

      const value = await ConfigManager.getNestedPreference('ai.providers');
      expect(value).toEqual(providers);
    });
  });

  describe('pref get <nonexistent>', () => {
    it('should return undefined for non-existent key', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      const value = await ConfigManager.getNestedPreference('nonexistent.deep.key');
      expect(value).toBeUndefined();
    });
  });
});

