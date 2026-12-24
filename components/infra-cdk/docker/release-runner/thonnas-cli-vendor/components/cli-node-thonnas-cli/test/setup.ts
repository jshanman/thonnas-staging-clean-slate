/**
 * Jest test setup
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// @intent FEAT-005: no test reads or writes the real ~/.thonnas (login token, params.json); each test file gets its own home
const isolatedHome = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-test-home-'));
process.env.HOME = isolatedHome;
process.env.USERPROFILE = isolatedHome;
afterAll(() => fs.rmSync(isolatedHome, { recursive: true, force: true }));

// @intent Commands under test set process.exitCode = 1 on failure; when a test file runs in the jest main process the
// value leaked into jest's own exit status, so a fully green run could still exit 1. Restore it after every file.
const originalExitCode = process.exitCode;
afterAll(() => {
  process.exitCode = originalExitCode;
});

// Mock console methods to avoid noise during tests
const originalConsoleLog = console.log;
const originalConsoleError = console.error;
const originalConsoleWarn = console.warn;

// Store original methods for restoration
(global as any).originalConsole = {
  log: originalConsoleLog,
  error: originalConsoleError,
  warn: originalConsoleWarn,
};

// Helper to restore console
export function restoreConsole(): void {
  console.log = originalConsoleLog;
  console.error = originalConsoleError;
  console.warn = originalConsoleWarn;
}

// Helper to mock console
export function mockConsole(): {
  log: jest.Mock;
  error: jest.Mock;
  warn: jest.Mock;
} {
  const mocks = {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
  };

  console.log = mocks.log;
  console.error = mocks.error;
  console.warn = mocks.warn;

  return mocks;
}

// Helper to mock environment variables
export function mockEnv(vars: Record<string, string | undefined>): () => void {
  const original: Record<string, string | undefined> = {};

  Object.keys(vars).forEach((key) => {
    original[key] = process.env[key];
    if (vars[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = vars[key];
    }
  });

  return () => {
    Object.keys(vars).forEach((key) => {
      if (original[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = original[key];
      }
    });
  };
}

// Cleanup after each test
afterEach(() => {
  restoreConsole();
  jest.clearAllMocks();
});


// @intent FEAT-018 phase 3: no test may reach a real OS keychain; tests that need one pass an adapter explicitly
process.env.THONNAS_KEYCHAIN_ADAPTER = 'none';

