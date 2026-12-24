/**
 * Package Source Configuration Tests
 * 
 * Tests configuration management for local vs remote package sources
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { DEFAULT_REGISTRY_URL } from '../../generated/default-preferences.generated';
import {
  PackageSourceConfigManager,
  getPackageSourceConfig,
  isUsingLocalPackages,
  resolveRegistryUrlForPublish,
} from '../package-source-config';

// @intent Dir with no project/preferences so default registry URL is used (avoids repo project/preferences)
function cwdWithNoPreferences(): string {
  return path.join(os.tmpdir(), 'thonnas-cli-no-prefs-' + Math.random().toString(36).slice(2));
}

describe('PackageSourceConfig', () => {
  let configManager: PackageSourceConfigManager;

  beforeEach(() => {
    // @intent Get singleton instance and reset to clean state
    configManager = PackageSourceConfigManager.getInstance();
    configManager.reset();
    
    // @intent Clear environment variables
    delete process.env.THONNAS_USE_LOCAL_PACKAGES;
    delete process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL;
    delete process.env.THONNAS_REGISTRY_URL;
  });

  afterEach(() => {
    jest.restoreAllMocks();
    // @intent Reset configuration after each test
    configManager.reset();
  });

  describe('Default Configuration', () => {
    it('should default to remote registry', () => {
      jest.spyOn(process, 'cwd').mockReturnValue(cwdWithNoPreferences());
      configManager.reset();
      const config = configManager.getConfig();
      
      expect(config.source).toBe('remote');
      expect(config.registryUrl).toBe(DEFAULT_REGISTRY_URL);
      expect(configManager.isRemote()).toBe(true);
      expect(configManager.isLocal()).toBe(false);
    });

    it('should use default registry URL', () => {
      jest.spyOn(process, 'cwd').mockReturnValue(cwdWithNoPreferences());
      configManager.reset();
      const registryUrl = configManager.getRegistryUrl();
      expect(registryUrl).toBe(DEFAULT_REGISTRY_URL);
    });

    it('should use registry_url from project/preferences/thonnas-cli.json when present and no env set', async () => {
      const tmpDir = path.join(os.tmpdir(), 'thonnas-prefs-test-' + Math.random().toString(36).slice(2));
      const prefsDir = path.join(tmpDir, 'project', 'preferences');
      await fs.ensureDir(prefsDir);
      await fs.writeJson(path.join(prefsDir, 'thonnas-cli.json'), {
        registry_url: 'http://beta.marketplace.thonnas-mvp.parfiamlabs.com',
      });
      try {
        jest.spyOn(process, 'cwd').mockReturnValue(tmpDir);
        configManager.reset();
        expect(configManager.getRegistryUrl()).toBe('http://beta.marketplace.thonnas-mvp.parfiamlabs.com');
      } finally {
        await fs.remove(tmpDir).catch(() => {});
      }
    });
  });

  describe('Environment Variable Configuration', () => {
    it('should use local packages when THONNAS_USE_LOCAL_PACKAGES=true', () => {
      process.env.THONNAS_USE_LOCAL_PACKAGES = 'true';
      configManager.reset(); // Reload config
      
      const config = configManager.getConfig();
      expect(config.source).toBe('local');
      expect(config.localRegistryPath).toBe('.thonnas/packages/mocks/@thonnas');
      expect(configManager.isLocal()).toBe(true);
    });

    it('should use custom local path from environment variable', () => {
      process.env.THONNAS_USE_LOCAL_PACKAGES = '/custom/path/@thonnas';
      configManager.reset();
      
      const config = configManager.getConfig();
      expect(config.source).toBe('local');
      expect(config.localRegistryPath).toBe('/custom/path/@thonnas');
      expect(configManager.getLocalRegistryPath()).toBe('/custom/path/@thonnas');
    });

    it('should use custom registry URL from component-prefixed env var', () => {
      process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL = 'https://custom-registry.com';
      configManager.reset();
      
      const config = configManager.getConfig();
      expect(config.source).toBe('remote');
      expect(config.registryUrl).toBe('https://custom-registry.com');
      expect(configManager.getRegistryUrl()).toBe('https://custom-registry.com');
    });

  });

  describe('Programmatic Configuration', () => {
    it('should force local packages with default path', () => {
      configManager.useLocalPackages();
      
      const config = configManager.getConfig();
      expect(config.source).toBe('local');
      expect(config.localRegistryPath).toBe('.thonnas/packages/mocks/@thonnas');
    });

    it('should force local packages with custom path', () => {
      configManager.useLocalPackages('/opt/packages/@thonnas');
      
      const config = configManager.getConfig();
      expect(config.source).toBe('local');
      expect(config.localRegistryPath).toBe('/opt/packages/@thonnas');
    });

    it('should force remote registry with default URL', () => {
      // Start with local
      configManager.useLocalPackages();
      expect(configManager.isLocal()).toBe(true);
      
      // Switch to remote
      configManager.useRemoteRegistry();
      
      const config = configManager.getConfig();
      expect(config.source).toBe('remote');
      expect(config.registryUrl).toBe(DEFAULT_REGISTRY_URL);
    });

    it('should force remote registry with custom URL', () => {
      configManager.useRemoteRegistry('https://registry.example.com');
      
      const config = configManager.getConfig();
      expect(config.source).toBe('remote');
      expect(config.registryUrl).toBe('https://registry.example.com');
    });

    it('should override configuration with setConfig', () => {
      configManager.setConfig({
        source: 'local',
        localRegistryPath: '/test/path',
      });
      
      const config = configManager.getConfig();
      expect(config.source).toBe('local');
      expect(config.localRegistryPath).toBe('/test/path');
    });
  });

  describe('Configuration Priority', () => {
    it('should prioritize programmatic config over environment', () => {
      // Set environment to remote
      process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL = 'https://env-registry.com';
      configManager.reset();
      
      // Override with programmatic local
      configManager.useLocalPackages();
      
      const config = configManager.getConfig();
      expect(config.source).toBe('local');
    });

    it('should allow switching between sources', () => {
      // Start with local
      configManager.useLocalPackages();
      expect(configManager.isLocal()).toBe(true);
      
      // Switch to remote
      configManager.useRemoteRegistry();
      expect(configManager.isRemote()).toBe(true);
      
      // Switch back to local
      configManager.useLocalPackages();
      expect(configManager.isLocal()).toBe(true);
    });
  });

  describe('Helper Functions', () => {
    it('getPackageSourceConfig should return current config', () => {
      configManager.useLocalPackages('/helper/test');
      
      const config = getPackageSourceConfig();
      expect(config.source).toBe('local');
      expect(config.localRegistryPath).toBe('/helper/test');
    });

    it('isUsingLocalPackages should return correct boolean', () => {
      // Start with default (remote)
      expect(isUsingLocalPackages()).toBe(false);
      
      // Switch to local
      configManager.useLocalPackages();
      expect(isUsingLocalPackages()).toBe(true);
      
      // Switch back to remote
      configManager.useRemoteRegistry();
      expect(isUsingLocalPackages()).toBe(false);
    });
  });

  describe('Path Handling', () => {
    it('should handle relative paths', () => {
      configManager.useLocalPackages('./relative/path/@thonnas');
      
      expect(configManager.getLocalRegistryPath()).toBe('./relative/path/@thonnas');
    });

    it('should handle absolute Unix paths', () => {
      configManager.useLocalPackages('/absolute/path/@thonnas');
      
      expect(configManager.getLocalRegistryPath()).toBe('/absolute/path/@thonnas');
    });

    it('should handle absolute Windows paths', () => {
      configManager.useLocalPackages('C:\\Windows\\Path\\@thonnas');
      
      expect(configManager.getLocalRegistryPath()).toBe('C:\\Windows\\Path\\@thonnas');
    });

    it('should handle paths with spaces', () => {
      configManager.useLocalPackages('/path with spaces/@thonnas');
      
      expect(configManager.getLocalRegistryPath()).toBe('/path with spaces/@thonnas');
    });
  });

  describe('Reset Functionality', () => {
    it('should reset to environment-based configuration', () => {
      // Set environment
      process.env.THONNAS_USE_LOCAL_PACKAGES = '/env/path';
      
      // Override programmatically
      configManager.useRemoteRegistry('https://override.com');
      expect(configManager.isRemote()).toBe(true);
      
      // Reset should go back to environment config
      configManager.reset();
      expect(configManager.isLocal()).toBe(true);
      expect(configManager.getLocalRegistryPath()).toBe('/env/path');
    });

    it('should reset to default when no environment variables', () => {
      jest.spyOn(process, 'cwd').mockReturnValue(cwdWithNoPreferences());
      // Override
      configManager.useLocalPackages('/custom/path');
      expect(configManager.isLocal()).toBe(true);
      
      // Reset
      configManager.reset();
      expect(configManager.isRemote()).toBe(true);
      expect(configManager.getRegistryUrl()).toBe(DEFAULT_REGISTRY_URL);
    });
  });

  describe('resolveRegistryUrlForPublish', () => {
    it('should prefer CLI override over env and preferences', async () => {
      const tmpDir = path.join(os.tmpdir(), 'thonnas-pub-reg-' + Math.random().toString(36).slice(2));
      const prefsDir = path.join(tmpDir, 'project', 'preferences');
      await fs.ensureDir(prefsDir);
      await fs.writeJson(path.join(prefsDir, 'thonnas-cli.json'), {
        registry_url: 'http://from-prefs.example.com',
      });
      process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL = 'http://from-env.example.com';
      try {
        jest.spyOn(process, 'cwd').mockReturnValue(tmpDir);
        expect(
          resolveRegistryUrlForPublish({ cwd: tmpDir, cliOverride: 'http://from-cli.example.com/' }),
        ).toBe('http://from-cli.example.com');
      } finally {
        await fs.remove(tmpDir).catch(() => {});
      }
    });

    it('should prefer env over project/preferences when no CLI override', async () => {
      const tmpDir = path.join(os.tmpdir(), 'thonnas-pub-reg2-' + Math.random().toString(36).slice(2));
      const prefsDir = path.join(tmpDir, 'project', 'preferences');
      await fs.ensureDir(prefsDir);
      await fs.writeJson(path.join(prefsDir, 'thonnas-cli.json'), {
        registry_url: 'http://from-prefs.example.com',
      });
      process.env.THONNAS_REGISTRY_URL = 'http://from-thonnas-env.example.com';
      try {
        jest.spyOn(process, 'cwd').mockReturnValue(tmpDir);
        expect(resolveRegistryUrlForPublish({ cwd: tmpDir })).toBe('http://from-thonnas-env.example.com');
      } finally {
        await fs.remove(tmpDir).catch(() => {});
      }
    });

    it('should use preferences when no env set', async () => {
      const tmpDir = path.join(os.tmpdir(), 'thonnas-pub-reg3-' + Math.random().toString(36).slice(2));
      const prefsDir = path.join(tmpDir, 'project', 'preferences');
      await fs.ensureDir(prefsDir);
      await fs.writeJson(path.join(prefsDir, 'thonnas-cli.json'), {
        registry_url: 'http://prefs-only.example.com/',
      });
      try {
        jest.spyOn(process, 'cwd').mockReturnValue(tmpDir);
        expect(resolveRegistryUrlForPublish({ cwd: tmpDir })).toBe('http://prefs-only.example.com');
      } finally {
        await fs.remove(tmpDir).catch(() => {});
      }
    });
  });

  describe('Singleton Behavior', () => {
    it('should return same instance on multiple getInstance calls', () => {
      const instance1 = PackageSourceConfigManager.getInstance();
      const instance2 = PackageSourceConfigManager.getInstance();
      
      expect(instance1).toBe(instance2);
    });

    it('should maintain configuration across getInstance calls', () => {
      const instance1 = PackageSourceConfigManager.getInstance();
      instance1.useLocalPackages('/test/path');
      
      const instance2 = PackageSourceConfigManager.getInstance();
      expect(instance2.getLocalRegistryPath()).toBe('/test/path');
    });
  });
});


