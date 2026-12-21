/**
 * ModeGuard unit tests
 */

import { ModeGuard, ModeError } from '../mode-guard';
import { ConfigManager } from '../config-manager';

jest.mock('fs-extra');

describe('ModeGuard', () => {
  let guard: ModeGuard;
  const originalEnv = process.env;

  beforeEach(() => {
    guard = new ModeGuard();
    ConfigManager.clearCache();
    process.env = { ...originalEnv };
    delete process.env.THONNAS_MODE;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('getCurrentMode', () => {
    it('should default to project when no preferences file and no env var', async () => {
      const fs = require('fs-extra');
      fs.pathExists.mockResolvedValue(false);

      const mode = await guard.getCurrentMode();
      expect(mode).toBe('project');
    });

    it('should return workspace when THONNAS_MODE=workspace env var is set', async () => {
      process.env.THONNAS_MODE = 'workspace';

      const mode = await guard.getCurrentMode();
      expect(mode).toBe('workspace');
    });

    it('should return project when THONNAS_MODE=project env var is set', async () => {
      process.env.THONNAS_MODE = 'project';

      const mode = await guard.getCurrentMode();
      expect(mode).toBe('project');
    });

    it('should prefer env var over preferences', async () => {
      process.env.THONNAS_MODE = 'workspace';
      const fs = require('fs-extra');
      fs.pathExists.mockResolvedValue(true);
      fs.readFile.mockResolvedValue(JSON.stringify({ mode: 'project' }));

      const mode = await guard.getCurrentMode();
      expect(mode).toBe('workspace');
    });

    it('should read mode from preferences when no env var', async () => {
      const fs = require('fs-extra');
      fs.pathExists.mockResolvedValue(true);
      fs.readFile.mockResolvedValue(JSON.stringify({ mode: 'workspace' }));

      const mode = await guard.getCurrentMode();
      expect(mode).toBe('workspace');
    });

    it('should ignore invalid THONNAS_MODE values and fall through to preferences', async () => {
      process.env.THONNAS_MODE = 'invalid';
      const fs = require('fs-extra');
      fs.pathExists.mockResolvedValue(true);
      fs.readFile.mockResolvedValue(JSON.stringify({ mode: 'workspace' }));

      const mode = await guard.getCurrentMode();
      expect(mode).toBe('workspace');
    });
  });

  describe('requireWorkspaceMode', () => {
    it('should not throw when in workspace mode', async () => {
      process.env.THONNAS_MODE = 'workspace';

      await expect(guard.requireWorkspaceMode('test-cmd')).resolves.not.toThrow();
    });

    it('should throw ModeError when in project mode', async () => {
      process.env.THONNAS_MODE = 'project';

      await expect(guard.requireWorkspaceMode('pack')).rejects.toThrow(ModeError);
    });

    it('should include command name and mode hints in error', async () => {
      process.env.THONNAS_MODE = 'project';

      try {
        await guard.requireWorkspaceMode('pack');
        fail('Expected ModeError');
      } catch (e) {
        const err = e as ModeError;
        expect(err.requiredMode).toBe('workspace');
        expect(err.currentMode).toBe('project');
        expect(err.message).toContain('pack');
        expect(err.message).toContain('thonnas pref set mode workspace');
      }
    });
  });

  describe('requireProjectMode', () => {
    it('should not throw when in project mode', async () => {
      process.env.THONNAS_MODE = 'project';

      await expect(guard.requireProjectMode('install')).resolves.not.toThrow();
    });

    it('should throw ModeError when in workspace mode', async () => {
      process.env.THONNAS_MODE = 'workspace';

      await expect(guard.requireProjectMode('install')).rejects.toThrow(ModeError);
    });

    it('should include command name and mode hints in error', async () => {
      process.env.THONNAS_MODE = 'workspace';

      try {
        await guard.requireProjectMode('install');
        fail('Expected ModeError');
      } catch (e) {
        const err = e as ModeError;
        expect(err.requiredMode).toBe('project');
        expect(err.currentMode).toBe('workspace');
        expect(err.message).toContain('install');
        expect(err.message).toContain('thonnas pref set mode project');
      }
    });
  });

  describe('workspace commands without preferences file via env var', () => {
    it('should allow workspace commands when THONNAS_MODE=workspace and no prefs file', async () => {
      process.env.THONNAS_MODE = 'workspace';
      const fs = require('fs-extra');
      fs.pathExists.mockResolvedValue(false);

      await expect(guard.requireWorkspaceMode('build')).resolves.not.toThrow();
    });
  });
});

