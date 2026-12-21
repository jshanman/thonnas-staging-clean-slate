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
jest.mock('../../../lib/package-source-config', () => ({
  resolveRegistryUrlForPublish: () => mockGetPreference(),
}));

const mockSetToken = jest.fn();
jest.mock('../../../lib/auth-token-store', () => ({
  AuthTokenStore: {
    setToken: mockSetToken,
  },
}));

const mockSuccess = jest.fn();
const mockError = jest.fn();
const mockRemoveSection = jest.fn();
const mockWriteSection = jest.fn();
jest.mock('../../../lib/cli-params/params-store', () => ({
  ParamsStore: { removeSection: mockRemoveSection, writeSection: mockWriteSection },
}));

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

const mockRunWebLogin = jest.fn();
jest.mock('../../../lib/web-login/web-login', () => ({
  DEFAULT_WEB_LOGIN_TIMEOUT_MS: 300000,
  runWebLogin: (...args: unknown[]) => mockRunWebLogin(...args),
}));
jest.mock('../../../lib/web-login/open-browser', () => ({ openBrowser: jest.fn() }));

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
    mockRemoveSection.mockReset().mockResolvedValue(undefined);
    mockWriteSection.mockReset().mockResolvedValue(undefined);
    mockSuccess.mockReset();
    mockError.mockReset();
    mockFetch.mockReset();
    mockExit.mockClear();

    // Set default mock implementations
    mockPrompt.mockResolvedValue({ username: 'testuser', password: 'testpass' });
    mockGetPreference.mockReturnValue('http://localhost:3003');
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

  describe('params delivered at login (FEAT-005 AC-9.1, AC-9.6)', () => {
    const decisions = {
      decidedAt: '2026-11-17T10:00:00.000Z',
      refreshAfterSeconds: 300,
      source: 'provider',
      features: { revenue_share: { enabled: true }, pay_on_install: { enabled: false }, subscribe_on_install: { enabled: false }, pay_on_deploy: { enabled: false }, subscribe_on_deploy: { enabled: true } },
    };
    const login = async () => program.commands.find((c) => c.name() === 'login')!.parseAsync([], { from: 'user' });
    const answer = (body: unknown) => mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve(body) });

    it('stores the gate decisions of the answer in the gates section, for this registry', async () => {
      answer({ access_token: 'jwt.token.here', decisions });
      await login();

      expect(mockWriteSection).toHaveBeenCalledTimes(1);
      const [name, registry, value] = mockWriteSection.mock.calls[0];
      expect(name).toBe('monetization_gates');
      expect(registry).toBe('http://localhost:3003');
      expect(value).toEqual({
        decidedAt: '2026-11-17T10:00:00.000Z',
        storedAt: expect.any(String),
        refreshAfterSeconds: 300,
        source: 'provider',
        features: { revenue_share: true, pay_on_install: false, subscribe_on_install: false, pay_on_deploy: false, subscribe_on_deploy: true },
      });
    });

    it('replaces only its own section: nothing else of the params file is cleared', async () => {
      answer({ access_token: 'jwt.token.here', decisions });
      await login();

      expect(mockWriteSection).toHaveBeenCalledTimes(1);
      expect(mockRemoveSection).not.toHaveBeenCalled();
    });

    it('stores nothing when the answer has no decisions or a malformed one, and the login still succeeds', async () => {
      for (const body of [{ access_token: 'jwt.token.here' }, { access_token: 'jwt.token.here', decisions: { features: 'on' } }]) {
        mockWriteSection.mockClear();
        mockSuccess.mockClear();
        answer(body);
        await login();
        expect(mockWriteSection).not.toHaveBeenCalled();
        expect(mockRemoveSection).toHaveBeenCalledWith('monetization_gates', 'http://localhost:3003'); // the previous account's gates must not stay
        expect(mockSuccess).toHaveBeenCalledWith('Logged in as testuser');
      }
    });

    it('a params store that fails never fails the login', async () => {
      mockRemoveSection.mockRejectedValue(new Error('disk full'));
      mockWriteSection.mockRejectedValue(new Error('disk full'));
      answer({ access_token: 'jwt.token.here', decisions });
      await login();

      expect(mockSuccess).toHaveBeenCalledWith('Logged in as testuser');
      expect(mockExit).not.toHaveBeenCalled();
    });

    it('never stores the token, the username or anything but the five booleans in the section', async () => {
      answer({ access_token: 'jwt.token.here', user: { id: 'u1', email: 'a@b.c' }, decisions: { ...decisions, plan_sku: 'starter', userId: 'u1' } });
      await login();

      expect(JSON.stringify(mockWriteSection.mock.calls)).not.toMatch(/jwt\.token|testuser|a@b\.c|plan_sku|userId|u1/);
    });
  });

  describe('login --web', () => {
    const loginWeb = async (...args: string[]) => program.commands.find((c) => c.name() === 'login')!.parseAsync(['--web', ...args], { from: 'user' });

    beforeEach(() => {
      mockRunWebLogin.mockReset().mockResolvedValue({ accessToken: 'web.jwt.token', email: 'dev@example.com', decisions: undefined });
    });

    it('stores the token of the browser sign-in like a password login and asks for no password', async () => {
      await loginWeb();

      expect(mockPrompt).not.toHaveBeenCalled();
      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockRunWebLogin).toHaveBeenCalledWith(expect.objectContaining({ registryUrl: 'http://localhost:3003', timeoutMs: 300000 }));
      expect(mockSetToken).toHaveBeenCalledWith('web.jwt.token');
      expect(mockSuccess).toHaveBeenCalledWith('Logged in as dev@example.com');
    });

    it('removes the gates of the previous account when none is delivered', async () => {
      await loginWeb();

      expect(mockRemoveSection).toHaveBeenCalledWith('monetization_gates', 'http://localhost:3003');
    });

    it('takes the wait from --timeout, in seconds', async () => {
      await loginWeb('--timeout', '30');

      expect(mockRunWebLogin).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 30000 }));
    });

    it('refuses a --timeout that is not a positive number, before anything opens', async () => {
      await loginWeb('--timeout', 'soon');

      expect(mockRunWebLogin).not.toHaveBeenCalled();
      expect(mockExit).toHaveBeenCalledWith(1);
    });

    it('stores no token and exits 1 when the browser sign-in fails or times out', async () => {
      mockRunWebLogin.mockRejectedValue(new Error('Timed out after 300 seconds waiting for the browser sign-in.'));
      await loginWeb();

      expect(mockSetToken).not.toHaveBeenCalled();
      expect(mockError).toHaveBeenCalledWith('Login failed', expect.objectContaining({ message: expect.stringContaining('Timed out') }));
      expect(mockExit).toHaveBeenCalledWith(1);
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

