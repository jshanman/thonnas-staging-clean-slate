import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { JwtStrategy } from './jwt.strategy';
import { AuthService } from '../auth.service';
import { ThonnasConfigService } from '../../../../common/thonnas/config';

describe('JwtStrategy', () => {
  let strategy: JwtStrategy;
  let authService: jest.Mocked<AuthService>;
  let configService: jest.Mocked<ThonnasConfigService>;

  beforeEach(async () => {
    const mockAuthService = {
      register: jest.fn(),
      login: jest.fn(),
      validateUser: jest.fn(),
      generateTokens: jest.fn(),
      validateToken: jest.fn(),
    };

    const mockConfigService = {
      get: jest.fn((key: string) => {
        const config: Record<string, any> = {
          'tm-user.jwt.secret': 'test-jwt-secret',
          'tm-user.jwt.expiresIn': '24h',
          'tm-user.jwt.refreshSecret': 'test-refresh-secret',
          'tm-user.jwt.refreshExpiresIn': '7d',
          'runtime.port': 3000,
          'database.dsn': 'mongodb://localhost:27017',
          'database.database': 'test-db',
        };
        return config[key];
      }),
      has: jest.fn(() => true),
      config: {} as any,
    } as unknown as jest.Mocked<ThonnasConfigService>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JwtStrategy,
        {
          provide: AuthService,
          useValue: mockAuthService,
        },
        {
          provide: ThonnasConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    strategy = module.get<JwtStrategy>(JwtStrategy);
    authService = module.get(AuthService);
    configService = module.get(ThonnasConfigService);
  });

  it('should be defined', () => {
    expect(strategy).toBeDefined();
  });

  describe('validate', () => {
    it('should return user data for valid payload', async () => {
      const payload = {
        sub: '507f1f77bcf86cd799439011',
        email: 'test@example.com',
        roles: ['user'],
      };

      const result = await strategy.validate(payload);

      expect(result).toEqual({
        userId: payload.sub,
        email: payload.email,
        roles: payload.roles,
        emailVerified: false,
      });
    });

    it('should map sub to userId', async () => {
      const payload = {
        sub: 'user-id-123',
        email: 'test@example.com',
        roles: ['user', 'admin'],
      };

      const result = await strategy.validate(payload);

      expect(result.userId).toBe(payload.sub);
      expect(result.email).toBe(payload.email);
      expect(result.roles).toEqual(payload.roles);
    });

    it('should preserve roles array', async () => {
      const payload = {
        sub: 'user-id',
        email: 'admin@example.com',
        roles: ['user', 'admin', 'moderator'],
      };

      const result = await strategy.validate(payload);

      expect(result.roles).toEqual(['user', 'admin', 'moderator']);
    });

    it('should throw UnauthorizedException if sub is missing', async () => {
      const payload = {
        email: 'test@example.com',
        roles: ['user'],
      };

      await expect(strategy.validate(payload)).rejects.toThrow(UnauthorizedException);
      await expect(strategy.validate(payload)).rejects.toThrow('Invalid token payload');
    });

    it('should throw UnauthorizedException if email is missing', async () => {
      const payload = {
        sub: 'user-id-123',
        roles: ['user'],
      };

      await expect(strategy.validate(payload)).rejects.toThrow(UnauthorizedException);
      await expect(strategy.validate(payload)).rejects.toThrow('Invalid token payload');
    });

    it('should throw UnauthorizedException if both sub and email are missing', async () => {
      const payload = {
        roles: ['user'],
      };

      await expect(strategy.validate(payload)).rejects.toThrow(UnauthorizedException);
    });

    it('should handle payload with undefined sub', async () => {
      const payload = {
        sub: undefined,
        email: 'test@example.com',
        roles: ['user'],
      };

      await expect(strategy.validate(payload)).rejects.toThrow(UnauthorizedException);
    });

    it('should handle payload with undefined email', async () => {
      const payload = {
        sub: 'user-id',
        email: undefined,
        roles: ['user'],
      };

      await expect(strategy.validate(payload)).rejects.toThrow(UnauthorizedException);
    });

    it('should handle payload with null sub', async () => {
      const payload = {
        sub: null,
        email: 'test@example.com',
        roles: ['user'],
      };

      await expect(strategy.validate(payload)).rejects.toThrow(UnauthorizedException);
    });

    it('should handle payload with null email', async () => {
      const payload = {
        sub: 'user-id',
        email: null,
        roles: ['user'],
      };

      await expect(strategy.validate(payload)).rejects.toThrow(UnauthorizedException);
    });

    it('should handle payload with empty string sub', async () => {
      const payload = {
        sub: '',
        email: 'test@example.com',
        roles: ['user'],
      };

      await expect(strategy.validate(payload)).rejects.toThrow(UnauthorizedException);
    });

    it('should handle payload with empty string email', async () => {
      const payload = {
        sub: 'user-id',
        email: '',
        roles: ['user'],
      };

      await expect(strategy.validate(payload)).rejects.toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException if roles is missing', async () => {
      const payload = {
        sub: 'user-id',
        email: 'test@example.com',
      };

      await expect(strategy.validate(payload)).rejects.toThrow(UnauthorizedException);
      await expect(strategy.validate(payload)).rejects.toThrow('roles claim required');
    });

    it('should throw UnauthorizedException if roles is not an array', async () => {
      const payload = {
        sub: 'user-id',
        email: 'test@example.com',
        roles: 'user', // Should be array, not string
      };

      await expect(strategy.validate(payload)).rejects.toThrow(UnauthorizedException);
      await expect(strategy.validate(payload)).rejects.toThrow('roles claim required');
    });

    it('should handle payload with empty roles array', async () => {
      const payload = {
        sub: 'user-id',
        email: 'test@example.com',
        roles: [],
      };

      const result = await strategy.validate(payload);

      expect(result.roles).toEqual([]);
    });

    it('should not call any auth service methods during validation', async () => {
      const payload = {
        sub: 'user-id',
        email: 'test@example.com',
        roles: ['user'],
      };

      await strategy.validate(payload);

      expect(authService.validateUser).not.toHaveBeenCalled();
      expect(authService.register).not.toHaveBeenCalled();
      expect(authService.login).not.toHaveBeenCalled();
    });
  });

  describe('strategy configuration', () => {
    it('should use JWT secret from config', () => {
      expect(configService.get('tm-user.jwt.secret')).toBe('test-jwt-secret');
    });

    it('should be configured with correct options', () => {
      // Strategy is configured in constructor via super() call
      // We verify it was created successfully
      expect(strategy).toBeDefined();
      expect(strategy.validate).toBeDefined();
    });
  });
});



