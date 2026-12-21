/**
 * Jest test setup
 */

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


