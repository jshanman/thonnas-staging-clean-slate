/**
 * Unit tests for AuthTokenResolver.
 */

jest.mock('../auth-token-store', () => ({
  AuthTokenStore: {
    getToken: jest.fn(),
  },
}));

jest.mock('../logger', () => ({
  Logger: {
    debug: jest.fn(),
  },
}));

import { AuthTokenResolver } from '../auth-token-resolver';
import { AuthTokenStore } from '../auth-token-store';

describe('AuthTokenResolver', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv };
    delete process.env.THONNAS_REGISTRY_AUTH_TOKEN;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('resolveToken', () => {
    it('should return env var token when THONNAS_REGISTRY_AUTH_TOKEN is set', async () => {
      process.env.THONNAS_REGISTRY_AUTH_TOKEN = 'env-token';
      (AuthTokenStore.getToken as jest.Mock).mockResolvedValue('stored-token');

      const token = await AuthTokenResolver.resolveToken();
      expect(token).toBe('env-token');
    });

    it('should prefer env var over stored preference (AC-AUTH-1.11)', async () => {
      process.env.THONNAS_REGISTRY_AUTH_TOKEN = 'env-token';
      (AuthTokenStore.getToken as jest.Mock).mockResolvedValue('stored-token');

      const token = await AuthTokenResolver.resolveToken();
      expect(token).toBe('env-token');
      // Should not even read from preferences
    });

    it('should fall back to stored .thonnasrc token when env var is not set', async () => {
      (AuthTokenStore.getToken as jest.Mock).mockResolvedValue('stored-token');

      const token = await AuthTokenResolver.resolveToken();
      expect(token).toBe('stored-token');
    });

    it('should return null when no token is available', async () => {
      (AuthTokenStore.getToken as jest.Mock).mockResolvedValue(null);

      const token = await AuthTokenResolver.resolveToken();
      expect(token).toBeNull();
    });
  });

  describe('getAuthHeaders', () => {
    it('should return Bearer token header when token is available', async () => {
      process.env.THONNAS_REGISTRY_AUTH_TOKEN = 'my-token';

      const headers = await AuthTokenResolver.getAuthHeaders();
      expect(headers).toEqual({ Authorization: 'Bearer my-token' });
    });

    it('should return empty object when no token is available', async () => {
      (AuthTokenStore.getToken as jest.Mock).mockResolvedValue(null);

      const headers = await AuthTokenResolver.getAuthHeaders();
      expect(headers).toEqual({});
    });
  });

  describe('isTokenExpired', () => {
    it('should return false for a valid non-expired token', () => {
      // Create a JWT with exp in the future (1 hour from now)
      const payload = { sub: 'user1', exp: Math.floor(Date.now() / 1000) + 3600 };
      const token = `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;

      expect(AuthTokenResolver.isTokenExpired(token)).toBe(false);
    });

    it('should return true for an expired token', () => {
      // Create a JWT with exp in the past
      const payload = { sub: 'user1', exp: Math.floor(Date.now() / 1000) - 3600 };
      const token = `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;

      expect(AuthTokenResolver.isTokenExpired(token)).toBe(true);
    });

    it('should return true for malformed tokens', () => {
      expect(AuthTokenResolver.isTokenExpired('not-a-jwt')).toBe(true);
      expect(AuthTokenResolver.isTokenExpired('')).toBe(true);
    });

    it('should return false for tokens without exp claim', () => {
      const payload = { sub: 'user1' };
      const token = `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;

      expect(AuthTokenResolver.isTokenExpired(token)).toBe(false);
    });
  });

  describe('requireToken', () => {
    it('should return token when available and not expired', async () => {
      const payload = { sub: 'user1', exp: Math.floor(Date.now() / 1000) + 3600 };
      const validToken = `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;

      process.env.THONNAS_REGISTRY_AUTH_TOKEN = validToken;

      const token = await AuthTokenResolver.requireToken();
      expect(token).toBe(validToken);
    });

    it('should throw when no token is available', async () => {
      (AuthTokenStore.getToken as jest.Mock).mockResolvedValue(null);

      await expect(AuthTokenResolver.requireToken()).rejects.toThrow(
        'Authentication required',
      );
    });

    it('should throw when token is expired', async () => {
      const payload = { sub: 'user1', exp: Math.floor(Date.now() / 1000) - 3600 };
      const expiredToken = `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;

      process.env.THONNAS_REGISTRY_AUTH_TOKEN = expiredToken;

      await expect(AuthTokenResolver.requireToken()).rejects.toThrow(
        'token has expired',
      );
    });
  });

  describe('getAuthRequiredMessage', () => {
    it('should mention thonnas login and env var', () => {
      const message = AuthTokenResolver.getAuthRequiredMessage();
      expect(message).toContain('thonnas login');
      expect(message).toContain('THONNAS_REGISTRY_AUTH_TOKEN');
    });
  });
});

