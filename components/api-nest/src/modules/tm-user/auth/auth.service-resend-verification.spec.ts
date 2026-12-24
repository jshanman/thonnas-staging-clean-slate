import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { ObjectId } from '@mikro-orm/mongodb';
import { AuthService } from './auth.service';

function build(opts: { user?: Record<string, unknown>; fresh?: Record<string, unknown>; reservation?: unknown; sendFails?: boolean } = {}) {
  const id = new ObjectId();
  const user = { _id: id, email: 'person@example.com', isEmailVerified: false, ...opts.user };
  const usersService = { findById: jest.fn().mockResolvedValueOnce(user).mockResolvedValue(opts.fresh ?? user) };
  const emailVerification = {
    reserveSend: jest.fn().mockResolvedValue(opts.reservation ?? { allowed: true }),
    issue: jest.fn().mockResolvedValue({ token: 'T'.repeat(43) }),
  };
  const authEmailService = {
    sendVerificationEmail: opts.sendFails
      ? jest.fn().mockRejectedValue(new Error('smtp down'))
      : jest.fn().mockResolvedValue(undefined),
  };
  const configService = {
    get: (key: string, fallback?: unknown) =>
      ({ 'tm-user.passwordReset.webHost': 'http://web', 'tm-user.emailVerification.urlPath': '/auth/verify-email' } as Record<string, unknown>)[key] ?? fallback,
  };
  const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const service = new AuthService(
    usersService as never,
    {} as never,
    configService as never,
    authEmailService as never,
    emailVerification as never,
    {} as never,
    logger as never,
    {} as never,
  );
  return { service, id, usersService, emailVerification, authEmailService, logger };
}

describe('AuthService.resendVerification', () => {
  it('counts the send, replaces the token and mails the new link', async () => {
    const { service, id, emailVerification, authEmailService } = build();
    await expect(service.resendVerification(id.toString())).resolves.toEqual({ sent: true });
    expect(emailVerification.reserveSend).toHaveBeenCalledWith(id.toString());
    expect(emailVerification.issue).toHaveBeenCalledWith(id.toString());
    expect(authEmailService.sendVerificationEmail).toHaveBeenCalledWith(
      'person@example.com',
      `http://web/auth/verify-email?token=${'T'.repeat(43)}`,
    );
    const order = [emailVerification.reserveSend, emailVerification.issue, authEmailService.sendVerificationEmail].map(
      (fn) => fn.mock.invocationCallOrder[0],
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('answers alreadyVerified without counting, issuing or mailing', async () => {
    const { service, id, emailVerification, authEmailService } = build({ user: { isEmailVerified: true } });
    await expect(service.resendVerification(id.toString())).resolves.toEqual({ alreadyVerified: true });
    expect(emailVerification.reserveSend).not.toHaveBeenCalled();
    expect(emailVerification.issue).not.toHaveBeenCalled();
    expect(authEmailService.sendVerificationEmail).not.toHaveBeenCalled();
  });

  it('answers 429 too_many_requests with retryAfterSeconds over the limit, and keeps the old token', async () => {
    const { service, id, emailVerification, authEmailService } = build({
      reservation: { allowed: false, retryAfterSeconds: 1234 },
    });
    const failure = await service.resendVerification(id.toString()).catch((e) => e);
    expect(failure).toBeInstanceOf(HttpException);
    expect(failure.getStatus()).toBe(429);
    expect(failure.getResponse()).toMatchObject({ code: 'too_many_requests', details: { retryAfterSeconds: 1234 } });
    expect(emailVerification.issue).not.toHaveBeenCalled();
    expect(authEmailService.sendVerificationEmail).not.toHaveBeenCalled();
  });

  it('answers alreadyVerified when the address got verified while the limit was checked', async () => {
    const { service, id } = build({
      reservation: { allowed: false, retryAfterSeconds: 5 },
      fresh: { isEmailVerified: true },
    });
    await expect(service.resendVerification(id.toString())).resolves.toEqual({ alreadyVerified: true });
  });

  it('answers 503 email_unavailable when the mail cannot be sent, without logging the address or link', async () => {
    const { service, id, logger } = build({ sendFails: true });
    const failure = await service.resendVerification(id.toString()).catch((e) => e);
    expect(failure).toBeInstanceOf(ServiceUnavailableException);
    expect(failure.getResponse()).toMatchObject({ code: 'email_unavailable' });
    const logged = JSON.stringify(logger.warn.mock.calls);
    expect(logged).not.toContain('person@example.com');
    expect(logged).not.toContain('TTTT');
  });
});

