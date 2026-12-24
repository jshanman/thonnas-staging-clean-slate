import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ObjectId } from '@mikro-orm/mongodb';
import { ConflictException, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { AuthService } from './auth.service';
import { User } from '../user.entity';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ThonnasConfigService } from '../../../common/thonnas/config';
import { TM_USER_LOGGER_IMPL } from '../tm-user.tokens';
import { UsersService } from '../users.service';
import { AuthEmailService } from './auth-email.service';
import { EmailVerificationService } from './email-verification.service';
import { LoginThrottleService } from './login-throttle.service';
import { PasswordResetToken } from './password-reset-token.entity';
import * as bcrypt from 'bcrypt';

// Mock bcrypt
jest.mock('bcrypt');

describe('AuthService', () => {
  let service: AuthService;
  let usersService: jest.Mocked<UsersService>;
  let jwtService: jest.Mocked<JwtService>;
  let configService: jest.Mocked<ThonnasConfigService>;
  let authEmailService: jest.Mocked<AuthEmailService>;
  let passwordResetTokenRepository: any;

  const mockUserId = new ObjectId();
  const mockUser = {
    _id: mockUserId,
    email: 'test@example.com',
    firstName: 'Test',
    passwordHash: '$2b$12$hashedpassword',
    salt: 'salt123',
    roles: { user: { user: {} } },
    isEmailVerified: false,
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
    version: 1,
  } as User;

  beforeEach(async () => {
    const mockUsersService = {
      createUser: jest.fn(),
      findByEmail: jest.fn(),
      findById: jest.fn(),
      updateUser: jest.fn(),
      updateUserEntity: jest.fn(),
      adminDeleteUser: jest.fn(),
      getAllUsers: jest.fn(),
    };

    const mockJwtService = {
      sign: jest.fn(),
      verify: jest.fn(),
    };

    const mockAuthEmailService = {
      sendPasswordResetEmail: jest.fn(),
      sendPasswordChangeConfirmation: jest.fn(),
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
          useValue: mockAuthEmailService,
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
    configService = module.get(ThonnasConfigService);
    authEmailService = module.get(AuthEmailService);
    passwordResetTokenRepository = module.get(getRepositoryToken(PasswordResetToken));

    // Reset mocks before each test
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('register', () => {
    const registerDto: RegisterDto = {
      email: 'newuser@example.com',
      password: 'Password123!',
      confirmPassword: 'Password123!',
      firstName: 'NewUser',
      termsAccepted: true,
    };

    beforeEach(() => {
      (bcrypt.genSalt as jest.Mock).mockResolvedValue('generated-salt');
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-password');
    });

    it('should register a new user successfully', async () => {
      usersService.createUser.mockResolvedValue(mockUser);
      jwtService.sign
        .mockReturnValueOnce('access-token-123')
        .mockReturnValueOnce('refresh-token-456');

      const result = await service.register(registerDto);

      expect(result).toHaveProperty('accessToken', 'access-token-123');
      expect(result).toHaveProperty('refreshToken', 'refresh-token-456');
      expect(result).toHaveProperty('expiresIn', 86400); // 24h in seconds
      expect(result).toHaveProperty('user');
      expect(result.user).toEqual({
        id: mockUser._id.toString(),
        email: mockUser.email,
        firstName: mockUser.firstName,
        isEmailVerified: mockUser.isEmailVerified,
        createdAt: mockUser.createdAt.toISOString(),
        updatedAt: mockUser.updatedAt.toISOString(),
      });
    });

    it('should hash password with bcrypt', async () => {
      usersService.createUser.mockResolvedValue(mockUser);
      jwtService.sign.mockReturnValue('token');

      await service.register(registerDto);

      expect(bcrypt.genSalt).toHaveBeenCalledWith(12);
      expect(bcrypt.hash).toHaveBeenCalledWith(registerDto.password, 'generated-salt');
      expect(usersService.createUser).toHaveBeenCalledWith(
        registerDto.email,
        'hashed-password',
        'generated-salt',
        registerDto.firstName,
      );
    });

    it('should throw ConflictException if passwords do not match', async () => {
      const invalidDto = { ...registerDto, confirmPassword: 'DifferentPassword!' };

      await expect(service.register(invalidDto)).rejects.toThrow(ConflictException);
      await expect(service.register(invalidDto)).rejects.toThrow('Passwords do not match');
      expect(usersService.createUser).not.toHaveBeenCalled();
    });

    it('should throw ConflictException if user already exists', async () => {
      usersService.createUser.mockRejectedValue(
        new ConflictException('User with this email already exists'),
      );

      await expect(service.register(registerDto)).rejects.toThrow(ConflictException);
    });

    it('puts namespaced role keys on the JWT instead of a stale roles array', async () => {
      const entitled = {
        ...mockUser,
        roles: { user: { user: {} }, sample: { subscriber: {} } },
      } as User;
      usersService.createUser.mockResolvedValue(entitled);
      jwtService.sign.mockReturnValue('token');

      await service.register(registerDto);

      expect(jwtService.sign).toHaveBeenCalledWith(
        expect.objectContaining({ roles: ['user', 'subscriber'] }),
      );
    });

    it('should generate both access and refresh tokens', async () => {
      usersService.createUser.mockResolvedValue(mockUser);
      jwtService.sign
        .mockReturnValueOnce('access-token')
        .mockReturnValueOnce('refresh-token');

      await service.register(registerDto);

      expect(jwtService.sign).toHaveBeenCalledTimes(2);
      // First call: access token
      expect(jwtService.sign).toHaveBeenNthCalledWith(1, {
        sub: mockUser._id.toString(),
        email: mockUser.email,
        roles: ['user'],
        emailVerified: false,
      });
      // Second call: refresh token
      expect(jwtService.sign).toHaveBeenNthCalledWith(
        2,
        {
          sub: mockUser._id.toString(),
          email: mockUser.email,
          roles: ['user'],
          emailVerified: false,
        },
        {
          secret: 'test-refresh-secret',
          expiresIn: '7d',
        },
      );
    });

    it('should include firstName in registration', async () => {
      usersService.createUser.mockResolvedValue(mockUser);
      jwtService.sign.mockReturnValue('token');

      await service.register(registerDto);

      expect(usersService.createUser).toHaveBeenCalledWith(
        registerDto.email,
        expect.any(String),
        expect.any(String),
        registerDto.firstName,
      );
    });
  });

  describe('validateUser', () => {
    const email = 'test@example.com';
    const password = 'Password123!';

    it('should return user if credentials are valid', async () => {
      usersService.findByEmail.mockResolvedValue(mockUser);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      const result = await service.validateUser(email, password);

      expect(result).toEqual(mockUser);
      expect(usersService.findByEmail).toHaveBeenCalledWith(email);
      expect(bcrypt.compare).toHaveBeenCalledWith(password, mockUser.passwordHash);
    });

    it('should return null if user does not exist', async () => {
      usersService.findByEmail.mockResolvedValue(null);

      const result = await service.validateUser(email, password);

      expect(result).toBeNull();
      expect(bcrypt.compare).not.toHaveBeenCalled();
    });

    it('should return null if password is invalid', async () => {
      usersService.findByEmail.mockResolvedValue(mockUser);
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      const result = await service.validateUser(email, 'WrongPassword');

      expect(result).toBeNull();
      expect(bcrypt.compare).toHaveBeenCalledWith('WrongPassword', mockUser.passwordHash);
    });

    it('should check password using bcrypt compare', async () => {
      usersService.findByEmail.mockResolvedValue(mockUser);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      await service.validateUser(email, password);

      expect(bcrypt.compare).toHaveBeenCalledWith(password, mockUser.passwordHash);
    });
  });

  describe('login', () => {
    const loginDto: LoginDto = {
      username: 'test@example.com',
      password: 'Password123!',
    };

    it('should login user successfully', async () => {
      jest.spyOn(service, 'validateUser').mockResolvedValue(mockUser);
      jwtService.sign
        .mockReturnValueOnce('access-token-123')
        .mockReturnValueOnce('refresh-token-456');

      const result = await service.login(loginDto);

      expect(result).toEqual({
        accessToken: 'access-token-123',
        refreshToken: 'refresh-token-456',
        expiresIn: 86400,
        user: {
          id: mockUser._id.toString(),
          email: mockUser.email,
          firstName: mockUser.firstName,
          isEmailVerified: mockUser.isEmailVerified,
          createdAt: mockUser.createdAt.toISOString(),
          updatedAt: mockUser.updatedAt.toISOString(),
        },
      });
    });

    it('should throw UnauthorizedException for invalid credentials', async () => {
      jest.spyOn(service, 'validateUser').mockResolvedValue(null);

      await expect(service.login(loginDto)).rejects.toThrow(UnauthorizedException);
      await expect(service.login(loginDto)).rejects.toThrow('Invalid credentials');
    });

    it('should call validateUser with correct credentials', async () => {
      const validateUserSpy = jest.spyOn(service, 'validateUser').mockResolvedValue(mockUser);
      jwtService.sign.mockReturnValue('token');

      await service.login(loginDto);

      expect(validateUserSpy).toHaveBeenCalledWith(loginDto.username, loginDto.password);
    });

    it('should generate tokens on successful login', async () => {
      jest.spyOn(service, 'validateUser').mockResolvedValue(mockUser);
      jwtService.sign.mockReturnValue('token');

      await service.login(loginDto);

      expect(jwtService.sign).toHaveBeenCalledTimes(2);
    });
  });

  describe('generateTokens', () => {
    it('should generate access and refresh tokens', async () => {
      jwtService.sign
        .mockReturnValueOnce('access-token')
        .mockReturnValueOnce('refresh-token');

      const result = await service.generateTokens(mockUser);

      expect(result).toEqual({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
      });
    });

    it('should include correct payload in tokens', async () => {
      jwtService.sign.mockReturnValue('token');

      await service.generateTokens(mockUser);

      const expectedPayload = {
        sub: mockUser._id.toString(),
        email: mockUser.email,
        roles: ['user'],
        emailVerified: false,
      };

      expect(jwtService.sign).toHaveBeenNthCalledWith(1, expectedPayload);
      expect(jwtService.sign).toHaveBeenNthCalledWith(
        2,
        expectedPayload,
        {
          secret: 'test-refresh-secret',
          expiresIn: '7d',
        },
      );
    });

    it('should use different secrets for access and refresh tokens', async () => {
      jwtService.sign.mockReturnValue('token');

      await service.generateTokens(mockUser);

      // First call (access token) uses default secret from module config
      expect(jwtService.sign).toHaveBeenNthCalledWith(1, expect.any(Object));
      // Second call (refresh token) specifies refresh secret
      expect(jwtService.sign).toHaveBeenNthCalledWith(2, expect.any(Object), {
        secret: 'test-refresh-secret',
        expiresIn: '7d',
      });
    });
  });

  describe('validateToken', () => {
    it('should validate token successfully', async () => {
      const token = 'valid-token';
      const payload = {
        sub: mockUserId.toString(),
        email: 'test@example.com',
        roles: ['user'],
      };

      jwtService.verify.mockReturnValue(payload);

      const result = await service.validateToken(token);

      expect(result).toEqual(payload);
      expect(jwtService.verify).toHaveBeenCalledWith(token);
    });

    it('should throw UnauthorizedException for invalid token', async () => {
      const token = 'invalid-token';

      jwtService.verify.mockImplementation(() => {
        throw new Error('Invalid token');
      });

      await expect(service.validateToken(token)).rejects.toThrow(UnauthorizedException);
      await expect(service.validateToken(token)).rejects.toThrow('Invalid token');
    });

    it('should throw UnauthorizedException for expired token', async () => {
      const token = 'expired-token';

      jwtService.verify.mockImplementation(() => {
        throw new Error('Token expired');
      });

      await expect(service.validateToken(token)).rejects.toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException for malformed token', async () => {
      const token = 'malformed-token';

      jwtService.verify.mockImplementation(() => {
        throw new Error('Malformed token');
      });

      await expect(service.validateToken(token)).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('getTokenExpirationSeconds', () => {
    it('should parse hours correctly (24h)', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'tm-user.jwt.expiresIn') return '24h';
        const config: Record<string, any> = {
          'tm-user.jwt.secret': 'test-secret',
          'tm-user.jwt.refreshSecret': 'test-refresh-secret',
          'tm-user.jwt.refreshExpiresIn': '7d',
          'tm-user.passwordReset.tokenExpirationMinutes': 60,
          'tm-user.passwordReset.webHost': 'http://localhost:4200',
          'tm-user.passwordReset.urlPath': '/auth/reset-password',
        };
        return config[key];
      });
      usersService.createUser.mockResolvedValue(mockUser);
      (bcrypt.genSalt as jest.Mock).mockResolvedValue('salt');
      (bcrypt.hash as jest.Mock).mockResolvedValue('hash');
      jwtService.sign.mockReturnValue('token');

      const registerDto: RegisterDto = {
        email: 'test@example.com',
        password: 'Pass123!',
        confirmPassword: 'Pass123!',
        firstName: 'Test',
        termsAccepted: true,
      };

      const result = await service.register(registerDto);

      expect(result.expiresIn).toBe(86400); // 24 * 3600
    });

    it('should parse minutes correctly (30m)', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'tm-user.jwt.expiresIn') return '30m';
        const config: Record<string, any> = {
          'tm-user.jwt.secret': 'test-secret',
          'tm-user.jwt.refreshSecret': 'test-refresh-secret',
          'tm-user.jwt.refreshExpiresIn': '7d',
          'tm-user.passwordReset.tokenExpirationMinutes': 60,
          'tm-user.passwordReset.webHost': 'http://localhost:4200',
          'tm-user.passwordReset.urlPath': '/auth/reset-password',
        };
        return config[key];
      });
      usersService.createUser.mockResolvedValue(mockUser);
      (bcrypt.genSalt as jest.Mock).mockResolvedValue('salt');
      (bcrypt.hash as jest.Mock).mockResolvedValue('hash');
      jwtService.sign.mockReturnValue('token');

      const registerDto: RegisterDto = {
        email: 'test@example.com',
        password: 'Pass123!',
        confirmPassword: 'Pass123!',
        firstName: 'Test',
        termsAccepted: true,
      };

      const result = await service.register(registerDto);

      expect(result.expiresIn).toBe(1800); // 30 * 60
    });

    it('should parse seconds correctly (3600s)', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'tm-user.jwt.expiresIn') return '3600s';
        const config: Record<string, any> = {
          'tm-user.jwt.secret': 'test-secret',
          'tm-user.jwt.refreshSecret': 'test-refresh-secret',
          'tm-user.jwt.refreshExpiresIn': '7d',
          'tm-user.passwordReset.tokenExpirationMinutes': 60,
          'tm-user.passwordReset.webHost': 'http://localhost:4200',
          'tm-user.passwordReset.urlPath': '/auth/reset-password',
        };
        return config[key];
      });
      usersService.createUser.mockResolvedValue(mockUser);
      (bcrypt.genSalt as jest.Mock).mockResolvedValue('salt');
      (bcrypt.hash as jest.Mock).mockResolvedValue('hash');
      jwtService.sign.mockReturnValue('token');

      const registerDto: RegisterDto = {
        email: 'test@example.com',
        password: 'Pass123!',
        confirmPassword: 'Pass123!',
        firstName: 'Test',
        termsAccepted: true,
      };

      const result = await service.register(registerDto);

      expect(result.expiresIn).toBe(3600);
    });

    it('should parse days correctly (7d)', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'tm-user.jwt.expiresIn') return '7d';
        const config: Record<string, any> = {
          'tm-user.jwt.secret': 'test-secret',
          'tm-user.jwt.refreshSecret': 'test-refresh-secret',
          'tm-user.jwt.refreshExpiresIn': '7d',
          'tm-user.passwordReset.tokenExpirationMinutes': 60,
          'tm-user.passwordReset.webHost': 'http://localhost:4200',
          'tm-user.passwordReset.urlPath': '/auth/reset-password',
        };
        return config[key];
      });
      usersService.createUser.mockResolvedValue(mockUser);
      (bcrypt.genSalt as jest.Mock).mockResolvedValue('salt');
      (bcrypt.hash as jest.Mock).mockResolvedValue('hash');
      jwtService.sign.mockReturnValue('token');

      const registerDto: RegisterDto = {
        email: 'test@example.com',
        password: 'Pass123!',
        confirmPassword: 'Pass123!',
        firstName: 'Test',
        termsAccepted: true,
      };

      const result = await service.register(registerDto);

      expect(result.expiresIn).toBe(604800); // 7 * 86400
    });

    it('should return default 24h for invalid format', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'tm-user.jwt.expiresIn') return 'invalid-format';
        const config: Record<string, any> = {
          'tm-user.jwt.secret': 'test-secret',
          'tm-user.jwt.refreshSecret': 'test-refresh-secret',
          'tm-user.jwt.refreshExpiresIn': '7d',
          'tm-user.passwordReset.tokenExpirationMinutes': 60,
          'tm-user.passwordReset.webHost': 'http://localhost:4200',
          'tm-user.passwordReset.urlPath': '/auth/reset-password',
        };
        return config[key];
      });
      usersService.createUser.mockResolvedValue(mockUser);
      (bcrypt.genSalt as jest.Mock).mockResolvedValue('salt');
      (bcrypt.hash as jest.Mock).mockResolvedValue('hash');
      jwtService.sign.mockReturnValue('token');

      const registerDto: RegisterDto = {
        email: 'test@example.com',
        password: 'Pass123!',
        confirmPassword: 'Pass123!',
        firstName: 'Test',
        termsAccepted: true,
      };

      const result = await service.register(registerDto);

      expect(result.expiresIn).toBe(86400); // Default 24h
    });

    it('should return default 24h for empty string', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'tm-user.jwt.expiresIn') return '';
        const config: Record<string, any> = {
          'tm-user.jwt.secret': 'test-secret',
          'tm-user.jwt.refreshSecret': 'test-refresh-secret',
          'tm-user.jwt.refreshExpiresIn': '7d',
          'tm-user.passwordReset.tokenExpirationMinutes': 60,
          'tm-user.passwordReset.webHost': 'http://localhost:4200',
          'tm-user.passwordReset.urlPath': '/auth/reset-password',
        };
        return config[key];
      });
      usersService.createUser.mockResolvedValue(mockUser);
      (bcrypt.genSalt as jest.Mock).mockResolvedValue('salt');
      (bcrypt.hash as jest.Mock).mockResolvedValue('hash');
      jwtService.sign.mockReturnValue('token');

      const registerDto: RegisterDto = {
        email: 'test@example.com',
        password: 'Pass123!',
        confirmPassword: 'Pass123!',
        firstName: 'Test',
        termsAccepted: true,
      };

      const result = await service.register(registerDto);

      expect(result.expiresIn).toBe(86400); // Default 24h
    });

    it('should return default 24h for unknown unit (default case)', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'tm-user.jwt.expiresIn') return '100x';
        const config: Record<string, any> = {
          'tm-user.jwt.secret': 'test-secret',
          'tm-user.jwt.refreshSecret': 'test-refresh-secret',
          'tm-user.jwt.refreshExpiresIn': '7d',
          'tm-user.passwordReset.tokenExpirationMinutes': 60,
          'tm-user.passwordReset.webHost': 'http://localhost:4200',
          'tm-user.passwordReset.urlPath': '/auth/reset-password',
        };
        return config[key];
      });
      usersService.createUser.mockResolvedValue(mockUser);
      (bcrypt.genSalt as jest.Mock).mockResolvedValue('salt');
      (bcrypt.hash as jest.Mock).mockResolvedValue('hash');
      jwtService.sign.mockReturnValue('token');

      const registerDto: RegisterDto = {
        email: 'test@example.com',
        password: 'Pass123!',
        confirmPassword: 'Pass123!',
        firstName: 'Test',
        termsAccepted: true,
      };

      const result = await service.register(registerDto);

      expect(result.expiresIn).toBe(86400); // Default 24h
    });
  });

  describe('forgotPassword', () => {
    it('should generate token and send email for existing user', async () => {
      const dto: ForgotPasswordDto = { email: 'test@example.com' };
      const mockToken = {
        _id: new ObjectId(),
        token: 'generated-token',
        userId: mockUserId.toString(),
        isUsed: false,
        expiresAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      } as PasswordResetToken;

      usersService.findByEmail.mockResolvedValue(mockUser);
      passwordResetTokenRepository.find.mockResolvedValue([]);
      passwordResetTokenRepository.create.mockReturnValue(mockToken);
      authEmailService.sendPasswordResetEmail.mockResolvedValue();

      await service.forgotPassword(dto);

      expect(usersService.findByEmail).toHaveBeenCalledWith(dto.email);
      expect(passwordResetTokenRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          token: expect.any(String),
          userId: mockUserId.toString(),
          expiresAt: expect.any(Date),
        })
      );
      expect(passwordResetTokenRepository.persistAndFlush).toHaveBeenCalled();
      expect(authEmailService.sendPasswordResetEmail).toHaveBeenCalledWith(
        dto.email,
        expect.stringContaining('http://localhost:4200/auth/reset-password?token='),
        'en' // Default locale
      );
    });

    it('should invalidate previous unused tokens before creating new one', async () => {
      const dto: ForgotPasswordDto = { email: 'test@example.com' };
      const oldToken = {
        _id: new ObjectId(),
        token: 'old-token',
        userId: mockUserId.toString(),
        isUsed: false,
        expiresAt: new Date(),
      } as PasswordResetToken;
      const newToken = {
        _id: new ObjectId(),
        token: 'new-token',
        userId: mockUserId.toString(),
        isUsed: false,
        expiresAt: new Date(),
      } as PasswordResetToken;

      usersService.findByEmail.mockResolvedValue(mockUser);
      passwordResetTokenRepository.find.mockResolvedValue([oldToken]);
      passwordResetTokenRepository.create.mockReturnValue(newToken);
      authEmailService.sendPasswordResetEmail.mockResolvedValue();

      await service.forgotPassword(dto);

      expect(oldToken.isUsed).toBe(true);
      expect(passwordResetTokenRepository.persistAndFlush).toHaveBeenCalledWith([oldToken]);
    });

    it('should return silently for non-existent user (security)', async () => {
      const dto: ForgotPasswordDto = { email: 'nonexistent@example.com' };

      usersService.findByEmail.mockResolvedValue(null);

      await service.forgotPassword(dto);

      expect(usersService.findByEmail).toHaveBeenCalledWith(dto.email);
      expect(passwordResetTokenRepository.create).not.toHaveBeenCalled();
      expect(authEmailService.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it('should generate cryptographically secure token (64 chars hex)', async () => {
      const dto: ForgotPasswordDto = { email: 'test@example.com' };
      let capturedToken: string;

      usersService.findByEmail.mockResolvedValue(mockUser);
      passwordResetTokenRepository.find.mockResolvedValue([]);
      passwordResetTokenRepository.create.mockImplementation((data: any) => {
        capturedToken = data.token;
        return data as PasswordResetToken;
      });
      authEmailService.sendPasswordResetEmail.mockResolvedValue();

      await service.forgotPassword(dto);

      expect(capturedToken!).toMatch(/^[a-f0-9]{64}$/);
    });

    it('should send email with custom locale when provided', async () => {
      const dto: ForgotPasswordDto = { email: 'test@example.com', locale: 'es' };
      const mockToken = {
        _id: new ObjectId(),
        token: 'generated-token',
        userId: mockUserId.toString(),
        isUsed: false,
        expiresAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      } as PasswordResetToken;

      usersService.findByEmail.mockResolvedValue(mockUser);
      passwordResetTokenRepository.find.mockResolvedValue([]);
      passwordResetTokenRepository.create.mockReturnValue(mockToken);
      authEmailService.sendPasswordResetEmail.mockResolvedValue();

      await service.forgotPassword(dto);

      expect(authEmailService.sendPasswordResetEmail).toHaveBeenCalledWith(
        dto.email,
        expect.stringContaining('http://localhost:4200/auth/reset-password?token='),
        'es' // Custom locale
      );
    });
  });

  describe('resetPassword', () => {
    it('should reset password with valid token and return JWT tokens', async () => {
      const dto: ResetPasswordDto = {
        token: 'valid-token',
        password: 'NewPass123!',
        confirmPassword: 'NewPass123!',
      };
      const mockResetToken = {
        _id: new ObjectId(),
        token: 'valid-token',
        userId: mockUserId.toString(),
        isUsed: false,
        expiresAt: new Date(Date.now() + 3600000), // 1 hour in future
      } as PasswordResetToken;

      passwordResetTokenRepository.findOne.mockResolvedValue(mockResetToken);
      usersService.findById.mockResolvedValue(mockUser);
      (bcrypt.genSalt as jest.Mock).mockResolvedValue('new-salt');
      (bcrypt.hash as jest.Mock).mockResolvedValue('new-hash');
      usersService.updateUserEntity.mockResolvedValue();
      authEmailService.sendPasswordChangeConfirmation.mockResolvedValue();
      jwtService.sign.mockReturnValue('jwt-token');

      const result = await service.resetPassword(dto);

      expect(passwordResetTokenRepository.findOne).toHaveBeenCalledWith({ token: dto.token });
      expect(usersService.findById).toHaveBeenCalledWith(mockUserId.toString());
      expect(bcrypt.hash).toHaveBeenCalledWith('NewPass123!', 'new-salt');
      expect(usersService.updateUserEntity).toHaveBeenCalledWith(
        expect.objectContaining({
          passwordHash: 'new-hash',
          salt: 'new-salt',
        })
      );
      expect(mockResetToken.isUsed).toBe(true);
      expect(passwordResetTokenRepository.persistAndFlush).toHaveBeenCalledWith(mockResetToken);
      expect(authEmailService.sendPasswordChangeConfirmation).toHaveBeenCalledWith(mockUser.email);
      expect(result).toHaveProperty('accessToken');
      expect(result).toHaveProperty('refreshToken');
      expect(result).toHaveProperty('user');
    });

    it('should throw error for invalid token', async () => {
      const dto: ResetPasswordDto = {
        token: 'invalid-token',
        password: 'NewPass123!',
        confirmPassword: 'NewPass123!',
      };

      passwordResetTokenRepository.findOne.mockResolvedValue(null);

      await expect(service.resetPassword(dto)).rejects.toThrow(
        BadRequestException
      );
      await expect(service.resetPassword(dto)).rejects.toThrow(
        'Invalid or expired token'
      );
    });

    it('should throw error for expired token', async () => {
      const dto: ResetPasswordDto = {
        token: 'expired-token',
        password: 'NewPass123!',
        confirmPassword: 'NewPass123!',
      };
      const mockResetToken = {
        _id: new ObjectId(),
        token: 'expired-token',
        userId: mockUserId.toString(),
        isUsed: false,
        expiresAt: new Date(Date.now() - 3600000), // 1 hour in past
      } as PasswordResetToken;

      passwordResetTokenRepository.findOne.mockResolvedValue(mockResetToken);

      await expect(service.resetPassword(dto)).rejects.toThrow(
        BadRequestException
      );
      await expect(service.resetPassword(dto)).rejects.toThrow(
        'Token has expired'
      );
    });

    it('should throw error for already used token', async () => {
      const dto: ResetPasswordDto = {
        token: 'used-token',
        password: 'NewPass123!',
        confirmPassword: 'NewPass123!',
      };
      const mockResetToken = {
        _id: new ObjectId(),
        token: 'used-token',
        userId: mockUserId.toString(),
        isUsed: true,
        expiresAt: new Date(Date.now() + 3600000),
      } as PasswordResetToken;

      passwordResetTokenRepository.findOne.mockResolvedValue(mockResetToken);

      await expect(service.resetPassword(dto)).rejects.toThrow(
        BadRequestException
      );
      await expect(service.resetPassword(dto)).rejects.toThrow(
        'Token has already been used'
      );
    });

    it('should throw error when passwords do not match', async () => {
      const dto: ResetPasswordDto = {
        token: 'valid-token',
        password: 'NewPass123!',
        confirmPassword: 'DifferentPass123!',
      };

      await expect(service.resetPassword(dto)).rejects.toThrow(
        BadRequestException
      );
      await expect(service.resetPassword(dto)).rejects.toThrow(
        'Passwords do not match'
      );
    });

    it('should throw error if user not found', async () => {
      const dto: ResetPasswordDto = {
        token: 'valid-token',
        password: 'NewPass123!',
        confirmPassword: 'NewPass123!',
      };
      const mockResetToken = {
        _id: new ObjectId(),
        token: 'valid-token',
        userId: mockUserId.toString(),
        isUsed: false,
        expiresAt: new Date(Date.now() + 3600000),
      } as PasswordResetToken;

      passwordResetTokenRepository.findOne.mockResolvedValue(mockResetToken);
      usersService.findById.mockRejectedValue(new Error('User not found'));

      await expect(service.resetPassword(dto)).rejects.toThrow();
    });
  });

  describe('refreshToken', () => {
    it('should refresh tokens successfully with valid refresh token', async () => {
      const dto: RefreshTokenDto = {
        refreshToken: 'valid-refresh-token',
      };

      const mockPayload = {
        sub: mockUserId.toString(),
        email: mockUser.email,
        roles: ['user'],
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      };

      jwtService.verify.mockReturnValue(mockPayload);
      usersService.findById.mockResolvedValue(mockUser);
      jwtService.sign
        .mockReturnValueOnce('new-access-token')
        .mockReturnValueOnce('new-refresh-token');

      const result = await service.refreshToken(dto);

      expect(jwtService.verify).toHaveBeenCalledWith('valid-refresh-token', {
        secret: 'test-refresh-secret',
      });
      expect(usersService.findById).toHaveBeenCalledWith(mockUserId.toString());
      expect(jwtService.sign).toHaveBeenCalledTimes(2);
      expect(result).toHaveProperty('accessToken', 'new-access-token');
      expect(result).toHaveProperty('refreshToken', 'new-refresh-token');
      expect(result).toHaveProperty('expiresIn');
      expect(result).toHaveProperty('user');
    });

    it('should throw error for invalid refresh token', async () => {
      const dto: RefreshTokenDto = {
        refreshToken: 'invalid-refresh-token',
      };

      jwtService.verify.mockImplementation(() => {
        throw new Error('Invalid token');
      });

      await expect(service.refreshToken(dto)).rejects.toThrow(
        UnauthorizedException
      );
      await expect(service.refreshToken(dto)).rejects.toThrow(
        'Invalid or expired refresh token'
      );
    });

    it('should throw error when user not found', async () => {
      const dto: RefreshTokenDto = {
        refreshToken: 'valid-refresh-token',
      };

      const mockPayload = {
        sub: mockUserId.toString(),
        email: mockUser.email,
        roles: ['user'],
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      };

      jwtService.verify.mockReturnValue(mockPayload);
      usersService.findById.mockResolvedValue(null);

      await expect(service.refreshToken(dto)).rejects.toThrow(
        UnauthorizedException
      );
      await expect(service.refreshToken(dto)).rejects.toThrow(
        'User not found'
      );
    });

    it('should throw error for expired refresh token', async () => {
      const dto: RefreshTokenDto = {
        refreshToken: 'expired-refresh-token',
      };

      jwtService.verify.mockImplementation(() => {
        throw new Error('Token expired');
      });

      await expect(service.refreshToken(dto)).rejects.toThrow(
        UnauthorizedException
      );
      await expect(service.refreshToken(dto)).rejects.toThrow(
        'Invalid or expired refresh token'
      );
    });
  });
});

