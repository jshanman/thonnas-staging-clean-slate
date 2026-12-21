/**
 * Fix Coordinator Tests
 */

import { FixCoordinator, FixAttempt } from '../fix-coordinator';
import { CheckResult } from '../types';

// Mock execWithTimeout
jest.mock('../utils/concurrent', () => ({
  execWithTimeout: jest.fn(),
}));

// Mock readline
jest.mock('readline', () => ({
  createInterface: jest.fn(() => ({
    question: jest.fn((_q, cb) => cb('n')),
    close: jest.fn(),
  })),
}));

// Mock chalk to return plain strings
jest.mock('chalk', () => ({
  green: (s: string) => s,
  red: (s: string) => s,
  yellow: (s: string) => s,
  blue: (s: string) => s,
  gray: (s: string) => s,
  cyan: (s: string) => s,
  bold: (s: string) => s,
}));

import { execWithTimeout } from '../utils/concurrent';
import * as readline from 'readline';

const mockExecWithTimeout = execWithTimeout as jest.MockedFunction<
  typeof execWithTimeout
>;

describe('FixCoordinator', () => {
  let coordinator: FixCoordinator;
  let consoleSpy: jest.SpyInstance;

  beforeEach(() => {
    coordinator = new FixCoordinator();
    consoleSpy = jest.spyOn(console, 'log').mockImplementation();
    jest.clearAllMocks();
  });

  afterEach(() => {
    consoleSpy.mockRestore();
  });

  const createCheckResult = (
    overrides: Partial<CheckResult> = {},
  ): CheckResult => ({
    type: 'engine',
    name: 'test-tool',
    status: 'fail',
    requiredBy: ['test-component'],
    durationMs: 100,
    ...overrides,
  });

  describe('attemptFixes', () => {
    it('should report no fixable issues when none exist', async () => {
      const results: CheckResult[] = [
        createCheckResult({ status: 'pass' }),
        createCheckResult({ status: 'fail', fix: undefined }),
      ];

      const attempts = await coordinator.attemptFixes(results, {
        interactive: false,
      });

      expect(attempts).toHaveLength(0);
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('No fixable issues found'),
      );
    });

    it('should identify fixable issues', async () => {
      mockExecWithTimeout.mockResolvedValue({ stdout: '', stderr: '' });

      const results: CheckResult[] = [
        createCheckResult({
          name: 'node',
          fix: 'npm install -g n && n latest',
        }),
      ];

      const attempts = await coordinator.attemptFixes(results, {
        interactive: false,
      });

      expect(attempts).toHaveLength(1);
      expect(attempts[0].check.name).toBe('node');
    });

    it('should execute fix commands in non-interactive mode', async () => {
      mockExecWithTimeout.mockResolvedValue({ stdout: '', stderr: '' });

      const results: CheckResult[] = [
        createCheckResult({
          name: 'docker',
          fix: 'brew install docker',
        }),
      ];

      const attempts = await coordinator.attemptFixes(results, {
        interactive: false,
      });

      expect(mockExecWithTimeout).toHaveBeenCalledWith(
        'brew install docker',
        60000,
      );
      expect(attempts[0].executed).toBe(true);
      expect(attempts[0].success).toBe(true);
    });

    it('should mark informational fixes as not executed', async () => {
      const results: CheckResult[] = [
        createCheckResult({
          name: 'xcode',
          fix: 'Install Xcode from the App Store',
        }),
      ];

      const attempts = await coordinator.attemptFixes(results, {
        interactive: false,
      });

      expect(mockExecWithTimeout).not.toHaveBeenCalled();
      expect(attempts[0].executed).toBe(false);
      expect(attempts[0].reason).toBe('Fix is informational only');
    });

    it('should handle fix command failures', async () => {
      mockExecWithTimeout.mockRejectedValue(new Error('Permission denied'));

      const results: CheckResult[] = [
        createCheckResult({
          name: 'docker',
          fix: 'brew install docker',
        }),
      ];

      const attempts = await coordinator.attemptFixes(results, {
        interactive: false,
      });

      expect(attempts[0].executed).toBe(true);
      expect(attempts[0].success).toBe(false);
      expect(attempts[0].error?.message).toBe('Permission denied');
    });
  });

  describe('parseFixCommand', () => {
    // Access private method via any cast for testing
    const parseFixCommand = (fix: string): string | null => {
      return (coordinator as any).parseFixCommand(fix);
    };

    it('should recognize npm commands', () => {
      expect(parseFixCommand('npm install -g node')).toBe('npm install -g node');
    });

    it('should recognize yarn commands', () => {
      expect(parseFixCommand('yarn global add typescript')).toBe(
        'yarn global add typescript',
      );
    });

    it('should recognize brew commands', () => {
      expect(parseFixCommand('brew install docker')).toBe('brew install docker');
    });

    it('should recognize apt commands', () => {
      expect(parseFixCommand('apt-get install git')).toBe('apt-get install git');
    });

    it('should recognize choco commands', () => {
      expect(parseFixCommand('choco install git')).toBe('choco install git');
    });

    it('should recognize docker commands', () => {
      expect(parseFixCommand('docker pull nginx')).toBe('docker pull nginx');
    });

    it('should extract command from "Run: " prefix', () => {
      expect(parseFixCommand('Run: npm install')).toBe('npm install');
    });

    it('should extract command from markdown code blocks', () => {
      expect(parseFixCommand('Install with `brew install node`')).toBe(
        'brew install node',
      );
    });

    it('should return null for informational text', () => {
      expect(parseFixCommand('Install Xcode from the App Store')).toBeNull();
      expect(parseFixCommand('Download from https://example.com')).toBeNull();
      expect(parseFixCommand('Please configure your PATH')).toBeNull();
    });
  });

  describe('interactive mode', () => {
    it('should skip fix when user declines', async () => {
      // Mock readline to return 'n'
      (readline.createInterface as jest.Mock).mockReturnValue({
        question: jest.fn((_q: string, cb: (answer: string) => void) => cb('n')),
        close: jest.fn(),
      });

      const results: CheckResult[] = [
        createCheckResult({
          name: 'docker',
          fix: 'brew install docker',
        }),
      ];

      const attempts = await coordinator.attemptFixes(results, {
        interactive: true,
      });

      expect(mockExecWithTimeout).not.toHaveBeenCalled();
      expect(attempts[0].executed).toBe(false);
      expect(attempts[0].reason).toBe('User declined');
    });

    it('should execute fix when user confirms', async () => {
      // Mock readline to return 'y'
      (readline.createInterface as jest.Mock).mockReturnValue({
        question: jest.fn((_q: string, cb: (answer: string) => void) => cb('y')),
        close: jest.fn(),
      });

      mockExecWithTimeout.mockResolvedValue({ stdout: '', stderr: '' });

      const results: CheckResult[] = [
        createCheckResult({
          name: 'docker',
          fix: 'brew install docker',
        }),
      ];

      const attempts = await coordinator.attemptFixes(results, {
        interactive: true,
      });

      expect(mockExecWithTimeout).toHaveBeenCalled();
      expect(attempts[0].executed).toBe(true);
    });
  });
});

