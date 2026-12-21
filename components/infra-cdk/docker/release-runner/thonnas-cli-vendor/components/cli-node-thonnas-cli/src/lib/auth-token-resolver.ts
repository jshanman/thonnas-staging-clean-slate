/**
 * AuthTokenResolver — resolves authentication tokens for marketplace requests.
 *
 * Resolution chain:
 *   1. THONNAS_REGISTRY_AUTH_TOKEN env var (highest priority — CI/CD use case)
 *   2. registry_auth_token from .thonnas/.thonnasrc (project-local, then user-level)
 *   3. THONNAS_AUTH_TOKEN env var (legacy fallback RegistryClient always honoured)
 *
 * If no token is available, returns null with a descriptive message.
 */

import { AuthTokenStore } from './auth-token-store';
import { Logger } from './logger';

// @intent Resolve auth token from env var or preferences with clear precedence
export class AuthTokenResolver {
  /**
   * Resolve the authentication token using the defined precedence chain.
   * Returns the token string or null if no token is available.
   */
  static async resolveToken(): Promise<string | null> {
    // Priority 1: Environment variable (AC-AUTH-1.10, AC-AUTH-1.11)
    const envToken = process.env.THONNAS_REGISTRY_AUTH_TOKEN;
    if (envToken) {
      Logger.debug('Using auth token from THONNAS_REGISTRY_AUTH_TOKEN env var');
      return envToken;
    }

    // Priority 2: Stored token from thonnas login (AC-AUTH-1.4)
    const storedToken = await AuthTokenStore.getToken();
    if (storedToken) {
      Logger.debug('Using auth token from .thonnas/.thonnasrc');
      return storedToken;
    }

    // Priority 3: legacy env var, kept so existing CI setups keep authenticating
    const legacyToken = process.env.THONNAS_AUTH_TOKEN;
    if (legacyToken) {
      Logger.debug('Using auth token from THONNAS_AUTH_TOKEN env var');
      return legacyToken;
    }

    // No token available
    return null;
  }

  /**
   * Build Authorization headers for authenticated marketplace requests.
   * Returns headers object with Bearer token, or empty object if no token.
   */
  static async getAuthHeaders(): Promise<Record<string, string>> {
    const token = await AuthTokenResolver.resolveToken();

    if (!token) {
      return {};
    }

    return {
      Authorization: `Bearer ${token}`,
    };
  }

  /**
   * Check if the current token appears to be expired by decoding the JWT payload.
   * Returns true if expired or invalid, false if valid.
   * Does NOT verify the signature — that's the server's job.
   */
  static isTokenExpired(token: string): boolean {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return true;

      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
      if (!payload.exp) return false;

      const now = Math.floor(Date.now() / 1000);
      return payload.exp < now;
    } catch {
      return true;
    }
  }

  /**
   * Get a user-friendly message when authentication is required but no token
   * is available or the token is expired.
   */
  static getAuthRequiredMessage(): string {
    return (
      'Authentication required. Run `thonnas login` to authenticate, ' +
      'or set the THONNAS_REGISTRY_AUTH_TOKEN environment variable.'
    );
  }

  /**
   * Resolve token and validate it's not expired. Returns the token or throws
   * a descriptive error if authentication is missing or expired.
   */
  static async requireToken(): Promise<string> {
    const token = await AuthTokenResolver.resolveToken();

    if (!token) {
      throw new Error(AuthTokenResolver.getAuthRequiredMessage());
    }

    if (AuthTokenResolver.isTokenExpired(token)) {
      throw new Error(
        'Your authentication token has expired. Run `thonnas login` to re-authenticate.'
      );
    }

    return token;
  }
}

