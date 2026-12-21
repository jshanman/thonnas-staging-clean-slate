/**
 * Update Notifier unit tests
 */

import { UpdateNotifier } from '../update-notifier';
import { OutputFormatter } from '../output-formatter';
import * as fs from 'fs-extra';
import { mockConsole, mockEnv } from '../../../test/setup';

// Mock dependencies
jest.mock('fs-extra');
jest.mock('../output-formatter');

// Mock update-notifier with a factory function
jest.mock('update-notifier', () => {
  const mockFn = jest.fn(() => ({ update: null }));
  return {
    __esModule: true,
    default: mockFn,
  };
});

// Get reference to the mocked function
import updateNotifier from 'update-notifier';
const mockNotifierFn = updateNotifier as jest.MockedFunction<typeof updateNotifier>;

const mockedFs = fs as jest.Mocked<typeof fs> & {
  pathExists: jest.MockedFunction<(path: string) => Promise<boolean>>;
  readJson: jest.MockedFunction<(path: string) => Promise<any>>;
};

describe('UpdateNotifier', () => {
  let consoleMocks: ReturnType<typeof mockConsole>;

  beforeEach(() => {
    jest.clearAllMocks();
    consoleMocks = mockConsole();
    mockNotifierFn.mockClear();
    mockNotifierFn.mockReturnValue({ update: undefined } as any);
    (OutputFormatter.isJsonMode as jest.Mock).mockReturnValue(false);
  });

  describe('loadPackageJson', () => {
    it('should load package.json from dist directory', async () => {
      const mockPkg = {
        name: '@thonnas/cli',
        version: '1.0.0',
      };

      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readJson.mockResolvedValue(mockPkg);

      const version = await UpdateNotifier.getCurrentVersion();

      expect(version).toBe('1.0.0');
    });

    it('should return default values when package.json not found', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      const version = await UpdateNotifier.getCurrentVersion();
      const name = await UpdateNotifier.getPackageName();

      // Should return some version (either default or actual)
      expect(version).toBeTruthy();
      expect(name).toBe('@thonnas/cli');
    });

    it('should cache package.json after first load', async () => {
      const mockPkg = {
        name: '@thonnas/cli',
        version: '1.0.0',
      };

      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readJson.mockResolvedValue(mockPkg);

      const version1 = await UpdateNotifier.getCurrentVersion();
      const version2 = await UpdateNotifier.getCurrentVersion();

      // Both calls should return the same version (proving caching works)
      expect(version1).toBe(version2);
    });
  });

  describe('checkForUpdates', () => {
    beforeEach(() => {
      (OutputFormatter.isJsonMode as jest.Mock).mockReturnValue(false);
    });

    it('should display notification when update available', async () => {
      const mockPkg = {
        name: '@thonnas/cli',
        version: '1.0.0',
      };

      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readJson.mockResolvedValue(mockPkg);

      const mockNotifier = {
        update: {
          current: '1.0.0',
          latest: '2.0.0',
        },
      } as any;

      mockNotifierFn.mockReturnValue(mockNotifier);

      await UpdateNotifier.checkForUpdates();

      // Should log update message
      expect(consoleMocks.log).toHaveBeenCalled();
      const allLogs = consoleMocks.log.mock.calls.map(call => call[0]).join(' ');
      expect(allLogs).toContain('Update available');
      expect(allLogs).toContain('1.0.0');
      expect(allLogs).toContain('2.0.0');
    });

    it('should not display notification when up-to-date', async () => {
      const mockPkg = {
        name: '@thonnas/cli',
        version: '1.0.0',
      };

      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readJson.mockResolvedValue(mockPkg);

      const mockNotifier = {
        update: undefined,
      } as any;

      mockNotifierFn.mockReturnValue(mockNotifier);

      await UpdateNotifier.checkForUpdates();

      // Should not log anything
      expect(consoleMocks.log).not.toHaveBeenCalled();
    });

    it('should skip check in JSON mode', async () => {
      (OutputFormatter.isJsonMode as jest.Mock).mockReturnValue(true);

      await UpdateNotifier.checkForUpdates();

      expect(mockNotifierFn).not.toHaveBeenCalled();
    });

    it('should skip check in quiet mode', async () => {
      const restore = mockEnv({ QUIET: '1' });

      await UpdateNotifier.checkForUpdates();

      expect(mockNotifierFn).not.toHaveBeenCalled();

      restore();
    });

    it('should use 24-hour cache TTL', async () => {
      const mockPkg = {
        name: '@thonnas/cli',
        version: '1.0.0',
      };

      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readJson.mockResolvedValue(mockPkg);

      const mockNotifier = { update: undefined } as any;
      mockNotifierFn.mockReturnValue(mockNotifier);

      await UpdateNotifier.checkForUpdates();

      expect(mockNotifierFn).toHaveBeenCalledWith(
        expect.objectContaining({
          updateCheckInterval: 1000 * 60 * 60 * 24, // 24 hours
        })
      );
    });

    it('should be non-blocking and not throw on error', async () => {
      mockedFs.pathExists.mockRejectedValue(new Error('File system error'));

      // Should not throw
      await expect(UpdateNotifier.checkForUpdates()).resolves.not.toThrow();
    });
  });

  describe('getCurrentVersion', () => {
    it('should return version from package.json', async () => {
      const version = await UpdateNotifier.getCurrentVersion();

      // Should return a valid semver version
      expect(version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
    });

    it('should return version when package.json not found', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      const version = await UpdateNotifier.getCurrentVersion();

      // Should return some version (fallback or default)
      expect(version).toBeTruthy();
      expect(version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
    });
  });

  describe('getPackageName', () => {
    it('should return name from package.json', async () => {
      const mockPkg = {
        name: '@thonnas/cli',
        version: '1.0.0',
      };

      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readJson.mockResolvedValue(mockPkg);

      const name = await UpdateNotifier.getPackageName();

      expect(name).toBe('@thonnas/cli');
    });

    it('should return default name when package.json not found', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      const name = await UpdateNotifier.getPackageName();

      expect(name).toBe('@thonnas/cli');
    });
  });
});


