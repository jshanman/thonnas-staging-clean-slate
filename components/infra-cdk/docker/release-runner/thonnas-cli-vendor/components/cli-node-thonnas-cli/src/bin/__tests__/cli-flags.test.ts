/**
 * CLI -v/--verbose on lifecycle commands (setup, build, start)
 */

const flushAsync = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const mockSetupExecute = jest.fn().mockResolvedValue(undefined);
const mockBuildExecute = jest.fn().mockResolvedValue(undefined);
const mockStartExecute = jest.fn().mockResolvedValue(undefined);

let capturedSetupOpts: Record<string, unknown> | undefined;
let capturedBuildOpts: Record<string, unknown> | undefined;
let capturedStartOpts: Record<string, unknown> | undefined;
let capturedLibPackOpts: Record<string, unknown> | undefined;
const mockLibPackExecute = jest.fn().mockResolvedValue(undefined);

jest.mock('../../commands/setup', () => ({
  SetupCommand: jest.fn().mockImplementation((opts: Record<string, unknown>) => {
    capturedSetupOpts = opts;
    return { execute: mockSetupExecute };
  }),
}));

jest.mock('../../commands/build', () => ({
  BuildCommand: jest.fn().mockImplementation((opts: Record<string, unknown>) => {
    capturedBuildOpts = opts;
    return { execute: mockBuildExecute };
  }),
}));

jest.mock('../../commands/start', () => ({
  StartCommand: jest.fn().mockImplementation((opts: Record<string, unknown>) => {
    capturedStartOpts = opts;
    return { execute: mockStartExecute };
  }),
}));

jest.mock('../../commands/lib/pack', () => ({
  LibPackCommand: jest.fn().mockImplementation((opts: Record<string, unknown>) => {
    capturedLibPackOpts = opts;
    return { execute: mockLibPackExecute };
  }),
}));

jest.mock('../../lib/update-notifier', () => ({
  UpdateNotifier: {
    getCurrentVersion: jest.fn().mockResolvedValue('0.2.9'),
    getPackageName: jest.fn().mockResolvedValue('@thonnas/cli'),
    checkForUpdates: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../lib/environment', () => ({
  Environment: {
    checkNodeVersion: jest.fn().mockReturnValue(true),
    supportsColor: jest.fn().mockReturnValue(false),
    isInteractive: jest.fn().mockReturnValue(false),
    getNodeVersion: jest.fn().mockReturnValue('20.0.0'),
  },
}));

jest.mock('../../lib/thonnas-project-root', () => ({
  findThonnasProjectRoot: jest.fn().mockReturnValue('/tmp/project'),
}));

import { main } from '../thonnas';

describe('CLI version and verbose flags', () => {
  const originalArgv = process.argv;

  beforeEach(() => {
    jest.clearAllMocks();
    capturedSetupOpts = undefined;
    capturedBuildOpts = undefined;
    capturedStartOpts = undefined;
    capturedLibPackOpts = undefined;
    process.exitCode = undefined;
  });

  afterEach(() => {
    process.argv = originalArgv;
  });

  it('runs setup with verbose when setup -v is used', async () => {
    process.argv = ['node', 'thonnas', 'setup', '--env', 'development', '-v'];

    await main();
    await flushAsync();

    expect(mockSetupExecute).toHaveBeenCalled();
    expect(capturedSetupOpts?.verbose).toBe(true);
  });

  it('runs build with verbose when build -v is used', async () => {
    process.argv = ['node', 'thonnas', 'build', '--env', 'development', '-v'];

    await main();
    await flushAsync();

    expect(mockBuildExecute).toHaveBeenCalled();
    expect(capturedBuildOpts?.verbose).toBe(true);
  });

  it('runs start with verbose when start -v is used', async () => {
    process.argv = ['node', 'thonnas', 'start', '--env', 'development', '-v'];

    await main();
    await flushAsync();

    expect(mockStartExecute).toHaveBeenCalled();
    expect(capturedStartOpts?.verbose).toBe(true);
  });

  // The program-level --json also matches after the subcommand; lib pack must keep it (it used to overwrite it with undefined).
  it.each([
    ['lib pack . --json', ['lib', 'pack', '.', '--json']],
    ['--json lib pack .', ['--json', 'lib', 'pack', '.']],
  ])('keeps json on for "%s"', async (_label, args) => {
    process.argv = ['node', 'thonnas', ...args];

    await main();
    await flushAsync();

    expect(mockLibPackExecute).toHaveBeenCalled();
    expect(capturedLibPackOpts?.json).toBe(true);
  });

  it('leaves json off for lib pack without --json', async () => {
    process.argv = ['node', 'thonnas', 'lib', 'pack', '.'];

    await main();
    await flushAsync();

    expect(mockLibPackExecute).toHaveBeenCalled();
    expect(capturedLibPackOpts?.json).toBeFalsy();
  });
});

