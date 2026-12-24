import { BadRequestException } from '@nestjs/common';
import { ObjectId } from '@mikro-orm/mongodb';
import { AuthService } from './auth.service';

const NOW = Date.now();

function build(user: Record<string, unknown> | null, opts: { verifiedNow?: boolean; expired?: boolean } = {}) {
  const usersService = { markEmailVerified: jest.fn().mockResolvedValue(opts.verifiedNow ?? true) };
  const emailVerification = {
    findByToken: jest.fn().mockResolvedValue(user),
    isExpired: jest.fn().mockReturnValue(opts.expired ?? false),
  };
  const service = new AuthService(
    usersService as never,
    {} as never,
    {} as never,
    {} as never,
    emailVerification as never,
    {} as never,
    {} as never,
  );
  return { service, usersService, emailVerification };
}

const person = (extra: Record<string, unknown> = {}) => ({
  _id: new ObjectId(),
  email: 'person@example.com',
  isEmailVerified: false,
  emailVerificationExpiresAt: new Date(NOW + 3_600_000),
  ...extra,
});

describe('AuthService.verifyEmail', () => {
  const dto = { token: 'a'.repeat(43) };

  it('verifies the address and reports it as new', async () => {
    const user = person();
    const { service, usersService } = build(user);
    await expect(service.verifyEmail(dto)).resolves.toEqual({ verified: true, alreadyVerified: false });
    expect(usersService.markEmailVerified).toHaveBeenCalledWith(user._id.toString(), 'person@example.com');
  });

  it('answers alreadyVerified for a repeat click, with no second event or write', async () => {
    const { service, usersService } = build(person({ isEmailVerified: true }));
    await expect(service.verifyEmail(dto)).resolves.toEqual({ verified: true, alreadyVerified: true });
    expect(usersService.markEmailVerified).not.toHaveBeenCalled();
  });

  it('answers alreadyVerified when a concurrent click verified it first', async () => {
    const { service } = build(person(), { verifiedNow: false });
    await expect(service.verifyEmail(dto)).resolves.toEqual({ verified: true, alreadyVerified: true });
  });

  it('rejects an unknown token with invalid_token', async () => {
    const { service, usersService } = build(null);
    const failure = await service.verifyEmail(dto).catch((e) => e);
    expect(failure).toBeInstanceOf(BadRequestException);
    expect(failure.getResponse()).toMatchObject({ code: 'invalid_token' });
    expect(usersService.markEmailVerified).not.toHaveBeenCalled();
  });

  it('rejects an expired token with token_expired and does not verify', async () => {
    const { service, usersService } = build(person(), { expired: true });
    const failure = await service.verifyEmail(dto).catch((e) => e);
    expect(failure.getResponse()).toMatchObject({ code: 'token_expired' });
    expect(usersService.markEmailVerified).not.toHaveBeenCalled();
  });

  it('still answers alreadyVerified for an expired link of an already verified user', async () => {
    const { service } = build(person({ isEmailVerified: true }), { expired: true });
    await expect(service.verifyEmail(dto)).resolves.toEqual({ verified: true, alreadyVerified: true });
  });
});

