import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ObjectId } from '@mikro-orm/mongodb';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { AuthService } from './auth.service';
import { User } from '../user.entity';
import { RegisterDto } from './dto/register.dto';
import { ThonnasConfigService } from '../../../common/thonnas/config';
import { TM_USER_LOGGER_IMPL } from '../tm-user.tokens';
import { UsersService } from '../users.service';
import { AuthEmailService } from './auth-email.service';
import { EmailVerificationService } from './email-verification.service';
import { LoginThrottleService } from './login-throttle.service';
import { PasswordResetToken } from './password-reset-token.entity';

/**
 * Additional tests for firstName field support added in current session
 * These tests complement the existing auth.service.spec.ts
 */
describe('AuthService - firstName Support', () => {
  let service: AuthService;
  let usersService: jest.Mocked<UsersService>;
  let jwtService: jest.Mocked<JwtService>;

  const mockUserWithFirstName = {
    _id: new ObjectId(),
    email: 'test@example.com',
    firstName: 'John',
    passwordHash: 'hashed-password',
    salt: 'salt',
    roles: { user: { user: {} } },
    isEmailVerified: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    version: 1,
  } as User;

  const mockUserWithoutFirstName = {
    _id: new ObjectId(),
    email: 'test@example.com',
    passwordHash: 'hashed-password',
    salt: 'salt',
    roles: { user: { user: {} } },
    isEmailVerified: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    version: 1,
  } as User;

  beforeEach(async () => {
    const mockUsersService = {
      createUser: jest.fn(),
      findByEmail: jest.fn(),
      findById: jest.fn(),
      updateUser: jest.fn(),
      adminDeleteUser: jest.fn(),
      getAllUsers: jest.fn(),
    };

    const mockJwtService = {
      sign: jest.fn(),
      verify: jest.fn(),
    };

    const mockConfigService = {
      get: jest.fn((key: string) => {
        const config: Record<string, any> = {
          'tm-user.jwt.secret': 'test-secret',
          'tm-user.jwt.expiresIn': '24h',
          'tm-user.jwt.refreshSecret': 'test-refresh-secret',
          'tm-user.jwt.refreshExpiresIn': '7d',
          'tm-user.passwordReset.tokenExpirationMinutes': 60,
          'tm-user.passwordReset.webHost': 'http://localhost:4200',
          'tm-user.passwordReset.urlPath': '/auth/reset-password',
          'tm-email.provider': 'console',
          'tm-email.from': 'test@example.com',
        };
        return config[key];
      }),
      has: jest.fn(() => true),
      config: {} as any,
    } as unknown as jest.Mocked<ThonnasConfigService>;

    const mockEmailService = {
      sendPasswordResetEmail: jest.fn(),
      sendPasswordChangeConfirmation: jest.fn(),
      sendWelcomeEmail: jest.fn(),
    };

    const mockPasswordResetTokenRepository = {
      create: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn(),
      persistAndFlush: jest.fn(),
    };

    const mockThonnasLogger = {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: UsersService,
          useValue: mockUsersService,
        },
        {
          provide: JwtService,
          useValue: mockJwtService,
        },
        {
          provide: ThonnasConfigService,
          useValue: mockConfigService,
        },
        {
          provide: AuthEmailService,
          useValue: mockEmailService,
        },
        {
          provide: EmailVerificationService,
          useValue: {},
        },
        {
          provide: LoginThrottleService,
          useValue: {
            keysFor: jest.fn(() => ({ account: 'acct:0123456789abcdef' })),
            assertAllowed: jest.fn(),
            recordFailure: jest.fn(),
            clearAccount: jest.fn(),
          },
        },
        {
          provide: getRepositoryToken(PasswordResetToken),
          useValue: mockPasswordResetTokenRepository,
        },
        {
          provide: TM_USER_LOGGER_IMPL,
          useValue: mockThonnasLogger,
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    usersService = module.get(UsersService);
    jwtService = module.get(JwtService);
  });

  describe('register with firstName', () => {
    it('should register user with firstName and include it in response', async () => {
      const registerDto: RegisterDto = {
        email: 'john@example.com',
        firstName: 'John',
        password: 'Password123!',
        confirmPassword: 'Password123!',
        termsAccepted: true,
      };

      usersService.createUser.mockResolvedValue(mockUserWithFirstName);
      jwtService.sign.mockReturnValue('access-token');

      const result = await service.register(registerDto);

      expect(result.user.firstName).toBe('John');
      expect(usersService.createUser).toHaveBeenCalledWith(
        registerDto.email,
        expect.any(String), // passwordHash
        expect.any(String), // salt
        'John', // firstName
      );
    });

    it('should register user without firstName (optional field)', async () => {
      const registerDto: RegisterDto = {
        email: 'user@example.com',
        password: 'Password123!',
        confirmPassword: 'Password123!',
        termsAccepted: true,
      };

      usersService.createUser.mockResolvedValue(mockUserWithoutFirstName);
      jwtService.sign.mockReturnValue('access-token');

      const result = await service.register(registerDto);

      expect(result.user.firstName).toBeUndefined();
      expect(usersService.createUser).toHaveBeenCalledWith(
        registerDto.email,
        expect.any(String), // passwordHash
        expect.any(String), // salt
        undefined, // firstName not provided
      );
    });

    it('should register user with empty string firstName', async () => {
      const registerDto: RegisterDto = {
        email: 'user@example.com',
        firstName: '',
        password: 'Password123!',
        confirmPassword: 'Password123!',
        termsAccepted: true,
      };

      const mockUser = { ...mockUserWithoutFirstName, firstName: '' };
      usersService.createUser.mockResolvedValue(mockUser as User);
      jwtService.sign.mockReturnValue('access-token');

      const result = await service.register(registerDto);

      expect(result.user.firstName).toBe('');
      expect(usersService.createUser).toHaveBeenCalledWith(
        registerDto.email,
        expect.any(String),
        expect.any(String),
        '',
      );
    });

    it('should handle firstName with special characters', async () => {
      const registerDto: RegisterDto = {
        email: 'user@example.com',
        firstName: "O'Neil-Smith",
        password: 'Password123!',
        confirmPassword: 'Password123!',
        termsAccepted: true,
      };

      const mockUser = { ...mockUserWithFirstName, firstName: "O'Neil-Smith" };
      usersService.createUser.mockResolvedValue(mockUser as User);
      jwtService.sign.mockReturnValue('access-token');

      const result = await service.register(registerDto);

      expect(result.user.firstName).toBe("O'Neil-Smith");
      expect(usersService.createUser).toHaveBeenCalledWith(
        registerDto.email,
        expect.any(String),
        expect.any(String),
        "O'Neil-Smith",
      );
    });

    it('should handle firstName with unicode characters', async () => {
      const registerDto: RegisterDto = {
        email: 'user@example.com',
        firstName: 'José',
        password: 'Password123!',
        confirmPassword: 'Password123!',
        termsAccepted: true,
      };

      const mockUser = { ...mockUserWithFirstName, firstName: 'José' };
      usersService.createUser.mockResolvedValue(mockUser as User);
      jwtService.sign.mockReturnValue('access-token');

      const result = await service.register(registerDto);

      expect(result.user.firstName).toBe('José');
    });
  });

  describe('login with firstName', () => {
    it('should include firstName in login response when user has it', async () => {
      jest.spyOn(service, 'validateUser').mockResolvedValue(mockUserWithFirstName);
      jest.spyOn(service, 'generateTokens').mockResolvedValue({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
      });

      const result = await service.login({
        username: 'john@example.com',
        password: 'Password123!',
      });

      expect(result.user.firstName).toBe('John');
    });

    it('should handle login for user without firstName', async () => {
      jest.spyOn(service, 'validateUser').mockResolvedValue(mockUserWithoutFirstName);
      jest.spyOn(service, 'generateTokens').mockResolvedValue({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
      });

      const result = await service.login({
        username: 'user@example.com',
        password: 'Password123!',
      });

      expect(result.user.firstName).toBeUndefined();
    });
  });
});


