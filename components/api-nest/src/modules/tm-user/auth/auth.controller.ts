import { Controller, Post, Body, UseGuards, HttpCode, HttpStatus, Patch, Req, Res } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { LoginThrottledException } from './login-throttle.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { CurrentUser, CurrentUserPayload } from './decorators/current-user.decorator';

@ApiTags('Authentication')
@Controller('api/v1/auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
  ) {}

  /**
   * @usecase Registration@1.0.0 [b4e1f2a3-6c5d-4e8a-9f12-3a4b5c6d7e8f]
   * @action register
   */
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register a new user' })
  @ApiResponse({ status: 201, description: 'User successfully registered' })
  @ApiResponse({ status: 409, description: 'User already exists' })
  async register(@Body() registerDto: RegisterDto) {
    const result = await this.authService.register(registerDto);
    return result;
  }

  /**
   * @usecase Authentication@1.0.0 [c5f2a3b4-7d6e-4f9b-8023-4b5c6d7e8f9a]
   * @action login
   */
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login user' })
  @ApiResponse({ status: 200, description: 'User successfully logged in' })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  @ApiResponse({ status: 429, description: 'Too many failed attempts; see the Retry-After header' })
  async login(
    @Body() loginDto: LoginDto,
    @Req() req?: { ip?: string; socket?: { remoteAddress?: string } },
    @Res({ passthrough: true }) res?: { setHeader: (name: string, value: string) => unknown },
  ) {
    // @intent The address is req.ip: behind a proxy it is right only when the host sets `trust proxy`; X-Forwarded-For is never read here
    const clientAddress = req?.ip ?? req?.socket?.remoteAddress;
    let result;
    try {
      result = await this.authService.login(loginDto, { clientAddress });
    } catch (error) {
      if (error instanceof LoginThrottledException) res?.setHeader('Retry-After', String(error.retryAfterSeconds));
      throw error;
    }
    return {
      access_token: result.accessToken,
      refresh_token: result.refreshToken,
      expires_in: result.expiresIn,
      user: result.user,
    };
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Logout user' })
  @ApiResponse({ status: 200, description: 'User successfully logged out' })
  async logout(@CurrentUser() currentUser: CurrentUserPayload) {
    // @intent Touch current user payload to keep decorator wiring while remaining stateless
    void currentUser;
    return { message: 'Successfully logged out' };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Refresh access token',
    description: 'Uses a valid refresh token to obtain a new access token and refresh token pair'
  })
  @ApiResponse({ status: 200, description: 'Tokens refreshed successfully' })
  @ApiResponse({ status: 401, description: 'Invalid or expired refresh token' })
  async refreshToken(@Body() refreshTokenDto: RefreshTokenDto) {
    return this.authService.refreshToken(refreshTokenDto);
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Request password reset',
    description: 'Sends a password reset email if the account exists. Always returns success to prevent email enumeration.'
  })
  @ApiResponse({ status: 200, description: 'Password reset email sent if account exists' })
  @ApiResponse({ status: 400, description: 'Invalid email format' })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.authService.forgotPassword(dto);
    return {
      success: true,
      message: 'If an account with that email exists, a password reset link has been sent'
    };
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reset password with token',
    description: 'Resets user password using the token from email. Returns JWT tokens for automatic login.'
  })
  @ApiResponse({ status: 200, description: 'Password successfully reset. User is automatically logged in.' })
  @ApiResponse({ status: 400, description: 'Invalid token, expired token, token already used, or weak password' })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    const result = await this.authService.resetPassword(dto);
    return result;
  }

  // @intent Verify the address of an emailed token (public route)
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify an email address',
    description: 'Public. Verifies the address the emailed token was sent to. A second use of the same link answers alreadyVerified.'
  })
  @ApiResponse({ status: 200, description: 'Verified, or already verified' })
  @ApiResponse({ status: 400, description: 'invalid_token or token_expired' })
  async verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.authService.verifyEmail(dto);
  }

  // @intent Send a new verification mail to the signed-in user's own address
  @Post('resend-verification')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Resend the verification email',
    description: 'Sends a new verification link to the own address of the signed-in user; the old link stops working. At most 3 per hour.'
  })
  @ApiResponse({ status: 200, description: 'Sent, or already verified' })
  @ApiResponse({ status: 429, description: 'too_many_requests, with details.retryAfterSeconds' })
  @ApiResponse({ status: 503, description: 'email_unavailable' })
  async resendVerification(@CurrentUser() currentUser: CurrentUserPayload) {
    return this.authService.resendVerification(currentUser.userId);
  }

  @Patch('change-password')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Change user password',
    description: 'Changes the current user\'s password by verifying their current password first'
  })
  @ApiResponse({ status: 200, description: 'Password changed successfully' })
  @ApiResponse({ status: 401, description: 'Current password is incorrect' })
  async changePassword(
    @Body() changePasswordDto: ChangePasswordDto,
    @CurrentUser() currentUser: CurrentUserPayload,
  ) {
    await this.authService.changePassword(currentUser.userId, changePasswordDto);
    return { message: 'Password changed successfully' };
  }
}

