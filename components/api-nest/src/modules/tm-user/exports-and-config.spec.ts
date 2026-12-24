import * as barrel from './index';
import config from './thonnas-config.json';

describe('barrel exports for host modules', () => {
  it.each(['isCredentialManaged', 'assertNotCredentialManaged', 'CredentialManagedError', 'jwtRolesFromNamespaced', 'UsersService', 'AuthService'])(
    'exports %s',
    (name) => {
      expect((barrel as Record<string, unknown>)[name]).toBeDefined();
    },
  );
});

describe('thonnas-config.json login throttle keys', () => {
  it('holds the three numbers under tm-user.loginThrottle', () => {
    const throttle = (config.config.default as Record<string, any>).loginThrottle;
    expect(throttle).toEqual({ maxFailuresPerAccount: 10, maxFailuresPerAddress: 10, windowMinutes: 15 });
  });
});

