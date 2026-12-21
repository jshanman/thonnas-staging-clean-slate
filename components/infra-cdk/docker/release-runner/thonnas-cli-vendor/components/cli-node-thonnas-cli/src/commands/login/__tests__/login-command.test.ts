/**
 * Unit tests for the login command.
 */

// @intent Test login command: credential prompts, API call, token storage, error handling

// Mock inquirer with a stable reference — __esModule enables proper default export interop
const mockPrompt = jest.fn();
jest.mock('inquirer', () => ({
  __esModule: true,
  default: { prompt: mockPrompt },
}));

// Mock dependencies before imports
const mockGetPreference = jest.fn();
jest.mock('../../../lib/config-manager', () => ({
  ConfigManager: {
    getPreference: mockGetPreference,
  },
}));

const mockSetToken = jest.fn();
jest.mock('../../../lib/auth-token-store', () => ({
  AuthTokenStore: {
    setToken: mockSetToken,
  },
}));

const mockSuccess = jest.fn();
const mockError = jest.fn();
jest.mock('../../../lib/output-formatter', () => ({
  OutputFormatter: {
    success: mockSuccess,
    error: mockError,
    warning: jest.fn(),
  },
}));

jest.mock('../../../lib/logger', () => ({
  Logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

import { Command } from 'commander';
import { registerLoginCommand } from '../login-command';

// Mock global fetch
const mockFetch = jest.fn();
global.fetch = mockFetch as any;

// Mock process.exit globally for all tests
const mockExit = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never);

describe('Login Command', () => {
  let program: Command;

  beforeEach(() => {
    program = new Command();
    registerLoginCommand(program);

    // Reset call history but keep implementations
    mockPrompt.mockReset();
    mockGetPreference.mockReset();
    mockSetToken.mockReset();
    mockSuccess.mockReset();
    mockError.mockReset();
    mockFetch.mockReset();
    mockExit.mockClear();

    // Set default mock implementations
    mockPrompt.mockResolvedValue({ username: 'testuser', password: 'testpass' });
    mockGetPreference.mockResolvedValue('http://localhost:3003');
    mockSetToken.mockResolvedValue(undefined);
  });

  afterAll(() => {
    mockExit.mockRestore();
  });

  it('should register login command', () => {
    const loginCmd = program.commands.find((c) => c.name() === 'login');
    expect(loginCmd).toBeDefined();
    expect(loginCmd?.description()).toContain('Authenticate');
  });

  describe('successful login', () => {
    beforeEach(() => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ access_token: 'jwt.token.here' }),
      });
    });

    it('should store token in .thonnasrc on success', async () => {
      const loginCmd = program.commands.find((c) => c.name() === 'login');
      await loginCmd!.parseAsync([], { from: 'user' });

      expect(mockSetToken).toHaveBeenCalledWith('jwt.token.here');
    });

    it('should display success message with username', async () => {
      const loginCmd = program.commands.find((c) => c.name() === 'login');
      await loginCmd!.parseAsync([], { from: 'user' });

      expect(mockSuccess).toHaveBeenCalledWith('Logged in as testuser');
    });

    it('should send POST to registry URL from preferences', async () => {
      const loginCmd = program.commands.find((c) => c.name() === 'login');
      await loginCmd!.parseAsync([], { from: 'user' });

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:3003/api/v1/auth/login',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'testuser', password: 'testpass' }),
        }),
      );
    });
  });

  describe('marketplace unreachable', () => {
    it('should display clear error when marketplace is down', async () => {
      mockFetch.mockRejectedValue(new Error('ECONNREFUSED'));

      const loginCmd = program.commands.find((c) => c.name() === 'login');
      await loginCmd!.parseAsync([], { from: 'user' });

      expect(mockError).toHaveBeenCalledWith(
        'Login failed',
        expect.objectContaining({
          message: expect.stringContaining('Could not connect to marketplace'),
        }),
      );
      expect(mockExit).toHaveBeenCalledWith(1);
    });
  });
});

