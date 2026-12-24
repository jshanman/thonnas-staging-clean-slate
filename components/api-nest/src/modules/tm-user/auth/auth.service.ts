import {
  Inject,
  Injectable,
  ConflictException,
  UnauthorizedException,
  BadRequestException,
  NotFoundException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityRepository } from '@mikro-orm/mongodb';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { User } from '../user.entity';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { EmailVerificationService } from './email-verification.service';
import { ThonnasConfigService } from '../../../common/thonnas/config';
import { UsersService } from '../users.service';
import { AuthEmailService } from './auth-email.service';
import { LoginThrottleService, LoginThrottledException } from './login-throttle.service';
import { CredentialManagedError, isCredentialManaged } from '../credential-managed';
import { PasswordResetToken } from './password-reset-token.entity';
import { TM_USER_LOGGER_IMPL } from '../tm-user.tokens';
import type { ThonnasLogger } from '@thonnas/contracts';
import { jwtRolesFromNamespaced } from '../jwt-roles';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly configService: ThonnasConfigService,
    private readonly authEmailService: AuthEmailService,
    private readonly emailVerification: EmailVerificationService,
    @InjectRepository(PasswordResetToken)
    private readonly passwordResetTokenRepository: EntityRepository<PasswordResetToken>,
    @Inject(TM_USER_LOGGER_IMPL)
    private readonly tmLogger: ThonnasLogger,
    private readonly loginThrottle: LoginThrottleService,
  ) {}

  async register(registerDto: RegisterDto): Promise<{ accessToken: string; refreshToken: string; expiresIn: number; user: any }> {
    const { email, password, confirmPassword, firstName } = registerDto;

    // Validate password confirmation
    if (password !== confirmPassword) {
      throw new ConflictException('Passwords do not match');
    }

    // Hash password
    const saltRounds = 12;
    const salt = await bcrypt.genSalt(saltRounds);
    const passwordHash = await bcrypt.hash(password, salt);

    // Create user via UsersService (handles existence check and event publishing)
    const user = await this.usersService.createUser(email, passwordHash, salt, firstName);

    // @intent Mail the link in the background; a failing relay never fails registration
    void this.sendVerificationLink(user._id.toString(), user.email).catch(() => {
      this.tmLogger.warn('Verification email could not be sent at registration', { reason: 'send_failed' });
    });

    // Generate tokens
    const tokens = await this.generateTokens(user);

    // Get token expiration time in seconds
    const expiresIn = this.getTokenExpirationSeconds();

    return {
      ...tokens,
      expiresIn,
      user: {
        id: user._id.toString(),
        email: user.email,
        firstName: user.firstName,
        isEmailVerified: user.isEmailVerified,
        createdAt: user.createdAt.toISOString(),
        updatedAt: user.updatedAt.toISOString(),
      },
    };
  }

  async validateUser(email: string, password: string): Promise<User | null> {
    const user = await this.usersService.findByEmail(email);
    if (!user) {
      return null;
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
    if (!isPasswordValid) {
      return null;
    }

    return user;
  }

  /**
   * @intent Failed logins are counted per account and per client address (429 with a retry time, never a permanent lock).
   * The log has no password and no token: the account appears only as a short hash.
   */
  async login(
    loginDto: LoginDto,
    context: { clientAddress?: string } = {},
  ): Promise<{ accessToken: string; refreshToken: string; expiresIn: number; user: any }> {
    const { username, password } = loginDto;

    const keys = this.loginThrottle.keysFor(username, context.clientAddress);
    const accountTag = keys.account.slice(5, 17);
    try {
      await this.loginThrottle.assertAllowed(keys);
    } catch (error) {
      if (error instanceof LoginThrottledException) {
        this.tmLogger.warn('Login blocked by the failed-login limit', { account: accountTag, address: context.clientAddress, retryAfterSeconds: error.retryAfterSeconds });
      }
      throw error;
    }

    const user = await this.validateUser(username, password);
    if (!user) {
      this.tmLogger.warn('Login failed', { account: accountTag, address: context.clientAddress });
      await this.loginThrottle.recordFailure(keys);
      throw new UnauthorizedException('Invalid credentials');
    }
    await this.loginThrottle.clearAccount(keys);

    const tokens = await this.generateTokens(user);

    // Get token expiration time in seconds
    const expiresIn = this.getTokenExpirationSeconds();

    return {
      ...tokens,
      expiresIn,
      user: {
        id: user._id.toString(),
        email: user.email,
        firstName: user.firstName,
        isEmailVerified: user.isEmailVerified,
        createdAt: user.createdAt.toISOString(),
        updatedAt: user.updatedAt.toISOString(),
      },
    };
  }

  async refreshToken(refreshTokenDto: RefreshTokenDto): Promise<{ accessToken: string; refreshToken: string; expiresIn: number; user: any }> {
    const { refreshToken } = refreshTokenDto;

    try {
      // Verify the refresh token using the refresh secret
      const payload = this.jwtService.verify(refreshToken, {
        secret: this.configService.get<string>('tm-user.jwt.refreshSecret'),
      });

      // Find the user by ID from the token payload
      const user = await this.usersService.findById(payload.sub);
      if (!user) {
        throw new UnauthorizedException('User not found');
      }

      // @intent A token issued before tokensValidAfter is revoked (whole seconds: `iat` has no milliseconds)
      if (user.tokensValidAfter) {
        const validAfterSeconds = Math.floor(new Date(user.tokensValidAfter).getTime() / 1000);
        if (typeof payload.iat !== 'number' || payload.iat < validAfterSeconds) {
          throw new UnauthorizedException('Invalid or expired refresh token');
        }
      }

      // Generate new tokens
      const tokens = await this.generateTokens(user);
      const expiresIn = this.getTokenExpirationSeconds();

      return {
        ...tokens,
        expiresIn,
        user: {
          id: user._id.toString(),
          email: user.email,
          firstName: user.firstName,
          isEmailVerified: user.isEmailVerified,
          createdAt: user.createdAt.toISOString(),
          updatedAt: user.updatedAt.toISOString(),
        },
      };
    } catch (error) {
      // If it's already an UnauthorizedException, re-throw it
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      // For any other error (JWT verification, etc.), throw generic message
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
  }

  async generateTokens(user: User): Promise<{ accessToken: string; refreshToken: string }> {
    const payload = {
      sub: user._id.toString(),
      email: user.email,
      roles: jwtRolesFromNamespaced(user.roles),
      // @intent Add the verified flag to every token; it is read from the user at each mint
      emailVerified: user.isEmailVerified === true,
    };

    const accessToken = this.jwtService.sign(payload);
    const refreshToken = this.jwtService.sign(payload, {
      secret: this.configService.get<string>('tm-user.jwt.refreshSecret'),
      expiresIn: this.configService.get<string>('tm-user.jwt.refreshExpiresIn'),
    });

    return { accessToken, refreshToken };
  }

  async validateToken(token: string): Promise<any> {
    try {
      return this.jwtService.verify(token);
    } catch (error) {
      throw new UnauthorizedException('Invalid token');
    }
  }

  /**
   * Get token expiration time in seconds
   * Parses the JWT expiresIn configuration (e.g., "24h", "7d") to seconds
   */
  private getTokenExpirationSeconds(): number {
    const expiresIn = this.configService.get<string>('tm-user.jwt.expiresIn');

    // Parse time string like "24h", "7d", "3600s"
    const match = expiresIn.match(/^(\d+)([smhd])$/);
    if (!match) {
      return 86400;
    }

    const value = parseInt(match[1], 10);
    const unit = match[2];

    switch (unit) {
      case 's':
        return value;
      case 'm':
        return value * 60;
      case 'h':
        return value * 3600;
      case 'd':
        return value * 86400;
      default:
        return 86400;
    }
  }

  /**
   * Handle forgot password request
   * Generates a secure reset token and sends email
   * Returns consistent response regardless of email existence (security)
   */
  async forgotPassword(dto: ForgotPasswordDto): Promise<void> {
    const { email, locale = 'en' } = dto;

    const user = await this.usersService.findByEmail(email);

    if (!user) {
      this.tmLogger.info(`Password reset requested for non-existent email: ${email}`);
      return;
    }

    // @intent A managed account answers exactly like an unknown email: no token, no mail (AC-12.3)
    if (isCredentialManaged(user)) {
      this.tmLogger.warn('Blocked password reset request on a managed-credential account', { userId: user._id.toString() });
      return;
    }

    const token = this.generatePasswordResetToken();

    const expiresAt = new Date();
    expiresAt.setMinutes(expiresAt.getMinutes() + this.configService.get<number>('tm-user.passwordReset.tokenExpirationMinutes'));

    await this.invalidatePreviousResetTokens(user._id.toString());

    const resetToken = this.passwordResetTokenRepository.create({
      token,
      userId: user._id.toString(),
      expiresAt,
    });
    await this.passwordResetTokenRepository.persistAndFlush(resetToken);

    const resetUrl = `${this.configService.get<string>('tm-user.passwordReset.webHost')}${this.configService.get<string>('tm-user.passwordReset.urlPath')}?token=${token}`;

    await this.authEmailService.sendPasswordResetEmail(email, resetUrl, locale);

    this.tmLogger.info(`Password reset token generated for user: ${email} (locale: ${locale})`);
  }

  // @intent Replace the token and mail its link built from the web host
  private async sendVerificationLink(userId: string, email: string): Promise<void> {
    const issued = await this.emailVerification.issue(userId);
    const host = (this.configService.get<string>('tm-user.passwordReset.webHost') ?? '').replace(/\/+$/, '');
    const urlPath = this.configService.get<string>('tm-user.emailVerification.urlPath', '/auth/verify-email');
    await this.authEmailService.sendVerificationEmail(email, `${host}${urlPath}?token=${issued.token}`);
  }

  /**
   * Verify an email address from the emailed token (public route).
   * @usecase EmailVerification@1.0.0 -- verify an email address (US-62, AC-62.2, AC-62.4)
   * @intent Keep the hash after use, so a second click answers alreadyVerified, not an error
   */
  async verifyEmail(dto: VerifyEmailDto): Promise<{ verified: true; alreadyVerified: boolean }> {
    const user = await this.emailVerification.findByToken(dto.token);
    if (!user) {
      throw new BadRequestException({ code: 'invalid_token', message: 'This verification link is not valid' });
    }
    if (user.isEmailVerified) {
      return { verified: true, alreadyVerified: true };
    }
    if (this.emailVerification.isExpired(user.emailVerificationExpiresAt)) {
      throw new BadRequestException({ code: 'token_expired', message: 'This verification link has expired' });
    }
    const verifiedNow = await this.usersService.markEmailVerified(user._id.toString(), user.email);
    return { verified: true, alreadyVerified: !verifiedNow };
  }

  /**
   * Send a fresh verification link to the signed-in user's own address.
   * @usecase EmailVerification@1.0.0 -- resend the verification email (US-62, AC-62.3)
   * @intent Count the send first (atomic limit), then replace the token, then mail it
   */
  async resendVerification(userId: string): Promise<{ sent: true } | { alreadyVerified: true }> {
    const user = await this.usersService.findById(userId);
    if (user.isEmailVerified) return { alreadyVerified: true };

    const reservation = await this.emailVerification.reserveSend(userId);
    if ('retryAfterSeconds' in reservation) {
      const fresh = await this.usersService.findById(userId);
      if (fresh.isEmailVerified) return { alreadyVerified: true };
      throw new HttpException(
        {
          code: 'too_many_requests',
          message: 'Too many verification emails requested, try again later',
          details: { retryAfterSeconds: reservation.retryAfterSeconds },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    try {
      await this.sendVerificationLink(userId, user.email);
    } catch {
      // The reason is logged by the mail adapter; the address and link are not repeated here
      this.tmLogger.warn('Verification email could not be sent', { reason: 'send_failed' });
      throw new ServiceUnavailableException({ code: 'email_unavailable', message: 'The verification email could not be sent, try again later' });
    }
    return { sent: true };
  }

  /**
   * Handle password reset with token
   * Validates token and updates password
   * Returns tokens for auto-login
   */
  async resetPassword(dto: ResetPasswordDto): Promise<{ accessToken: string; refreshToken: string; expiresIn: number; user: any }> {
    const { token, password, confirmPassword } = dto;

    if (password !== confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }

    const resetToken = await this.passwordResetTokenRepository.findOne({ token });
    if (!resetToken) {
      throw new BadRequestException('Invalid or expired token');
    }

    if (new Date() > resetToken.expiresAt) {
      throw new BadRequestException('Token has expired');
    }

    if (resetToken.isUsed) {
      throw new BadRequestException('Token has already been used');
    }

    // A deleted user answers like an unknown token (D13): the delete removed the tokens, this covers the gap before that
    const user = await this.usersService.findById(resetToken.userId).catch((error: unknown) => {
      if (error instanceof NotFoundException) throw new BadRequestException('Invalid or expired token');
      throw error;
    });

    // @intent Even a valid token cannot set a managed password; same answer as an unknown token (AC-12.4)
    if (isCredentialManaged(user)) {
      this.tmLogger.warn('Blocked password reset on a managed-credential account', { userId: user._id.toString() });
      throw new BadRequestException('Invalid or expired token');
    }

    const saltRounds = 12;
    const salt = await bcrypt.genSalt(saltRounds);
    const passwordHash = await bcrypt.hash(password, salt);

    user.passwordHash = passwordHash;
    user.salt = salt;
    // @intent Every refresh token issued before the reset stops working
    user.tokensValidAfter = new Date();
    await this.usersService.updateUserEntity(user);

    resetToken.isUsed = true;
    await this.passwordResetTokenRepository.persistAndFlush(resetToken);

    await this.authEmailService.sendPasswordChangeConfirmation(user.email);

    this.tmLogger.info(`Password reset completed for user: ${user.email}`);

    const tokens = await this.generateTokens(user);
    const expiresIn = this.getTokenExpirationSeconds();

    return {
      ...tokens,
      expiresIn,
      user: {
        id: user._id.toString(),
        email: user.email,
        firstName: user.firstName,
        isEmailVerified: user.isEmailVerified,
        createdAt: user.createdAt.toISOString(),
        updatedAt: user.updatedAt.toISOString(),
      },
    };
  }

  private generatePasswordResetToken(): string {
    return crypto.randomBytes(32).toString('hex');
  }

  private async invalidatePreviousResetTokens(userId: string): Promise<void> {
    const previousTokens = await this.passwordResetTokenRepository.find({
      userId,
      isUsed: false,
    });

    for (const token of previousTokens) {
      token.isUsed = true;
    }

    if (previousTokens.length > 0) {
      await this.passwordResetTokenRepository.persistAndFlush(previousTokens);
    }
  }

  async changePassword(userId: string, changePasswordDto: ChangePasswordDto): Promise<void> {
    const user = await this.usersService.findById(userId);
    if (!user) {
      throw new BadRequestException('User not found');
    }

    // @intent Refused before the current password is checked, so it is not a way to test a managed password (AC-12.4)
    if (isCredentialManaged(user)) {
      this.tmLogger.warn('Blocked password change on a managed-credential account', { userId });
      throw new CredentialManagedError('change_password');
    }

    const isCurrentPasswordValid = await bcrypt.compare(changePasswordDto.currentPassword, user.passwordHash);
    if (!isCurrentPasswordValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    if (changePasswordDto.newPassword.length < 8) {
      throw new BadRequestException('New password must be at least 8 characters long');
    }

    const isSamePassword = await bcrypt.compare(changePasswordDto.newPassword, user.passwordHash);
    if (isSamePassword) {
      throw new BadRequestException('New password must be different from current password');
    }

    const salt = await bcrypt.genSalt(12);
    const newPasswordHash = await bcrypt.hash(changePasswordDto.newPassword, salt);

    await this.usersService.updatePassword(userId, newPasswordHash, salt);

    this.tmLogger.info(`Password changed successfully for user: ${user.email}`);
  }
}

