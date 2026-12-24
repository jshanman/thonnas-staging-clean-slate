import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';

describe('AuthController', () => {
  let controller: AuthController;
  let authService: jest.Mocked<AuthService>;

  const mockAuthResponse = {
    accessToken: 'mock-access-token',
    refreshToken: 'mock-refresh-token',
    expiresIn: 86400,
    user: {
      _id: '507f1f77bcf86cd799439011',
      email: 'test@example.com',
      firstName: 'Test',
      roles: ['user'],
      isEmailVerified: false,
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    },
  };

  beforeEach(async () => {
    const mockAuthService = {
      register: jest.fn(),
      login: jest.fn(),
      refreshToken: jest.fn(),
      validateUser: jest.fn(),
      generateTokens: jest.fn(),
      validateToken: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        {
          provide: AuthService,
          useValue: mockAuthService,
        },
      ],
    }).compile();

    controller = module.get<AuthController>(AuthController);
    authService = module.get(AuthService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('register', () => {
    const registerDto: RegisterDto = {
      email: 'test@example.com',
      password: 'Password123!',
      confirmPassword: 'Password123!',
      firstName: 'Test',
      termsAccepted: true,
    };

    it('should successfully register a new user', async () => {
      authService.register.mockResolvedValue(mockAuthResponse);

      const result = await controller.register(registerDto);

      expect(result).toEqual(mockAuthResponse);
      expect(authService.register).toHaveBeenCalledWith(registerDto);
      expect(authService.register).toHaveBeenCalledTimes(1);
    });

    it('should return user data with tokens', async () => {
      authService.register.mockResolvedValue(mockAuthResponse);

      const result = await controller.register(registerDto);

      expect(result.accessToken).toBeDefined();
      expect(result.refreshToken).toBeDefined();
      expect(result.expiresIn).toBeDefined();
      expect(result.user).toBeDefined();
      expect(result.user.email).toBe(registerDto.email);
      expect(result.user.firstName).toBe(registerDto.firstName);
    });

    it('should throw ConflictException when user already exists', async () => {
      authService.register.mockRejectedValue(
        new ConflictException('User already exists'),
      );

      await expect(controller.register(registerDto)).rejects.toThrow(
        ConflictException,
      );
      await expect(controller.register(registerDto)).rejects.toThrow(
        'User already exists',
      );
      expect(authService.register).toHaveBeenCalledWith(registerDto);
    });

    it('should throw ConflictException when passwords do not match', async () => {
      const invalidDto = { ...registerDto, confirmPassword: 'DifferentPass!' };
      authService.register.mockRejectedValue(
        new ConflictException('Passwords do not match'),
      );

      await expect(controller.register(invalidDto)).rejects.toThrow(
        ConflictException,
      );
      expect(authService.register).toHaveBeenCalledWith(invalidDto);
    });

    it('should call authService.register with correct DTO', async () => {
      authService.register.mockResolvedValue(mockAuthResponse);

      await controller.register(registerDto);

      const callArgs = authService.register.mock.calls[0][0];
      expect(callArgs.email).toBe(registerDto.email);
      expect(callArgs.password).toBe(registerDto.password);
      expect(callArgs.confirmPassword).toBe(registerDto.confirmPassword);
      expect(callArgs.firstName).toBe(registerDto.firstName);
    });
  });

  describe('login', () => {
    const loginDto: LoginDto = {
      username: 'test@example.com',
      password: 'Password123!',
    };

    it('should successfully login a user', async () => {
      authService.login.mockResolvedValue(mockAuthResponse);

      const result = await controller.login(loginDto);

      expect(result).toEqual({
        access_token: mockAuthResponse.accessToken,
        refresh_token: mockAuthResponse.refreshToken,
        expires_in: mockAuthResponse.expiresIn,
        user: mockAuthResponse.user,
      });
      expect(authService.login).toHaveBeenCalledWith(loginDto, { clientAddress: undefined });
      expect(authService.login).toHaveBeenCalledTimes(1);
    });

    it('should return tokens and user data', async () => {
      authService.login.mockResolvedValue(mockAuthResponse);

      const result = await controller.login(loginDto);

      expect(result.access_token).toBeDefined();
      expect(result.refresh_token).toBeDefined();
      expect(result.expires_in).toBe(86400);
      expect(result.user).toBeDefined();
      expect(result.user.email).toBe(loginDto.username);
    });

    it('should throw UnauthorizedException for invalid credentials', async () => {
      authService.login.mockRejectedValue(
        new UnauthorizedException('Invalid credentials'),
      );

      await expect(controller.login(loginDto)).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(controller.login(loginDto)).rejects.toThrow(
        'Invalid credentials',
      );
      expect(authService.login).toHaveBeenCalledWith(loginDto, { clientAddress: undefined });
    });

    it('should throw UnauthorizedException for non-existent user', async () => {
      authService.login.mockRejectedValue(
        new UnauthorizedException('Invalid credentials'),
      );

      await expect(controller.login(loginDto)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw UnauthorizedException for incorrect password', async () => {
      const wrongPasswordDto = { ...loginDto, password: 'WrongPassword!' };
      authService.login.mockRejectedValue(
        new UnauthorizedException('Invalid credentials'),
      );

      await expect(controller.login(wrongPasswordDto)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should call authService.login with correct credentials', async () => {
      authService.login.mockResolvedValue(mockAuthResponse);

      await controller.login(loginDto);

      const callArgs = authService.login.mock.calls[0][0];
      expect(callArgs.username).toBe(loginDto.username);
      expect(callArgs.password).toBe(loginDto.password);
    });
  });

  describe('logout', () => {
    const mockCurrentUser = { 
      userId: 'test-user-id',
      email: 'test@example.com',
      roles: ['user']
    };

    it('should return success message', async () => {
      const result = await controller.logout(mockCurrentUser);

      expect(result).toEqual({
        message: 'Successfully logged out',
      });
    });

    it('should always return the same success message', async () => {
      const result1 = await controller.logout(mockCurrentUser);
      const result2 = await controller.logout(mockCurrentUser);

      expect(result1).toEqual(result2);
      expect(result1.message).toBe('Successfully logged out');
    });

    it('should not call auth service methods', async () => {
      await controller.logout(mockCurrentUser);

      // Verify no auth service methods were called
      expect(authService.register).not.toHaveBeenCalled();
      expect(authService.login).not.toHaveBeenCalled();
    });
  });

  describe('endpoint behavior', () => {
    it('should handle multiple register attempts', async () => {
      const dto1: RegisterDto = {
        email: 'user1@example.com',
        password: 'Pass123!',
        confirmPassword: 'Pass123!',
        firstName: 'User1',
        termsAccepted: true,
      };
      const dto2: RegisterDto = {
        email: 'user2@example.com',
        password: 'Pass456!',
        confirmPassword: 'Pass456!',
        firstName: 'User2',
        termsAccepted: true,
      };

      authService.register
        .mockResolvedValueOnce({ ...mockAuthResponse, user: { ...mockAuthResponse.user, email: dto1.email } })
        .mockResolvedValueOnce({ ...mockAuthResponse, user: { ...mockAuthResponse.user, email: dto2.email } });

      const result1 = await controller.register(dto1);
      const result2 = await controller.register(dto2);

      expect(result1.user.email).toBe(dto1.email);
      expect(result2.user.email).toBe(dto2.email);
      expect(authService.register).toHaveBeenCalledTimes(2);
    });

    it('should handle multiple login attempts', async () => {
      const dto1: LoginDto = { username: 'user1@example.com', password: 'Pass123!' };
      const dto2: LoginDto = { username: 'user2@example.com', password: 'Pass456!' };

      authService.login
        .mockResolvedValueOnce(mockAuthResponse)
        .mockResolvedValueOnce(mockAuthResponse);

      await controller.login(dto1);
      await controller.login(dto2);

      expect(authService.login).toHaveBeenCalledTimes(2);
      expect(authService.login).toHaveBeenNthCalledWith(1, dto1, { clientAddress: undefined });
      expect(authService.login).toHaveBeenNthCalledWith(2, dto2, { clientAddress: undefined });
    });
  });

  describe('error handling', () => {
    it('should propagate service errors in register', async () => {
      const registerDto: RegisterDto = {
        email: 'test@example.com',
        password: 'Pass123!',
        confirmPassword: 'Pass123!',
        firstName: 'Test',
        termsAccepted: true,
      };

      const error = new Error('Database error');
      authService.register.mockRejectedValue(error);

      await expect(controller.register(registerDto)).rejects.toThrow('Database error');
    });

    it('should propagate service errors in login', async () => {
      const loginDto: LoginDto = {
        username: 'test@example.com',
        password: 'Pass123!',
      };

      const error = new Error('Database error');
      authService.login.mockRejectedValue(error);

      await expect(controller.login(loginDto)).rejects.toThrow('Database error');
    });
  });

  describe('refreshToken', () => {
    it('should refresh tokens successfully', async () => {
      const refreshTokenDto: RefreshTokenDto = {
        refreshToken: 'valid-refresh-token',
      };

      authService.refreshToken.mockResolvedValue(mockAuthResponse);

      const result = await controller.refreshToken(refreshTokenDto);

      expect(authService.refreshToken).toHaveBeenCalledWith(refreshTokenDto);
      expect(result).toEqual(mockAuthResponse);
    });

    it('should handle refresh token errors', async () => {
      const refreshTokenDto: RefreshTokenDto = {
        refreshToken: 'invalid-refresh-token',
      };

      const error = new UnauthorizedException('Invalid or expired refresh token');
      authService.refreshToken.mockRejectedValue(error);

      await expect(controller.refreshToken(refreshTokenDto)).rejects.toThrow(
        UnauthorizedException
      );
      await expect(controller.refreshToken(refreshTokenDto)).rejects.toThrow(
        'Invalid or expired refresh token'
      );
    });
  });
});


