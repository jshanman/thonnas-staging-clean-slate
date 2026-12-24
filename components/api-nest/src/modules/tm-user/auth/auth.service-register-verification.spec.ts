import { ObjectId } from '@mikro-orm/mongodb';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';

jest.mock('bcrypt', () => ({
  genSalt: jest.fn().mockResolvedValue('salt'),
  hash: jest.fn().mockResolvedValue('hash'),
  compare: jest.fn(),
}));

const dto = {
  email: 'new@example.com',
  password: 'Password123!',
  confirmPassword: 'Password123!',
  firstName: 'New',
  termsAccepted: true,
};

function build(opts: { sendFails?: boolean; issueFails?: boolean } = {}) {
  const user = {
    _id: new ObjectId(),
    email: dto.email,
    firstName: 'New',
    isEmailVerified: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const usersService = { createUser: jest.fn().mockResolvedValue(user) };
  const jwtService = { sign: jest.fn().mockReturnValueOnce('access').mockReturnValueOnce('refresh') };
  const configService = {
    get: (key: string, fallback?: unknown) =>
      (
        {
          'tm-user.jwt.secret': 's',
          'tm-user.jwt.expiresIn': '15m',
          'tm-user.jwt.refreshSecret': 'r',
          'tm-user.jwt.refreshExpiresIn': '7d',
          'tm-user.passwordReset.webHost': 'http://web',
          'tm-user.emailVerification.urlPath': '/auth/verify-email',
        } as Record<string, unknown>
      )[key] ?? fallback,
  };
  const emailVerification = {
    issue: opts.issueFails
      ? jest.fn().mockRejectedValue(new Error('db down'))
      : jest.fn().mockResolvedValue({ token: 'R'.repeat(43) }),
  };
  const authEmailService = {
    sendVerificationEmail: opts.sendFails
      ? jest.fn().mockRejectedValue(new Error('smtp down'))
      : jest.fn().mockResolvedValue(undefined),
  };
  const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const service = new AuthService(
    usersService as never,
    jwtService as never,
    configService as never,
    authEmailService as never,
    emailVerification as never,
    {} as never,
    logger as never,
    {} as never,
  );
  return { service, user, usersService, emailVerification, authEmailService, logger };
}

// The mail is sent in the background, so let pending promise callbacks run before asserting
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('AuthService.register: verification mail', () => {
  it('mails a verification link to the new address and still returns the sign-in tokens', async () => {
    const { service, user, emailVerification, authEmailService } = build();
    const result = await service.register(dto);
    await flush();
    expect(bcrypt.hash).toHaveBeenCalled();
    expect(emailVerification.issue).toHaveBeenCalledWith(user._id.toString());
    expect(authEmailService.sendVerificationEmail).toHaveBeenCalledWith(
      'new@example.com',
      `http://web/auth/verify-email?token=${'R'.repeat(43)}`,
    );
    expect(result).toMatchObject({ accessToken: 'access', refreshToken: 'refresh' });
    expect(result.user).toMatchObject({ email: 'new@example.com', isEmailVerified: false });
  });

  it('registration succeeds when the mail transport fails, and logs the reason only', async () => {
    const { service, logger } = build({ sendFails: true });
    const result = await service.register(dto);
    await flush();
    expect(result).toMatchObject({ accessToken: 'access' });
    expect(logger.warn).toHaveBeenCalledWith('Verification email could not be sent at registration', {
      reason: 'send_failed',
    });
    const logged = JSON.stringify([logger.warn.mock.calls, logger.error.mock.calls, logger.info.mock.calls]);
    expect(logged).not.toContain('new@example.com');
    expect(logged).not.toContain('RRRR');
  });

  it('registration succeeds when issuing the token fails', async () => {
    const { service, authEmailService } = build({ issueFails: true });
    await expect(service.register(dto)).resolves.toMatchObject({ accessToken: 'access' });
    await flush();
    expect(authEmailService.sendVerificationEmail).not.toHaveBeenCalled();
  });

  it('does not wait for a relay that never answers', async () => {
    const { service, authEmailService } = build();
    authEmailService.sendVerificationEmail.mockReturnValue(new Promise(() => undefined));
    await expect(service.register(dto)).resolves.toMatchObject({ accessToken: 'access' });
  });

  it('sends no mail when the user could not be created (duplicate address)', async () => {
    const { service, usersService, authEmailService } = build();
    usersService.createUser.mockRejectedValueOnce(new Error('exists'));
    await expect(service.register(dto)).rejects.toThrow('exists');
    expect(authEmailService.sendVerificationEmail).not.toHaveBeenCalled();
  });
});

