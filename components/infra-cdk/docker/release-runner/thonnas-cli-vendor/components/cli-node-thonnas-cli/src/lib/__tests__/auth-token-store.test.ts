/**
 * Unit tests for AuthTokenStore.
 */

jest.mock('fs-extra');
jest.mock('../logger', () => ({
  Logger: {
    debug: jest.fn(),
  },
}));
jest.mock('../thonnas-project-root', () => ({ findThonnasProjectRoot: (dir: string) => dir }));

const mockEnsureThonnasGitignoreEntries = jest.fn();
jest.mock('../thonnas-gitignore', () => ({
  ensureThonnasGitignoreEntries: mockEnsureThonnasGitignoreEntries,
}));

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { AuthTokenStore } from '../auth-token-store';

const mockedFs = fs as jest.Mocked<typeof fs> & {
  pathExists: jest.MockedFunction<(path: string) => Promise<boolean>>;
  readFile: jest.MockedFunction<(path: string, encoding: string) => Promise<string>>;
  writeFile: jest.MockedFunction<(path: string, data: string, encoding: string) => Promise<void>>;
  ensureDir: jest.MockedFunction<(path: string) => Promise<void>>;
  chmod: jest.MockedFunction<(path: string, mode: number) => Promise<void>>;
  remove: jest.MockedFunction<(path: string) => Promise<void>>;
};

describe('AuthTokenStore', () => {
  const authRcFile = path.join(process.cwd(), '.thonnas', '.thonnasrc');
  const userAuthRcFile = path.join(os.homedir(), '.thonnas', '.thonnasrc');

  beforeEach(() => {
    jest.clearAllMocks();
    mockEnsureThonnasGitignoreEntries.mockResolvedValue(false);
  });

  describe('getToken', () => {
    it('should return null when neither .thonnasrc exists', async () => {
      mockedFs.pathExists.mockResolvedValue(false);

      const token = await AuthTokenStore.getToken();

      expect(token).toBeNull();
    });

    it('should read registry_auth_token from npmrc-style content', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(
        '# Thonnas auth\nregistry_auth_token="jwt.token.here"\nother=value\n',
      );

      const token = await AuthTokenStore.getToken();

      expect(token).toBe('jwt.token.here');
    });

    it('should fall back to the user-level .thonnasrc when the project-local one has no token', async () => {
      mockedFs.pathExists.mockImplementation(async (p) => p === userAuthRcFile);
      mockedFs.readFile.mockImplementation(async (p) =>
        p === userAuthRcFile ? 'registry_auth_token=user-level-token\n' : '',
      );

      const token = await AuthTokenStore.getToken();

      expect(token).toBe('user-level-token');
    });

    it('should prefer the project-local token over the user-level one', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockImplementation(async (p) =>
        p === authRcFile
          ? 'registry_auth_token=project-token\n'
          : 'registry_auth_token=user-level-token\n',
      );

      const token = await AuthTokenStore.getToken();

      expect(token).toBe('project-token');
    });
  });

  describe('setToken', () => {
    it('should create .thonnasrc with restrictive permissions', async () => {
      mockedFs.pathExists.mockResolvedValue(false);
      mockedFs.ensureDir.mockResolvedValue(undefined);
      mockedFs.writeFile.mockResolvedValue(undefined);
      mockedFs.chmod.mockResolvedValue(undefined);

      await AuthTokenStore.setToken('jwt.token.here');

      expect(mockedFs.ensureDir).toHaveBeenCalledWith(path.dirname(authRcFile));
      expect(mockEnsureThonnasGitignoreEntries).toHaveBeenCalledWith(
        process.cwd(),
        ['.thonnas/.thonnasrc'],
      );
      expect(mockedFs.writeFile).toHaveBeenCalledWith(
        authRcFile,
        'registry_auth_token=jwt.token.here\n',
        'utf-8',
      );
      expect(mockedFs.chmod).toHaveBeenCalledWith(authRcFile, 0o600);
    });

    it('should replace only registry_auth_token and preserve other rc lines', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(
        '# Thonnas auth\nregistry_auth_token=old-token\nother=value\n',
      );
      mockedFs.ensureDir.mockResolvedValue(undefined);
      mockedFs.writeFile.mockResolvedValue(undefined);
      mockedFs.chmod.mockResolvedValue(undefined);

      await AuthTokenStore.setToken('new-token');

      expect(mockedFs.writeFile).toHaveBeenCalledWith(
        authRcFile,
        '# Thonnas auth\nregistry_auth_token=new-token\nother=value\n',
        'utf-8',
      );
    });

    it('should reject empty or multiline tokens', async () => {
      await expect(AuthTokenStore.setToken('')).rejects.toThrow('Invalid registry auth token');
      await expect(AuthTokenStore.setToken('line1\nline2')).rejects.toThrow(
        'Invalid registry auth token',
      );
    });

    it('should also write the token to the user-level .thonnasrc', async () => {
      mockedFs.pathExists.mockResolvedValue(false);
      mockedFs.ensureDir.mockResolvedValue(undefined);
      mockedFs.writeFile.mockResolvedValue(undefined);
      mockedFs.chmod.mockResolvedValue(undefined);

      await AuthTokenStore.setToken('jwt.token.here');

      expect(mockedFs.writeFile).toHaveBeenCalledWith(
        userAuthRcFile,
        'registry_auth_token=jwt.token.here\n',
        'utf-8',
      );
      expect(mockedFs.chmod).toHaveBeenCalledWith(userAuthRcFile, 0o600);
    });
  });

  describe('clearToken', () => {
    it('should remove .thonnasrc when only the auth token remains', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue('registry_auth_token=jwt.token.here\n');
      mockedFs.remove.mockResolvedValue(undefined);

      await AuthTokenStore.clearToken();

      expect(mockedFs.remove).toHaveBeenCalledWith(authRcFile);
      expect(mockedFs.writeFile).not.toHaveBeenCalled();
    });

    it('should remove only the auth token line when other rc lines remain', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue(
        '# Thonnas auth\nregistry_auth_token=jwt.token.here\nother=value\n',
      );
      mockedFs.writeFile.mockResolvedValue(undefined);

      await AuthTokenStore.clearToken();

      expect(mockedFs.writeFile).toHaveBeenCalledWith(
        authRcFile,
        '# Thonnas auth\nother=value\n',
        'utf-8',
      );
      expect(mockedFs.remove).not.toHaveBeenCalled();
    });

    it('should also clear the token from the user-level .thonnasrc', async () => {
      mockedFs.pathExists.mockResolvedValue(true);
      mockedFs.readFile.mockResolvedValue('registry_auth_token=jwt.token.here\n');
      mockedFs.remove.mockResolvedValue(undefined);

      await AuthTokenStore.clearToken();

      expect(mockedFs.remove).toHaveBeenCalledWith(authRcFile);
      expect(mockedFs.remove).toHaveBeenCalledWith(userAuthRcFile);
    });
  });
});

