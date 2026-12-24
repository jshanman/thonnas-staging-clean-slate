/**
 * Tests for Command Base class
 */

import { CommandBase } from '../command-base';
import { GitValidator } from '../git-validator';
import { LockManager } from '../lock-manager';
import { UnsupportedNodeVersionError } from '../errors';
import { GlobalOptions } from '../types';
import { Logger, LogLevel } from '../logger';

// Mock GitValidator and LockManager
jest.mock('../git-validator');
jest.mock('../lock-manager');

const mockedGitValidator = GitValidator as jest.Mocked<typeof GitValidator>;
const mockedLockManager = LockManager as jest.Mocked<typeof LockManager>;

// Test implementation of CommandBase
class TestCommand extends CommandBase {
  public commandName: string = 'test-command';
  public transactionId: string = 'test-txn-123';

  getCommandName(): string {
    return this.commandName;
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  async execute(): Promise<void> {
    // Test implementation
  }

  // Expose protected methods for testing
  public async runPreflightChecksPublic(options?: any): Promise<void> {
    return this.runPreflightChecks(options);
  }

  public checkNodeVersionPublic(): void {
    return this.checkNodeVersion();
  }

  public isNodeVersionSupportedPublic(current: string, required: string): boolean {
    return this.isNodeVersionSupported(current, required);
  }
}

describe('CommandBase', () => {
  let options: GlobalOptions;
  const prevLogLevel = Logger.getLevel();

  beforeEach(() => {
    jest.clearAllMocks();
    Logger.setLevel(LogLevel.INFO);

    options = {
      verbose: false,
      debug: false,
      quiet: false,
      json: false,
      dryRun: false,
      yes: false,
      force: false,
    };
  });

  afterEach(() => {
    Logger.setLevel(prevLogLevel);
  });

  it('applies --debug log level in the constructor (before execute)', () => {
    new TestCommand({ ...options, debug: true });
    expect(Logger.getLevel()).toBe(LogLevel.DEBUG);
  });

  describe('runPreflightChecks', () => {
    it('should run all checks by default', async () => {
      const command = new TestCommand(options);

      await command.runPreflightChecksPublic();

      // Node version check happens in checkNodeVersion() (tested separately)
      expect(mockedGitValidator.ensureGitRepository).toHaveBeenCalled();
      expect(mockedGitValidator.ensureCleanWorkingDirectory).toHaveBeenCalled();
      expect(mockedLockManager.acquireLock).toHaveBeenCalledWith(
        'test-command',
        'test-txn-123'
      );
    });

    it('should skip clean git check when requiresCleanGit is false', async () => {
      const command = new TestCommand(options);

      await command.runPreflightChecksPublic({ requiresCleanGit: false });

      expect(mockedGitValidator.ensureGitRepository).toHaveBeenCalled();
      expect(mockedGitValidator.ensureCleanWorkingDirectory).not.toHaveBeenCalled();
    });

    it('should skip lock when requiresLock is false', async () => {
      const command = new TestCommand(options);

      await command.runPreflightChecksPublic({ requiresLock: false });

      expect(mockedLockManager.acquireLock).not.toHaveBeenCalled();
    });

    it('should skip checks when force flag is set', async () => {
      const forcedOptions = { ...options, force: true };
      const command = new TestCommand(forcedOptions);

      await command.runPreflightChecksPublic();

      expect(mockedGitValidator.ensureGitRepository).not.toHaveBeenCalled();
      expect(mockedGitValidator.ensureCleanWorkingDirectory).not.toHaveBeenCalled();
      expect(mockedLockManager.acquireLock).not.toHaveBeenCalled();
    });

    it('should throw if git repository check fails', async () => {
      mockedGitValidator.ensureGitRepository.mockImplementationOnce(() => {
        throw new Error('Not a git repository');
      });

      const command = new TestCommand(options);

      await expect(command.runPreflightChecksPublic()).rejects.toThrow('Not a git repository');
    });

    it('should throw if clean working directory check fails', async () => {
      // ensureGitRepository should pass
      mockedGitValidator.ensureGitRepository.mockImplementationOnce(() => {});
      // ensureCleanWorkingDirectory should throw
      mockedGitValidator.ensureCleanWorkingDirectory.mockImplementationOnce(() => {
        throw new Error('Dirty working directory');
      });

      const command = new TestCommand(options);

      await expect(command.runPreflightChecksPublic()).rejects.toThrow('Dirty working directory');
    });

    it('should throw if lock acquisition fails', async () => {
      // ensureGitRepository and ensureCleanWorkingDirectory should pass
      mockedGitValidator.ensureGitRepository.mockImplementationOnce(() => {});
      mockedGitValidator.ensureCleanWorkingDirectory.mockImplementationOnce(() => {});
      // acquireLock should throw
      mockedLockManager.acquireLock.mockRejectedValueOnce(new Error('Lock exists'));

      const command = new TestCommand(options);

      await expect(command.runPreflightChecksPublic()).rejects.toThrow('Lock exists');
    });
  });

  describe('checkNodeVersion', () => {
    const originalVersion = process.version;

    afterEach(() => {
      // Restore original version
      Object.defineProperty(process, 'version', { value: originalVersion, writable: true });
    });

    it('should pass when Node version meets requirement', () => {
      Object.defineProperty(process, 'version', { value: 'v22.22.2', writable: true });

      const command = new TestCommand(options);

      expect(() => command.checkNodeVersionPublic()).not.toThrow();
    });

    it('should pass when Node version exceeds requirement', () => {
      Object.defineProperty(process, 'version', { value: 'v25.0.0', writable: true });

      const command = new TestCommand(options);

      expect(() => command.checkNodeVersionPublic()).not.toThrow();
    });

    it('should throw when Node version is too old', () => {
      Object.defineProperty(process, 'version', { value: 'v20.0.0', writable: true });

      const command = new TestCommand(options);

      expect(() => command.checkNodeVersionPublic()).toThrow(UnsupportedNodeVersionError);
    });
  });

  describe('global-scope preflight options (FEAT-017)', () => {
    it('passes lockRoot and lockWaitMs to the lock manager', async () => {
      const command = new TestCommand(options);
      mockedLockManager.acquireLock.mockResolvedValueOnce(undefined);

      await command.runPreflightChecksPublic({
        requiresGitRepo: false,
        requiresCleanGit: false,
        requiresLock: true,
        checkNodeVersion: false,
        lockRoot: '/tmp/global-root',
        lockWaitMs: 30000,
      });

      expect(mockedLockManager.acquireLock).toHaveBeenCalledWith('test-command', 'test-txn-123', {
        root: '/tmp/global-root',
        waitMs: 30000,
      });
      expect(mockedGitValidator.ensureGitRepository).not.toHaveBeenCalled();
      expect(mockedGitValidator.ensureCleanWorkingDirectory).not.toHaveBeenCalled();
    });
  });

  describe('isNodeVersionSupported', () => {
    const command = new TestCommand(options);

    it('should reject a patch/minor below the raised floor', () => {
      expect(command.isNodeVersionSupportedPublic('v22.21.9', '22.22.2')).toBe(false);
      expect(command.isNodeVersionSupportedPublic('v22.22.1', '22.22.2')).toBe(false);
      expect(command.isNodeVersionSupportedPublic('v22.22.2', '22.22.2')).toBe(true);
    });

    it('should return true for exact match', () => {
      expect(command.isNodeVersionSupportedPublic('v18.0.0', '18.0.0')).toBe(true);
    });

    it('should return true for higher major version', () => {
      expect(command.isNodeVersionSupportedPublic('v20.0.0', '18.0.0')).toBe(true);
    });

    it('should return true for higher minor version', () => {
      expect(command.isNodeVersionSupportedPublic('v18.5.0', '18.0.0')).toBe(true);
    });

    it('should return true for higher patch version', () => {
      expect(command.isNodeVersionSupportedPublic('v18.0.5', '18.0.0')).toBe(true);
    });

    it('should return false for lower major version', () => {
      expect(command.isNodeVersionSupportedPublic('v16.0.0', '18.0.0')).toBe(false);
    });

    it('should return false for lower minor version', () => {
      expect(command.isNodeVersionSupportedPublic('v18.0.0', '18.5.0')).toBe(false);
    });

    it('should return false for lower patch version', () => {
      expect(command.isNodeVersionSupportedPublic('v18.0.0', '18.0.5')).toBe(false);
    });

    it('should handle version without v prefix', () => {
      expect(command.isNodeVersionSupportedPublic('18.0.0', '18.0.0')).toBe(true);
    });

    it('should handle mixed v prefix', () => {
      expect(command.isNodeVersionSupportedPublic('v18.0.0', '18.0.0')).toBe(true);
      expect(command.isNodeVersionSupportedPublic('18.0.0', 'v18.0.0')).toBe(true);
    });
  });

  describe('cleanup', () => {
    it('should release lock if this command acquired it', async () => {
      mockedLockManager.acquireLock.mockResolvedValueOnce(undefined);
      mockedLockManager.releaseLock.mockResolvedValueOnce(undefined);

      const command = new TestCommand(options);
      await command.runPreflightChecksPublic({
        requiresCleanGit: false,
        requiresGitRepo: false,
        checkNodeVersion: false,
        requiresLock: true,
      });
      await command['cleanup']();

      expect(mockedLockManager.releaseLock).toHaveBeenCalled();
    });

    it('should not release a lock acquired by a parent command', async () => {
      mockedLockManager.hasLock.mockReturnValue(true);

      const command = new TestCommand(options);
      await command['cleanup']();

      expect(mockedLockManager.releaseLock).not.toHaveBeenCalled();
    });
  });

  describe('command properties', () => {
    it('should store global options', () => {
      const command = new TestCommand(options);

      expect(command['options']).toEqual(options);
    });

    it('should provide command name', () => {
      const command = new TestCommand(options);

      expect(command.getCommandName()).toBe('test-command');
    });

    it('should provide transaction ID', () => {
      const command = new TestCommand(options);

      expect(command.getTransactionId()).toBe('test-txn-123');
    });
  });
});


