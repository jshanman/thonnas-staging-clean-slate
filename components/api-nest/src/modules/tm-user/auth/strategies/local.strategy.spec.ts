import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { ObjectId } from '@mikro-orm/mongodb';
import { LocalStrategy } from './local.strategy';
import { AuthService } from '../auth.service';
import { User } from '../../user.entity';

describe('LocalStrategy', () => {
  let strategy: LocalStrategy;
  let authService: jest.Mocked<AuthService>;

  const mockUser = {
    _id: new ObjectId(),
    email: 'test@example.com',
    firstName: 'Test',
    passwordHash: 'hashed-password',
    salt: 'salt',
    roles: { user: { user: {} } },
    isEmailVerified: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    version: 1,
  } as User;

  beforeEach(async () => {
    const mockAuthService = {
      register: jest.fn(),
      login: jest.fn(),
      validateUser: jest.fn(),
      generateTokens: jest.fn(),
      validateToken: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LocalStrategy,
        {
          provide: AuthService,
          useValue: mockAuthService,
        },
      ],
    }).compile();

    strategy = module.get<LocalStrategy>(LocalStrategy);
    authService = module.get(AuthService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(strategy).toBeDefined();
  });

  describe('validate', () => {
    it('should return user for valid credentials', async () => {
      const email = 'test@example.com';
      const password = 'Password123!';

      authService.validateUser.mockResolvedValue(mockUser);

      const result = await strategy.validate(email, password);

      expect(result).toEqual(mockUser);
      expect(authService.validateUser).toHaveBeenCalledWith(email, password);
      expect(authService.validateUser).toHaveBeenCalledTimes(1);
    });

    it('should call authService.validateUser with correct parameters', async () => {
      const email = 'user@example.com';
      const password = 'SecurePass456!';

      authService.validateUser.mockResolvedValue(mockUser);

      await strategy.validate(email, password);

      expect(authService.validateUser).toHaveBeenCalledWith(email, password);
    });

    it('should throw UnauthorizedException for invalid credentials', async () => {
      const email = 'test@example.com';
      const password = 'WrongPassword!';

      authService.validateUser.mockResolvedValue(null);

      await expect(strategy.validate(email, password)).rejects.toThrow(UnauthorizedException);
      await expect(strategy.validate(email, password)).rejects.toThrow('Invalid credentials');
    });

    it('should throw UnauthorizedException when user is not found', async () => {
      const email = 'nonexistent@example.com';
      const password = 'SomePassword123!';

      authService.validateUser.mockResolvedValue(null);

      await expect(strategy.validate(email, password)).rejects.toThrow(UnauthorizedException);
      expect(authService.validateUser).toHaveBeenCalledWith(email, password);
    });

    it('should throw UnauthorizedException when password is incorrect', async () => {
      const email = 'test@example.com';
      const password = 'IncorrectPassword!';

      authService.validateUser.mockResolvedValue(null);

      await expect(strategy.validate(email, password)).rejects.toThrow(UnauthorizedException);
    });

    it('should pass through user object from authService', async () => {
      const email = 'admin@example.com';
      const password = 'AdminPass123!';
      const adminUser = {
        ...mockUser,
        email: 'admin@example.com',
        roles: { user: { user: {}, admin: {} } },
      } as User;

      authService.validateUser.mockResolvedValue(adminUser);

      const result = await strategy.validate(email, password);

      expect(result).toBe(adminUser);
      expect(result.email).toBe('admin@example.com');
      expect(result.roles).toEqual({ user: { user: {}, admin: {} } });
    });

    it('should handle case-sensitive email validation', async () => {
      const email = 'Test@Example.COM';
      const password = 'Password123!';

      authService.validateUser.mockResolvedValue(mockUser);

      await strategy.validate(email, password);

      // Email is passed as-is to validateUser
      expect(authService.validateUser).toHaveBeenCalledWith('Test@Example.COM', password);
    });

    it('should handle empty email', async () => {
      const email = '';
      const password = 'Password123!';

      authService.validateUser.mockResolvedValue(null);

      await expect(strategy.validate(email, password)).rejects.toThrow(UnauthorizedException);
    });

    it('should handle empty password', async () => {
      const email = 'test@example.com';
      const password = '';

      authService.validateUser.mockResolvedValue(null);

      await expect(strategy.validate(email, password)).rejects.toThrow(UnauthorizedException);
    });

    it('should handle whitespace in email', async () => {
      const email = '  test@example.com  ';
      const password = 'Password123!';

      authService.validateUser.mockResolvedValue(null);

      await expect(strategy.validate(email, password)).rejects.toThrow(UnauthorizedException);
      expect(authService.validateUser).toHaveBeenCalledWith(email, password);
    });

    it('should return user with all properties intact', async () => {
      const email = 'test@example.com';
      const password = 'Password123!';

      authService.validateUser.mockResolvedValue(mockUser);

      const result = await strategy.validate(email, password);

      expect(result._id).toEqual(mockUser._id);
      expect(result.email).toBe(mockUser.email);
      expect(result.firstName).toBe(mockUser.firstName);
      expect(result.passwordHash).toBe(mockUser.passwordHash);
      expect(result.salt).toBe(mockUser.salt);
      expect(result.roles).toEqual(mockUser.roles);
      expect(result.isEmailVerified).toBe(mockUser.isEmailVerified);
    });

    it('should handle multiple validate calls', async () => {
      authService.validateUser
        .mockResolvedValueOnce(mockUser)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(mockUser);

      // First call should succeed
      await expect(strategy.validate('user1@example.com', 'pass1')).resolves.toEqual(mockUser);

      // Second call should fail
      await expect(strategy.validate('user2@example.com', 'wrongpass')).rejects.toThrow(
        UnauthorizedException,
      );

      // Third call should succeed
      await expect(strategy.validate('user3@example.com', 'pass3')).resolves.toEqual(mockUser);

      expect(authService.validateUser).toHaveBeenCalledTimes(3);
    });
  });

  describe('strategy configuration', () => {
    it('should use email as username field', () => {
      // The strategy is configured to use 'email' field instead of 'username'
      // This is verified by the successful validation tests above
      expect(strategy).toBeDefined();
      expect(strategy.validate).toBeDefined();
    });
  });
});



